import type { IXpert } from '@xpert-ai/contracts'
import type { XpertProject } from '../../entities/project.entity'
import { XpertProjectTypeService } from '../../services/project-type.service'
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ListAgentProjectAppsQuery, type InstalledProjectApp } from '../../../agent-plugin/projects/queries/index'
import { RetainAgentProjectAppCommand } from '../../../agent-plugin/projects/commands/index'
import { projectAppContribution } from '../../../agent-plugin/projects/project-app-contribution'
import {
    ListAgentPipelineTemplatesQuery,
    type InstalledPipelineTemplate
} from '../../../agent-plugin/pipeline-templates/queries/index'
import { pipelineTemplateContribution } from '../../../agent-plugin/pipeline-templates/template-contribution'
import type { AgentPipelineTemplateReference } from '@xpert-ai/contracts'
import { t } from 'i18next'
import {
    configureProjectPipelineFromForm,
    canReadProjectPipelineConfiguration,
    isProjectPipelineApplicable,
    projectPipelineCatalogConfigureSchema,
    projectPipelineCatalogRequestSchema,
    type ProjectPipelineCatalogRequest,
    type ProjectPipelineCatalog,
    type ProjectPipelineCatalogConfigure
} from '@xpert-ai/contracts'
import {
    ProjectPipelineCatalogRuntimeCapability,
    ProjectPipelineContributionRegistry,
    type ProjectPipelineCatalogApi,
    type ProjectPipelineContext
} from '@xpert-ai/plugin-sdk'
import { RuntimeCapabilityProvider } from '../../../shared/runtime/runtime-capability-provider.decorator'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectPipelineManagedStartService } from '../runtime/pipeline-managed-start.service'
import { ProjectPipelineAssistantBridgeService } from '../runtime/pipeline-assistant-bridge.service'
import { ProjectPipelineBindingsService } from './pipeline-bindings.service'
import { ProjectPipelineRuntimeBridgeService } from '../runtime/pipeline-runtime-bridge.service'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { pipelineHostCapabilities } from './pipeline-host-capabilities'
import { pipelineCommandCapability } from '../runtime/pipeline-command-authority'
import { pipelineConfigurationDefaults } from './pipeline-configuration-defaults'
import { pipelineIdentity } from '../persistence/pipeline-identity'
import { pipelineConfigurationError } from './pipeline-configuration-error'
import { z } from 'zod/v3'

@Injectable()
@RuntimeCapabilityProvider(ProjectPipelineCatalogRuntimeCapability)
export class ProjectPipelineCatalogService implements ProjectPipelineCatalogApi {
    constructor(
        private readonly access: ProjectAccessRuntimeService,
        private readonly contributions: ProjectPipelineContributionRegistry,
        private readonly launch: ProjectPipelineManagedStartService,
        private readonly assistants: ProjectPipelineAssistantBridgeService,
        private readonly saved: ProjectPipelineBindingsService,
        private readonly runtimes: ProjectPipelineRuntimeBridgeService,
        private readonly queryBus: QueryBus,
        private readonly commandBus: CommandBus,
        private readonly types: XpertProjectTypeService
    ) {}

    private async catalog(
        context: ProjectPipelineContext,
        reference?: AgentPipelineTemplateReference,
        includeVersions = false
    ) {
        const apps = await this.queryBus.execute<ListAgentProjectAppsQuery, InstalledProjectApp[]>(
            new ListAgentProjectAppsQuery()
        )
        const templates = await this.queryBus.execute<ListAgentPipelineTemplatesQuery, InstalledPipelineTemplate[]>(
            new ListAgentPipelineTemplatesQuery(reference, includeVersions)
        )
        return [
            ...this.contributions.listForActor(context.actor).map((contribution) => ({
                contribution,
                appReference: undefined,
                templateReference: undefined
            })),
            ...apps.map((app) => ({
                contribution: projectAppContribution(app),
                appReference: app.reference,
                templateReference: undefined
            })),
            ...(templates ?? []).map((template) => ({
                contribution: pipelineTemplateContribution(template),
                appReference: undefined,
                templateReference: template.reference
            }))
        ]
    }

    bindings(
        context: ProjectPipelineContext,
        input?: ProjectPipelineCatalogRequest & { after?: string; limit?: number }
    ) {
        return this.saved.list(context, input)
    }
    binding(context: ProjectPipelineContext, bindingId: string, input?: ProjectPipelineCatalogRequest) {
        return this.saved.get(context, bindingId, input)
    }

