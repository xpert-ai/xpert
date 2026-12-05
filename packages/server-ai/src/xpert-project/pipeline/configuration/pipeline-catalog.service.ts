import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ListAgentProjectAppsQuery, type InstalledProjectApp } from '../../../agent-plugin/projects/queries/index'
import { RetainAgentProjectAppCommand } from '../../../agent-plugin/projects/commands/index'
import { projectAppContribution } from '../../../agent-plugin/projects/project-app-contribution'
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
        private readonly commandBus: CommandBus
    ) {}

    private async catalog(context: ProjectPipelineContext) {
        const apps = await this.queryBus.execute<ListAgentProjectAppsQuery, InstalledProjectApp[]>(
            new ListAgentProjectAppsQuery()
        )
        return [
            ...this.contributions.listForActor(context.actor).map((contribution) => ({
                contribution,
                appReference: undefined
            })),
            ...apps.map((app) => ({ contribution: projectAppContribution(app), appReference: app.reference }))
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
        request: ProjectPipelineCatalogRequest = {}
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
            items: (await this.catalog(context)).flatMap(({ contribution }) =>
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

    async configure(context: ProjectPipelineContext, request: ProjectPipelineCatalogConfigure) {
        const input = projectPipelineCatalogConfigureSchema.parse(request)
        const access = await this.access.assertManage(context)
        if (access.role === 'assistant') throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        const selected = (await this.catalog(context)).find(
            ({ contribution }) => contribution.key === input.contributionKey
        )
        const contribution = selected?.contribution
        const source = contribution?.configurations.find((item) => item.binding.templateRef === input.templateRef)
        const form = contribution?.forms?.find((item) => item.templateRef === input.templateRef)
        if (!source || !form) throw new BadRequestException(t('server-ai:Error.ProjectPipelineConfigurationInvalid'))
        if (!isProjectPipelineApplicable(source.template, access))
            throw new BadRequestException(t('server-ai:Error.ProjectPipelineProjectTypeMismatch'))
        let configuration: ReturnType<typeof configureProjectPipelineFromForm>
        try {
            const defaults = pipelineConfigurationDefaults(source, form)
            configuration = configureProjectPipelineFromForm(defaults.configuration, defaults.form, input)
        } catch {
            throw new BadRequestException(t('server-ai:Error.ProjectPipelineConfigurationInvalid'))
        }
        for (const id of new Set(Object.values(input.assistants))) await this.assistants.resolve(context, id)
        for (const selection of Object.values(input.runtimes ?? {}))
            await this.runtimes.resolve(context, selection.bindingId, selection.workspaceId)
        if (selected.appReference)
            await this.commandBus.execute(new RetainAgentProjectAppCommand(selected.appReference))
        return this.launch.configure(context, { requestId: input.requestId, configuration })
    }
}
