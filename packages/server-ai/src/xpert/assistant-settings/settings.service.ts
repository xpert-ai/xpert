import { primaryRequirements, draftModelRoles, llmRoleSchema, loadRoleSnapshots } from '../../copilot/llm-defaults'
import { findDefaultLlmSelection } from '../../copilot/llm-selection'
import { AssistantDslService } from '../assistant-creation/dsl.service'
import { creationNode, configure, policy, CREATION } from '../assistant-creation/policy'
// Only named projections leave the server. Every action resolves its host and actor again.
// Personal binding changes and QR sessions are independent of the shared publication lifecycle.
import { ConnectorService } from '../../connector/connector.service'
import { projectOrchestration } from './orchestration/graph-projection'
import { SkillRepositoryService } from '../../skill-repository/skill-repository.service'
import { randomUUID } from 'node:crypto'
import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import {
    AGENT_WORKBENCH_SLOT,
    AiModelTypeEnum,
    AssistantBindingScope,
    AssistantCode,
    getTagTargets,
    LanguagesEnum,
    PermissionsEnum,
    TagCategoryEnum,
    templateSetupUpdateSchema,
    templateUpgradeActionSchema,
    templateUpgradeInputSchema,
    type ModelSelectionMetadata,
    type IXpert,
    type XpertResolvedViewHostContext,
    type XpertViewQuery,
    deriveXpertMarketplaceTechnicalProfile,
    type TXpertCommandProfile
} from '@xpert-ai/contracts'
import { RequestContext, type XpertViewFileActionFile } from '@xpert-ai/plugin-sdk'
import {
    BusinessArea,
    FileStorage,
    IntegrationService,
    StorageFileService,
    Tag,
    ViewExtensionService
} from '@xpert-ai/server-core'
import { toggleFeatures } from '@xpert-ai/server-config'
import { t } from 'i18next'
import { IsNull } from 'typeorm'
import sharp from 'sharp'
import { z } from 'zod'
import { AssistantBindingService } from '../../assistant-binding/assistant-binding.service'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { StatisticsDailyMessagesQuery } from '../../chat-conversation/queries/index'
import { XpertTask } from '../../xpert-task/xpert-task.entity'
import { FindCopilotModelsQuery, ModelParameterRulesQuery } from '../../copilot/queries/index'
import { modelSelectionMetadata } from '../../copilot-model/model-selection-metadata'
import type { CopilotWithProviderDto } from '../../copilot/dto'
import { AssistantConfigurationService } from '../configuration/assistant-configuration.service'
import { XpertTriggerConnectionService } from '../trigger-connection/index'
import { XpertDeleteCommand, XpertPublishCommand, XpertSyncTemplateCommand } from '../commands/index'
import { XpertService } from '../xpert.service'
import { AssistantTemplateSetupCommand } from '../template-setup/template-setup.command'
import {
    TemplateRoutinesCommand,
    templateRoutineUpdateSchema
} from '../../xpert-task/template-routines/template-routines.command'
import { TemplateUpgradeService } from '../template-lifecycle/template-upgrade.service'
import { resolveXpertTemplateSource } from '../shared/template/template-source'
import { parseCapabilityTemplateId } from '../../xpert-template/capabilities/template-capability-reference'
import { AssistantSettingsAccessPolicy } from './settings-access.policy'
import { SETTINGS_PROVIDER } from './settings.constants'
import { editableDraft, projectSettings, publicIcon } from './projection'
import { applyXpertSettingsChanges } from './apply-settings'
import { checkDraftRevision, draftRevision } from '../shared/draft-revision'
import { parseXpertPublishMarketplaceInput } from '../shared/marketplace-profile.parser'
import { invalid, SettingsGraphService } from './graph.service'
import { save, revision, preferences, connection, toolsInput } from './settings.schema'
import { EnvironmentService } from '../../environment'
import { PromptWorkflowService } from '../../prompt-workflow/prompt-workflow.service'
import { SkillPackageService } from '../../skill-package/skill-package.service'