    async list(
        context: ProjectPipelineContext,
        request: ProjectPipelineCatalogRequest = {},
        includeVersions = false
    ): Promise<ProjectPipelineCatalog> {
        const input = projectPipelineCatalogRequestSchema.parse(request)
        const access = (await this.access.listReadable({ actor: context.actor, projectIds: [context.projectId] }))[0]
        if (!access) throw new ForbiddenException(t('server-ai:Error.ProjectManagerRequired'))
        const capability = pipelineCommandCapability('configure')
        const commandMetadata = input.protocol === 3 ? { commandCapability: capability } : {}
        if (!access.canManage) return { canManage: false, items: [], assistants: [], ...commandMetadata }
        const assistants: ProjectPipelineCatalog['assistants'] = []
        for (const id of new Set(access.assistantIds)) {
            try {
                const target = await this.assistants.candidate(context, id)
                if (!assistants.some((item) => item.id === target.id)) assistants.push(target)
            } catch (error) {
                // A bound Assistant may have been unpublished or revoked. Other failures must remain visible.
                if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error
            }
        }
        const runtimeBindings =
            RequestContext.currentApiPrincipal()?.principalType === 'client_secret'
                ? []
                : await this.runtimes.candidates(context)
        return {
            canManage: true,
            ...commandMetadata,
            assistants,
            runtimeBindings,
            ...(input.protocol !== undefined ? { hostCapabilities: pipelineHostCapabilities() } : {}),
            items: (await this.catalog(context, undefined, includeVersions)).flatMap(({ contribution }) =>
                contribution.configurations
                    .filter((configuration) => isProjectPipelineApplicable(configuration.template, access))
                    .map((configuration) => ({
                        contributionKey: contribution.key,
                        ...pipelineConfigurationDefaults(
                            configuration,
                            contribution.forms?.find((form) => form.templateRef === configuration.binding.templateRef)
                        )
                    }))
                    .filter((item) => canReadProjectPipelineConfiguration(item.configuration, input, item.form))
            )
        }
    }

    /** Configure declared defaults during Project creation; existing Projects use explicit configuration. */
    async configureApplicationDefaults(
        project: Pick<XpertProject, 'id' | 'applicationInstallationId' | 'applicationKey' | 'projectTypeKey'>,
        initialAssistants: readonly Pick<IXpert, 'id'>[]
    ) {
        if (
            !project.applicationInstallationId ||
            !project.applicationKey ||
            !project.projectTypeKey ||
            initialAssistants.length !== 1
        )
            return { status: 'unchanged' }
        const context: ProjectPipelineContext = {
            projectId: project.id,
            actor: {
                tenantId: RequestContext.currentTenantId(),
                organizationId: RequestContext.getOrganizationId(),
                userId: RequestContext.currentUserId()
            }
        }
        const xpertId = initialAssistants[0].id
        const installation = await this.types.installationFor(
            { applicationKey: project.applicationKey, projectTypeKey: project.projectTypeKey },
            xpertId
        )
        if (!installation || installation.id !== project.applicationInstallationId) return { status: 'unchanged' }
        if ((await this.saved.list(context, { protocol: 3, limit: 1 })).items.length) return { status: 'configured' }
        const access = await this.access.assertManage(context)
        const apps = await this.queryBus.execute<ListAgentProjectAppsQuery, InstalledProjectApp[]>(
            new ListAgentProjectAppsQuery()
        )
        const candidates = apps.filter(
            ({ packageName, app }) =>
                installation.pluginName === `agent-plugin/${packageName}` &&
                installation.templateId === `agent-plugin/${packageName}/${app.declaration.assistantTemplateKey}` &&
                isProjectPipelineApplicable(app.configuration.template, access)
        )
        if (candidates.length !== 1) return { status: 'configuration_required' }
        const selected = candidates[0]
        const contribution = projectAppContribution(selected)
        const defaults = pipelineConfigurationDefaults(contribution.configurations[0], selected.app.form)
        const { configuration, form } = defaults
        if (form.assistantSlots.length !== 1 || form.runtimeSlots?.length) return { status: 'configuration_required' }
        const input = {
            requestId: pipelineIdentity(context, 'application-default', configuration.template.key),
            contributionKey: contribution.key,
            templateRef: configuration.binding.templateRef,
            assistants: { [form.assistantSlots[0].slot]: xpertId },
            parameters: Object.fromEntries(
                form.parameters.map(({ key }) => [key, configuration.binding.parameters?.[key]])
            ),
            ...(form.nativeModelBudget ? { nativeModelBudget: configuration.binding.limits?.nativeModelBudget } : {})
        }
        // A missing business choice remains an explicit configuration requirement; never invent values.
        try {
            configureProjectPipelineFromForm(configuration, form, input)
        } catch {
            return { status: 'configuration_required' }
        }
        const receipt = await this.configure(context, input, true)
        return { status: 'configured', ...receipt }
    }

