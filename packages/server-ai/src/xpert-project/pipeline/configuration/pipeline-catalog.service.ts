import { capabilityMethodFor } from '../../../shared/runtime/capability-method'
import { ProjectPluginRead } from '../../../agent-plugin/catalog/project-plugin-read'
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
import { pipelineConfigurationError } from './pipeline-configuration-error'
import { z } from 'zod/v3'

const CapabilityMethod = capabilityMethodFor(ProjectPipelineCatalogRuntimeCapability)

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
        includeVersions = false,
        read?: ProjectPluginRead
    ) {
        const apps = await this.queryBus.execute<ListAgentProjectAppsQuery, InstalledProjectApp[]>(
            new ListAgentProjectAppsQuery(false, read)
        )
        const templates = await this.queryBus.execute<ListAgentPipelineTemplatesQuery, InstalledPipelineTemplate[]>(
            new ListAgentPipelineTemplatesQuery(reference, includeVersions, read)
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

    @CapabilityMethod({ access: 'read', maxArgs: 2 })
    bindings(
        context: ProjectPipelineContext,
        input?: ProjectPipelineCatalogRequest & { after?: string; limit?: number }
    ) {
        return this.saved.list(context, input)
    }
    @CapabilityMethod({ access: 'read', maxArgs: 3 })
    binding(context: ProjectPipelineContext, bindingId: string, input?: ProjectPipelineCatalogRequest) {
        return this.saved.get(context, bindingId, input)
    }

    bindingView(
        context: ProjectPipelineContext,
        input: ProjectPipelineCatalogRequest & { after?: string; limit?: number }
    ) {
        return this.saved.view(context, input)
    }

    @CapabilityMethod({ access: 'read', maxArgs: 2 })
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
        if (!access.canManage) return { canManage: false, items: [], ...commandMetadata }
        const candidates = new Map<string, Awaited<ReturnType<typeof this.assistants.candidate>> | null>()
        const items: ProjectPipelineCatalog['items'] = []
        const members = new Set(access.assistantIds)
        const read = { context, plugins: new ProjectPluginRead(includeVersions) }
        for (const { contribution } of await this.catalog(context, undefined, includeVersions, read.plugins)) {
            for (const declaration of contribution.configurations) {
                if (!isProjectPipelineApplicable(declaration.template, access)) continue
                const entry = pipelineConfigurationDefaults(
                    declaration,
                    contribution.forms?.find((form) => form.templateRef === declaration.binding.templateRef)
                )
                if (!canReadProjectPipelineConfiguration(entry.configuration, input, entry.form)) continue
                const assistants: ProjectPipelineCatalog['items'][number]['assistants'] = []
                for (const row of await this.assistants.eligible(context, entry.configuration, read)) {
                    if (!members.has(row.xpertId)) continue
                    if (!candidates.has(row.xpertId)) {
                        try {
                            candidates.set(row.xpertId, await this.assistants.candidate(context, row.xpertId))
                        } catch (error) {
                            if (!(error instanceof ForbiddenException || error instanceof NotFoundException))
                                throw error
                            candidates.set(row.xpertId, null)
                        }
                    }
                    const target = candidates.get(row.xpertId)
                    if (target && target.id === row.xpertId)
                        assistants.push({ ...target, roleKey: row.roleKey, appointmentId: row.appointmentId })
                }
                items.push({ contributionKey: contribution.key, assistants, ...entry })
            }
        }
        const runtimeBindings =
            RequestContext.currentApiPrincipal()?.principalType === 'client_secret'
                ? []
                : await this.runtimes.candidates(context)
        return {
            canManage: true,
            ...commandMetadata,
            runtimeBindings,
            ...(input.protocol !== undefined ? { hostCapabilities: pipelineHostCapabilities() } : {}),
            items
        }
    }

    /** New projects never appoint an Assistant implicitly, even with exactly one candidate. */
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
        return { status: 'configuration_required' }
    }

    @CapabilityMethod({ access: 'write', maxArgs: 2 })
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
        const current = await this.assistants.eligible(context, source)
        const assistants = Object.fromEntries(
            Object.entries(input.appointmentIds).map(([slot, id]) => {
                const executor = source.binding.executorBindings?.[slot]
                const row = current.find((candidate) => candidate.appointmentId === id)
                if (
                    !row ||
                    executor?.kind !== 'assistant' ||
                    row.roleKey !== executor.roleKey ||
                    !access.assistantIds.includes(row.xpertId)
                )
                    throw pipelineConfigurationError('ASSISTANT_APPOINTMENT_UNAVAILABLE', [
                        { code: 'ASSISTANT_APPOINTMENT_UNAVAILABLE', path: ['appointmentIds', slot] }
                    ])
                return [slot, { xpertId: row.xpertId, appointmentId: id }]
            })
        )
        let configuration: ReturnType<typeof configureProjectPipelineFromForm>
        try {
            const defaults = pipelineConfigurationDefaults(source, form)
            configuration = configureProjectPipelineFromForm(defaults.configuration, defaults.form, {
                ...input,
                assistants
            })
        } catch (error) {
            const fields = [
                {
                    path: 'appointmentIds',
                    actual: Object.keys(input.appointmentIds),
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
                      ? error.issues.map(({ code, path, message }) => ({
                            code: code === 'custom' && /^[A-Z_]+$/.test(message) ? message : code,
                            path,
                            message
                        }))
                      : [{ code, path: [] }]
            )
        }
        for (const id of new Set(Object.values(assistants).map((row) => row.xpertId)))
            await this.assistants.resolve(context, id)
        for (const selection of Object.values(input.runtimes ?? {}))
            await this.runtimes.resolve(context, selection.bindingId, selection.workspaceId)
        if (selected.appReference)
            await this.commandBus.execute(new RetainAgentProjectAppCommand(selected.appReference))
        const prepared = { requestId: input.requestId, configuration }
        return onlyIfEmpty ? this.launch.configure(context, prepared, true) : this.launch.configure(context, prepared)
    }
}