const code = AssistantCode.CLAWXPERT
const scope = AssistantBindingScope.USER
const allowedTypes = [AiModelTypeEnum.LLM, AiModelTypeEnum.TTS, AiModelTypeEnum.SPEECH2TEXT]
const selected = z
    .array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/))
    .max(32)
    .optional()

const capabilityConflictCode = 'assistant_capability_conflict'
const capabilityConflictFallback =
    'This capability configuration was changed in Studio. Review it there or reload before editing; no workflow changes were removed.'

function isCapabilityConflict(error: unknown) {
    return error instanceof ConflictException
}

const publicationInput = z
    .object({
        revision,
        // Keep the host publish action backwards compatible while the Settings page
        // supplies the complete release form. The page still enforces the required
        // ten-character note before invoking this action.
        newVersion: z.boolean().optional(),
        releaseNotes: z.string().trim().min(10).max(32000).optional(),
        environmentId: z.string().uuid().nullable().optional(),
        businessAreaId: z.string().uuid().nullable().optional(),
        marketplace: z.unknown().optional()
    })
    .strict()
const publicationVersionAction = z.object({ versionId: z.string().uuid() }).strict()
const commandProfileEntryInput = z
    .object({
        id: z.string().optional(),
        source: z.enum(['xpert', 'workspace_prompt_workflow', 'skill']),
        enabled: z.boolean().optional(),
        order: z.number().finite().optional(),
        priority: z.enum(['normal', 'preferred']).optional(),
        workflowId: z.string().optional(),
        skillCommandName: z.string().optional(),
        snapshot: z.unknown().optional(),
        name: z.string().optional(),
        label: z.string().optional(),
        description: z.string().optional(),
        icon: z.unknown().optional(),
        category: z.string().optional(),
        aliases: z.array(z.string()).optional(),
        argsHint: z.string().optional(),
        template: z.string().optional(),
        actionType: z.enum(['insert_text', 'insert_invocation', 'submit_prompt']).optional(),
        runtimeCapabilities: z.unknown().optional(),
        availability: z.record(z.unknown()).optional()
    })
    .passthrough()
const commandProfileInput = z
    .object({
        version: z.literal(1),
        enabled: z.boolean().optional(),
        commands: z.array(commandProfileEntryInput).optional()
    })
    .strict()

function modelDisplay({ provider, connectionName, features, contextWindow }: ModelSelectionMetadata) {
    return {
        provider: provider && { id: provider.id, label: provider.label, iconUrl: provider.iconUrl },
        connectionName,
        features,
        contextWindow
    }
}

@Injectable()
export class AssistantSettingsService {
    constructor(
        private readonly access: AssistantSettingsAccessPolicy,
        private readonly dsl: AssistantDslService,
        private readonly xperts: XpertService,
        private readonly bindings: AssistantBindingService,
        private readonly configuration: AssistantConfigurationService,
        private readonly graph: SettingsGraphService,
        private readonly connections: XpertTriggerConnectionService,
        private readonly views: ViewExtensionService,
        private readonly storage: StorageFileService,
        private readonly connectors: ConnectorService,
        private readonly repositories: SkillRepositoryService,
        private readonly integrations: IntegrationService,
        private readonly environments: EnvironmentService,
        private readonly promptWorkflows: PromptWorkflowService,
        private readonly skillPackages: SkillPackageService,
        private readonly queries: QueryBus,
        private readonly commands: CommandBus,
        private readonly templateUpgrades: TemplateUpgradeService
    ) {}

    private load(ctx: XpertResolvedViewHostContext, options: { allowArchived?: boolean } = {}) {
        return this.access.loadAuthorizedAssistant(
            ctx,
            ['agent', 'agent.copilotModel', 'copilotModel', 'tags'],
            options
        )
    }

    private async binding(id: string) {
        const binding = await this.bindings.getBinding(code, scope)
        return binding?.assistantId === id &&
            binding.enabled !== false &&
            binding.userId === RequestContext.currentUserId()
            ? binding
            : null
    }