    async configure(
        context: ProjectPipelineContext,
        request: ProjectPipelineCatalogConfigure,
        onlyIfEmpty = false,
        reference?: AgentPipelineTemplateReference
    ) {
        const input = projectPipelineCatalogConfigureSchema.parse(request)
        const access = await this.access.assertManage(context)
        if (access.role === 'assistant') throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        const selected = (await this.catalog(context, reference)).find(
            ({ contribution }) => contribution.key === input.contributionKey
        )
        if (reference && !selected?.templateReference)
            throw pipelineConfigurationError('PIPELINE_REFERENCE_MISMATCH', [
                { code: 'PIPELINE_REFERENCE_MISMATCH', path: ['reference'] }
            ])
        const contribution = selected?.contribution
        if (!contribution)
            throw pipelineConfigurationError('PIPELINE_CONTRIBUTION_NOT_FOUND', [
                { code: 'PIPELINE_CONTRIBUTION_NOT_FOUND', path: ['contributionKey'] }
            ])
        const source = contribution?.configurations.find((item) => item.binding.templateRef === input.templateRef)
        const form = contribution?.forms?.find((item) => item.templateRef === input.templateRef)
        if (!source || !form)
            throw pipelineConfigurationError(
                'PIPELINE_TEMPLATE_REF_MISMATCH',
                contribution.configurations.map(({ binding }) => ({
                    code: 'PIPELINE_TEMPLATE_REF_MISMATCH',
                    path: ['templateRef'],
                    ref: binding.templateRef,
                    message: t('server-ai:Error.PipelineTemplateRefExpected', {
                        ref: binding.templateRef,
                        defaultValue:
                            'Use this declared templateRef: {{ref}}. The immutable package reference is a separate field.'
                    })
                }))
            )
        if (!isProjectPipelineApplicable(source.template, access))
            throw new BadRequestException(t('server-ai:Error.ProjectPipelineProjectTypeMismatch'))
        let configuration: ReturnType<typeof configureProjectPipelineFromForm>
        try {
            const defaults = pipelineConfigurationDefaults(source, form)
            configuration = configureProjectPipelineFromForm(defaults.configuration, defaults.form, input)
        } catch (error) {
            const fields = [
                {
                    path: 'assistants',
                    actual: Object.keys(input.assistants),
                    expected: form.assistantSlots.map(({ slot }) => slot)
                },
                {
                    path: 'runtimes',
                    actual: Object.keys(input.runtimes ?? {}),
                    expected: (form.runtimeSlots ?? []).map(({ slot }) => slot)
                },
                {
                    path: 'parameters',
                    actual: Object.keys(input.parameters),
                    expected: form.parameters.map(({ key }) => key)
                }
            ]
            const issues = fields
                .filter(
                    ({ actual, expected }) =>
                        actual.length !== expected.length || actual.some((key) => !expected.includes(key))
                )
                .map(({ path, expected }) => ({
                    code: 'PIPELINE_CONFIGURATION_FIELDS_MISMATCH',
                    path: [path],
                    message: t('server-ai:Error.PipelineConfigurationKeys', {
                        keys: JSON.stringify(expected),
                        defaultValue:
                            'Use exactly these declared keys: {{keys}}. An empty list requires an empty object.'
                    })
                }))
            const code =
                error instanceof Error && /^PIPELINE_[A-Z_]+$/.test(error.message)
                    ? error.message
                    : 'PIPELINE_CONFIGURATION_INVALID'
            throw pipelineConfigurationError(
                code,
                issues.length
                    ? issues
                    : error instanceof z.ZodError
                      ? error.issues.map(({ code, path }) => ({ code, path }))
                      : [{ code, path: [] }]
            )
        }
        for (const id of new Set(Object.values(input.assistants))) await this.assistants.resolve(context, id)
        for (const selection of Object.values(input.runtimes ?? {}))
            await this.runtimes.resolve(context, selection.bindingId, selection.workspaceId)
        if (selected.appReference)
            await this.commandBus.execute(new RetainAgentProjectAppCommand(selected.appReference))
        const prepared = { requestId: input.requestId, configuration }
        return onlyIfEmpty ? this.launch.configure(context, prepared, true) : this.launch.configure(context, prepared)
    }
}