    private async models(type: AiModelTypeEnum) {
        if (!allowedTypes.includes(type)) invalid()
        const items = await this.queries.execute<FindCopilotModelsQuery, CopilotWithProviderDto[]>(
            new FindCopilotModelsQuery(type)
        )
        const language = RequestContext.getLanguageCode()
        const defaults =
            type === AiModelTypeEnum.LLM
                ? llmRoleSchema.options.map((role) => ({ role, selection: findDefaultLlmSelection(items, role) }))
                : []
        return items.flatMap((c) =>
            (c.providerWithModels?.models ?? []).map((m) => {
                const defaultRoles = defaults
                    .filter(({ selection }) => selection?.copilotId === c.id && selection?.model === m.model)
                    .map(({ role }) => role)
                return {
                    copilotId: c.id,
                    ...(defaultRoles.length ? { defaultRoles } : {}),
                    provider: c.name ?? c.providerWithModels?.provider,
                    model: m.model,
                    modelType: type,
                    label: m.label,
                    providerKey: c.providerWithModels.provider,
                    display: modelDisplay(modelSelectionMetadata(c, m, language))
                }
            })
        )
    }

    private async tags() {
        const tenantId = RequestContext.currentTenantId()
        const tags = await this.xperts.repository.manager.getRepository(Tag).find({
            where: [
                { tenantId, organizationId: RequestContext.getOrganizationId() },
                { tenantId, organizationId: IsNull() }
            ]
        })
        return tags
            .filter((t) => t.isActive !== false && getTagTargets(t).includes(TagCategoryEnum.XPERT))
            .map(({ id, name }) => ({ id, name }))
    }

    private language() {
        return (RequestContext.getLanguageCode() as LanguagesEnum | undefined) ?? LanguagesEnum.English
    }

    async data(ctx: XpertResolvedViewHostContext, query: XpertViewQuery) {
        const row = await this.load(ctx, { allowArchived: true })
        const id = row.id
        const params = query.parameters ?? {}
        const draft = editableDraft(row)
        switch (params.resource) {
            case 'revision':
                return { revision: draftRevision(row) }
            case 'dsl':
                return this.dsl.read(row)
            case 'orchestration':
                return projectOrchestration(draft, draftRevision(row))
            case 'models':
                return this.models(z.nativeEnum(AiModelTypeEnum).parse(params.modelType))
            case 'rules': {
                const modelType = z.nativeEnum(AiModelTypeEnum).parse(params.modelType)
                const target = (await this.models(modelType)).find(
                    (m) => m.copilotId === params.copilotId && m.model === params.model
                )
                if (!target) invalid(['models'], 'modelUnavailable')
                return (
                    (await this.queries.execute(
                        new ModelParameterRulesQuery(target.providerKey, modelType, target.model)
                    )) ?? []
                )
            }
            case 'tags':
                return this.tags()
            case 'repositories':
                return (
                    await this.repositories.findAllInOrganizationOrTenant({ order: { updatedAt: 'DESC' } })
                ).items.map(({ id, name }) => ({ value: id, label: name }))
            case 'connectorProviders':
                if (!row.workspaceId) invalid(['assistant', 'workspace'], 'workspaceUnavailable')
                return (await this.connectors.providerOptions(row.workspaceId)).map(({ value, label, icon }) => ({
                    value,
                    label,
                    icon: publicIcon(icon)
                }))
            case 'connectors': {
                if (!row.workspaceId) invalid(['assistant', 'workspace'], 'workspaceUnavailable')
                const list = await this.connectors.selectOptions(
                    row.workspaceId,
                    z.string().max(200).nullish().parse(params.provider)
                )
                const providers = list.some((option) => !option.avatarUrl)
                    ? await this.connectors.providerOptions(row.workspaceId)
                    : []
                const icons = new Map(providers.map((p) => [p.value, publicIcon(p.icon)]))
                return list.map(({ value, label, avatarUrl, provider }) => ({
                    value,
                    label,
                    avatarUrl,
                    icon: icons.get(provider)
                }))
            }
            case 'integrations':
                return (
                    await this.integrations.availableForUsage({
                        usage: 'bind',
                        provider: z.string().max(200).nullish().parse(params.provider),
                        features: z.string().max(200).nullish().parse(params.features)
                    })
                ).map(({ value, label, avatar, icon }) => ({ value, label, avatarUrl: avatar, icon: publicIcon(icon) }))
            case 'views':
                return (await this.views.listSlotViews('agent', id, AGENT_WORKBENCH_SLOT, { isDraft: true }))
                    .filter((m) => m.visible !== false && m.source.provider !== SETTINGS_PROVIDER)
                    .map(({ key, title, icon, workbench }) => {
                        const glyph = workbench?.menu?.icon ?? icon
                        return {
                            key,
                            title: workbench?.menu?.label ?? title,
                            icon: glyph
                                ? {
                                      type: glyph.type,
                                      value: glyph.value,
                                      ...(glyph.color ? { color: glyph.color } : {})
                                  }
                                : undefined
                        }
                    })
            case 'capabilities': {
                const selection = selected.parse(params.selected)
                try {
                    const [info, providers] = await Promise.all([
                        this.configuration.getCapabilities(id, RequestContext.getLanguageCode(), selection),
                        this.xperts.getSandboxProviders()
                    ])
                    const { options, selected: enabled, realtimeVoice, setup, revision, modelAvailable } = info
                    return {
                        options,
                        selected: enabled,
                        creation: policy.parse(creationNode(draft)?.options ?? {}),
                        realtimeVoice,
                        revision,
                        modelAvailable,
                        canInstall: setup.canInstall,
                        reason: setup.reason,
                        realtimeModels: (setup.realtimeModels ?? []).map((model) => ({
                            id: model.id,
                            label: model.label,
                            voices: model.voices,
                            defaultVoice: model.defaultVoice,
                            display: modelDisplay(model)
                        })),
                        sandboxProvider: draft.team.features?.sandbox?.provider,
                        providers: providers.map((p) => p.type)
                    }
                } catch (error) {
                    // Capability state is fail-closed in the configuration service. A Studio edit must never be
                    // silently removed, while the settings view can still render a read-only explanation.
                    if (!isCapabilityConflict(error)) throw error
                    const message = t('server-ai:Error.AssistantCapabilityConflict') || capabilityConflictFallback
                    return {
                        conflict: { code: capabilityConflictCode, message },
                        options: [],
                        selected: selection ?? draft.team.options?.assistantCapabilities?.selected ?? [],
                        creation: policy.parse(creationNode(draft)?.options ?? {}),
                        realtimeVoice: undefined,
                        revision: draftRevision(row),
                        modelAvailable: null,
                        canInstall: false,
                        reason: message,
                        realtimeModels: [],
                        sandboxProvider: draft.team.features?.sandbox?.provider,
                        providers: []
                    }
                }
            }
            case 'skills':
            case 'middleware':
            case 'subagents':
            case 'externalExperts':
                return this.graph.data(draft, params.resource)
            case 'assistant':
                return this.graph.triggerData(draft)
            case 'templateSetup': {
                const setup = await this.commands.execute(new AssistantTemplateSetupCommand(id))
                const source = resolveXpertTemplateSource(row)
                return {
                    ...setup,
                    currentTemplate: source && {
                        catalogId: parseCapabilityTemplateId(source.templateId)?.templateId ?? source.templateId,
                        key: source.templateKey,
                        source: source.source,
                        provider: source.pluginDisplayName || source.pluginName,
                        version:
                            source.pluginVersion ||
                            source.manifest?.version ||
                            draft.team.options?.templateDefinition?.manifest?.version
                    }
                }
            }
            case 'templateSources':
                return this.templateUpgrades.sources(id, this.language())
            case 'templateUpgrade': {
                const targetTemplateId = z.string().trim().min(1).max(500).optional().parse(params.targetTemplateId)
                return this.templateUpgrades.preview(id, this.language(), targetTemplateId)
            }
            case 'commands':
                return this.commandData(row)
            case 'personalization': {
                const binding = await this.binding(id)
                if (!binding) throw new ForbiddenException()
                const prefs = await this.bindings.getBindingPreference(code, scope)
                if (prefs && prefs.assistantBindingId !== binding.id) throw new ForbiddenException()
                return { bindingId: binding.id, soul: prefs?.soul ?? '', profile: prefs?.profile ?? '' }
            }
            case 'statistics': {
                const start = new Date()
                start.setDate(start.getDate() - start.getDay() - 77)
                start.setHours(0, 0, 0, 0)
                const where = { tenantId: ctx.tenantId, organizationId: ctx.organizationId, xpertId: id }
                const manager = this.xperts.repository.manager
                const [conversations, tasks, series, binding] = await Promise.all([
                    manager.getRepository(ChatConversation).countBy(where),
                    manager.getRepository(XpertTask).countBy({ ...where, createdById: ctx.userId }),
                    this.queries.execute<StatisticsDailyMessagesQuery, { date: string; count: string }[]>(
                        new StatisticsDailyMessagesQuery(start.toISOString(), new Date().toISOString(), id, true)
                    ),
                    this.binding(id)
                ])
                return {
                    conversations,
                    tasks,
                    series: series.map((s) => ({ date: s.date, count: Number(s.count) })),
                    boundAt: binding?.createdAt
                }
            }
            case 'publication':
                return this.publication(row)
            case undefined:
            case 'settings':
                return {
                    id,
                    name: row.name,
                    workspaceDataScope: row.workspaceDataScope,
                    revision: draftRevision(row),
                    hasDraft: !!row.draft,
                    pending: !!row.options?.pendingPublication,
                    archived: row.active === false,
                    bound: !!(await this.binding(id)),
                    canConnect: RequestContext.hasPermission(PermissionsEnum.INTEGRATION_EDIT),
                    values: projectSettings(draft)
                }
            default:
                invalid(['advanced'], 'unsupportedAction')
        }
    }

    private async commandData(row: Awaited<ReturnType<AssistantSettingsService['load']>>) {
        const sourceProfile = row.draft?.team?.commandProfile ?? row.commandProfile
        const profile = sourceProfile ?? { version: 1 as const, commands: [] }
        const workspaceId = row.workspaceId
        if (!workspaceId) {
            return {
                profile,
                runtime: { hasProfile: profile.enabled === true },
                workflows: [],
                skills: []
            }
        }

        const [workflowResult, skillResult, runtime] = await Promise.all([
            this.promptWorkflows.getAllByWorkspace(
                workspaceId,
                { where: {}, skip: 0, withDeleted: false, order: { name: 'ASC' }, take: 50 },
                false,
                RequestContext.currentUser()
            ),
            this.skillPackages.getAllByWorkspace(
                workspaceId,
                { where: {}, skip: 0, withDeleted: false, order: { updatedAt: 'DESC' }, take: 50 },
                false,
                RequestContext.currentUser()
            ),
            this.promptWorkflows.resolveRuntimeCommandProfile({
                ...row,
                commandProfile: sourceProfile
            })
        ])

        return {
            profile,
            runtime: { hasProfile: runtime.hasProfile },
            workflows: workflowResult.items
                .filter(
                    (workflow) =>
                        !workflow.archivedAt &&
                        (!workflow.associatedXpertIds?.length || workflow.associatedXpertIds.includes(row.id))
                )
                .map(({ id, name, label, description, template }) => ({ id, name, label, description, template })),
            skills: skillResult.items.map(({ id, name, metadata }) => ({
                id,
                name,
                commands: Array.isArray(metadata?.commands) ? metadata.commands : []
            }))
        }
    }

    private async publication(row: Awaited<ReturnType<AssistantSettingsService['load']>>) {
        let areas: BusinessArea[] = []
        let businessAreaLoadFailed = false
        try {
            areas = await this.xperts.repository.manager.getRepository(BusinessArea).find({
                where: {
                    tenantId: row.tenantId,
                    organizationId: row.organizationId ?? IsNull()
                },
                order: { name: 'ASC' },
                take: 500
            })
        } catch {
            businessAreaLoadFailed = true
        }
        const environments = row.workspaceId
            ? await this.environments.findAll({
                  where: [
                      { workspaceId: row.workspaceId, isArchived: false },
                      { workspaceId: row.workspaceId, isArchived: IsNull() }
                  ],
                  order: { name: 'ASC' },
                  take: 500
              })
            : { items: [] }
        return {
            revision: draftRevision(row),
            version: row.version ?? null,
            latest: row.latest === true,
            hasDraft: !!row.draft,
            pending: !!row.options?.pendingPublication,
            archived: row.active === false,
            environmentId: row.environmentId ?? null,
            businessAreaId: row.businessAreaId ?? null,
            releaseNotes: row.releaseNotes ?? '',
            marketplace: row.marketplace ?? null,
            marketplaceEnabled: toggleFeatures.FEATURE_XPERT_MARKETPLACE === true,
            technical: deriveXpertMarketplaceTechnicalProfile(editableDraft(row)),
            environments: environments.items.flatMap((environment) =>
                environment.id ? [{ id: environment.id, name: environment.name }] : []
            ),
            businessAreaLoadFailed,
            businessAreas: areas.flatMap((area) =>
                area.id ? [{ id: area.id, name: area.name, parentId: area.parentId ?? null }] : []
            ),
            versions: await this.xperts.allVersions(row.id)
        }
    }

    async action(ctx: XpertResolvedViewHostContext, key: string, input: unknown) {
        const row = await this.load(ctx)
        const id = row.id
        if (key === 'commands') {
            const profile = commandProfileInput.parse(input) as TXpertCommandProfile
            const validated = await this.promptWorkflows.validateCommandProfile(row.workspaceId, profile)
            await this.xperts.updateDraft(id, {
                team: { commandProfile: validated }
            })
            return { saved: true as const }
        }
        if (key === 'templateSetupUpdate') {
            return this.commands.execute(new AssistantTemplateSetupCommand(id, templateSetupUpdateSchema.parse(input)))
        }
        if (key === 'templateRoutineUpdate') {
            const body = z
                .object({
                    key: z.string().trim().min(1).max(200),
                    enabled: z.boolean(),
                    expression: z.string(),
                    timeZone: z.string()
                })
                .strict()
                .parse(input)
            const update = templateRoutineUpdateSchema.parse(body)
            return this.commands.execute(new TemplateRoutinesCommand(id, { key: body.key, ...update }))
        }
        if (key === 'templateSync') {
            return this.commands.execute(new XpertSyncTemplateCommand(id, this.language()))
        }
        if (key === 'templateUpgradeApply') {
            return this.templateUpgrades.apply(id, this.language(), templateUpgradeInputSchema.parse(input))
        }
        if (key === 'templateUpgradeResume') {
            const operation = templateUpgradeActionSchema.parse(input)
            return this.templateUpgrades.resume(id, operation.operationId)
        }
        if (key === 'templateUpgradeRollback') {
            const operation = templateUpgradeActionSchema.parse(input)
            return this.templateUpgrades.rollback(id, operation.operationId)
        }
        if (key === 'editDsl') return this.dsl.edit(row, input)
        if (key === 'preferences') {
            const data = preferences.parse(input)
            if ((await this.binding(id))?.id !== data.bindingId) throw new ForbiddenException()
            await this.bindings.upsertBindingPreference(
                code,
                { scope, soul: data.soul, profile: data.profile },
                { id: data.bindingId, assistantId: id }
            )
            return { saved: true }
        }
        if (key === 'connection') {
            const action = connection.parse(input)
            if (
                (action.operation === 'begin' || action.operation === 'complete') &&
                !RequestContext.hasPermission(PermissionsEnum.INTEGRATION_EDIT)
            )
                throw new ForbiddenException()
            switch (action.operation) {
                case 'begin':
                    return this.connections.begin(id, action.provider)
                case 'poll':
                    return this.connections.poll(id, action.provider, action.session)
                case 'cancel':
                    await this.connections.cancel(id, action.provider, action.session)
                    return { cancelled: true }
                case 'complete':
                    return this.connections.complete(id, action.provider, action.session)
                case 'disconnect':
                    return this.connections.disconnect(id, action.provider)
            }
        }
        if (key === 'tools') {
            const body = toolsInput.parse(input)
            return this.graph.tools(id, body.provider, body.options)
        }
        if (key === 'publish') {
            const body = publicationInput.parse(input)
            checkDraftRevision(row, body.revision)
            if (!row.draft || row.options?.pendingPublication) invalid()
            const marketplace = parseXpertPublishMarketplaceInput(body.marketplace)
            const result = await this.commands.execute<XpertPublishCommand, IXpert>(
                new XpertPublishCommand(
                    id,
                    body.newVersion ?? false,
                    body.environmentId,
                    body.releaseNotes ?? t('server-ai:AssistantSettingsReleaseNotes'),
                    marketplace,
                    body.businessAreaId,
                    false,
                    undefined,
                    undefined,
                    body.revision
                )
            )
            return { published: true as const, version: result?.version ?? null }
        }
        if (key === 'resume') {
            const body = z.object({ revision }).strict().parse(input)
            checkDraftRevision(row, body.revision)
            if (!row.options?.pendingPublication) invalid(['sharing'], 'publicationUnavailable')
            const result = await this.commands.execute<XpertPublishCommand, IXpert>(
                new XpertPublishCommand(
                    id,
                    false,
                    undefined,
                    t('server-ai:AssistantSettingsReleaseNotes'),
                    undefined,
                    undefined,
                    true,
                    row.version,
                    undefined,
                    body.revision
                )
            )
            return { published: true as const, version: result?.version ?? null }
        }
        if (key === 'setLatest') {
            const body = publicationVersionAction.parse(input)
            const target = await this.xperts.findOne(body.versionId)
            if (
                target.tenantId !== row.tenantId ||
                target.organizationId !== row.organizationId ||
                target.workspaceId !== row.workspaceId ||
                target.type !== row.type ||
                target.slug !== row.slug ||
                target.active === false
            )
                throw new ForbiddenException()
            await this.xperts.assertCanAuthorById(target.id)
            await this.xperts.setAsLatest(target.id)
            return { latest: target.id }
        }
        if (key === 'deleteVersion') {
            const body = publicationVersionAction.parse(input)
            const target = await this.xperts.findOne(body.versionId)
            if (
                target.tenantId !== row.tenantId ||
                target.organizationId !== row.organizationId ||
                target.workspaceId !== row.workspaceId ||
                target.type !== row.type ||
                target.slug !== row.slug ||
                target.latest
            )
                throw new ForbiddenException()
            await this.commands.execute(new XpertDeleteCommand(target.id))
            return { deleted: true as const, current: target.id === row.id }
        }
        if (key !== 'save' || row.options?.pendingPublication) invalid(['advanced'], 'draftUnavailable')
        const body = save.parse(input)
        checkDraftRevision(row, body.revision)
        const { capabilities, ...changes } = body.changes
        let draft = editableDraft(row)
        if (capabilities) {
            const language = RequestContext.getLanguageCode()
            const info = await this.configuration.getCapabilities(id, language, capabilities.capabilities)
            if (
                capabilities.capabilities.some(
                    (k) => !info.options.some((o) => o.key === k && (o.available || o.required))
                )
            )
                invalid(['capabilities', 'capabilities'], 'capabilityUnavailable')
            if (
                capabilities.sandboxProvider &&
                !(await this.xperts.getSandboxProviders()).some((p) => p.type === capabilities.sandboxProvider)
            )
                invalid(['capabilities', 'sandboxProvider'], 'sandboxProviderUnavailable')
            const enabled = (key: string) =>
                info.options.some(
                    (item) => item.key === key && (item.required || capabilities.capabilities.includes(key))
                )
            const voice = enabled('realtime-voice') ? capabilities.realtimeVoice : undefined
            if (
                enabled('realtime-voice') &&
                !info.setup.realtimeModels?.some(
                    (m) => m.id === voice?.modelId && m.voices.some((v) => v.id === voice.voice)
                )
            )
                invalid(['capabilities', 'realtimeVoice'], 'realtimeVoiceUnavailable')
            let composition
            try {
                composition = await this.configuration.previewCapabilities(
                    id,
                    language,
                    {
                        revision: body.revision,
                        capabilities: capabilities.capabilities,
                        sandboxProvider: enabled('sandbox-tools') ? (capabilities.sandboxProvider ?? '') : undefined,
                        realtimeVoice: voice ? { modelId: voice.modelId, voice: voice.voice } : undefined
                    },
                    changes.models?.defaultModelRole
                        ? (await loadRoleSnapshots(this.queries, new Set([changes.models.defaultModelRole])))[
                              changes.models.defaultModelRole
                          ]
                        : changes.models?.primary
                )
                if (enabled(CREATION) && capabilities.creation) configure(composition, capabilities.creation)
            } catch (error) {
                if (error instanceof BadRequestException) invalid(['capabilities'], 'capabilityConfigurationInvalid')
                throw error
            }
            draft = {
                ...draft,
                nodes: composition.nodes,
                connections: composition.connections,
                team: { ...draft.team, options: composition.team.options, features: composition.team.features }
            }
        }
        const before = projectSettings(draft)
        if (changes.general) {
            const tags = [...(await this.tags()), ...before.general.tags]
            changes.general.tags = changes.general.tags.map(
                (tag) => tags.find((t) => t.id === tag.id) ?? invalid(['general', 'tags'], 'tagUnavailable')
            )
            try {
                await this.xperts.validateTagAssociations({ ...row, tags: changes.general.tags })
            } catch (error) {
                if (error instanceof BadRequestException) invalid(['general', 'tags'], 'tagAssociationUnavailable')
                throw error
            }
        }
        const after = { ...before, ...changes }
        for (const section of Object.keys(changes) as Array<keyof typeof changes>)
            draft = applyXpertSettingsChanges(draft, before, after, section)
        if (body.graph) draft = await this.graph.apply(draft, body.graph)
        if (changes.models || body.graph)
            await loadRoleSnapshots(this.queries, draftModelRoles(draft), undefined, primaryRequirements(draft.team))
        return { revision: await this.xperts.saveSettingsDraft(row, draft, body.revision) }
    }

    async avatar(ctx: XpertResolvedViewHostContext, file: XpertViewFileActionFile) {
        await this.load(ctx)
        if (!file.buffer.length || file.buffer.length > 5 * 1024 * 1024)
            invalid(['general', 'avatar'], 'avatarTooLarge')
        const image = sharp(file.buffer, { limitInputPixels: 16000000 })
        const metadata = await image.metadata().catch(() => invalid(['general', 'avatar'], 'avatarInvalid'))
        if (!['jpeg', 'png', 'webp', 'gif'].includes(metadata.format)) invalid(['general', 'avatar'], 'avatarInvalid')
        const bytes = await image
            .rotate()
            .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
            .png()
            .toBuffer()
        const provider = new FileStorage().getProvider()
        const stored = await provider.putFile(bytes, 'files/' + ctx.tenantId + '/' + randomUUID() + '.png')
        const record = await this.storage.createStorageFile({ ...stored, mimetype: 'image/png' }, provider.name)
        return { url: record.url || stored.url }
    }
}
