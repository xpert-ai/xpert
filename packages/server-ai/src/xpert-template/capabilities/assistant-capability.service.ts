import { assertRoleBinding, bindTeamRole, loadRoleSnapshots, roleSnapshots } from '../../copilot/llm-defaults'
import { DefaultModelRole, LlmDefaultRole } from '@xpert-ai/contracts'
import { normalizeAssistantTemplate } from '../definition/normalize-assistant-template'
import {
    templateManifestSchema,
    AssistantCapabilityClient,
    AssistantCapabilityOption,
    AssistantCapabilityToolsetBinding,
    RealtimeVoiceSelection,
    AssistantCapabilityConfiguration,
    iconDefinitionSchema,
    LanguagesEnum,
    ModelFeature,
    RolesEnum,
    TCopilotModel,
    TXpertTeamDraft,
    TXpertTemplate,
    XpertTypeEnum,
    XpertTemplateSetup,
    resolveI18nText
} from '@xpert-ai/contracts'
import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { AssistantCapabilityProviderRegistry, IAssistantCapabilityProvider } from '@xpert-ai/plugin-sdk'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { RealtimeModelCatalog } from './realtime-voice.capability'
import { t } from 'i18next'
import { stringify } from 'yaml'
import { CopilotWithProviderDto } from '../../copilot/dto/copilot-with-provider'
import {
    capabilityTemplateId,
    parseCapabilityTemplateId,
    parseTemplateCapabilities
} from './template-capability-reference'
import { parseCapabilityTemplateDraft } from './template-draft'
import { recordCapabilityState, removeCapabilityState } from './capability-state'
import { bindCapabilityToolsets } from './capability-toolsets'
import { ResolveCapabilityToolsetsQuery } from '../../xpert-toolset/queries/resolve-capability-toolsets.query'
import { blankAssistantTemplate } from './blank-assistant-template'
import { TemplateModelCatalog, templateModelOption } from './template-model-option'
import { findAvailableLlmSelection, findDefaultLlmSelection } from '../../copilot/llm-selection'
import { capabilityGuideSchema } from '../../shared/capabilities/guide.schema'

const localizedGuide = (language: LanguagesEnum) => capabilityGuideSchema((value) => resolveI18nText(value, language))
// Creation checks visit the same catalog repeatedly. Reuse validators, never provider or user data.
const guideSchemas = new Map(Object.values(LanguagesEnum).map((language) => [language, localizedGuide(language)]))

function capabilityMetadata(provider: IAssistantCapabilityProvider, language: LanguagesEnum) {
    const icon = provider.icon && iconDefinitionSchema.safeParse(provider.icon)
    const guide = provider.guide && (guideSchemas.get(language) ?? localizedGuide(language)).parse(provider.guide)
    return {
        key: provider.key,
        label: resolveI18nText(provider.label, language) || provider.key,
        description: resolveI18nText(provider.description, language) || '',
        ...(guide && { guide }),
        ...(icon?.success ? { icon: icon.data } : {})
    }
}

function authoredPrimary(draft: TXpertTeamDraft) {
    const main = draft.nodes.find((node) => node.type === 'agent' && node.key === draft.team.agent?.key)
    // Portable templates can carry a model name without an actual connection.
    return [
        main?.type === 'agent' ? main.entity.copilotModel : undefined,
        draft.team.agent?.copilotModel,
        draft.team.copilotModel
    ].find((value) => value?.copilotId || typeof value?.copilot === 'string')
}

@Injectable()
export class AssistantCapabilityService {
    private readonly logger = new Logger(AssistantCapabilityService.name)
    constructor(
        private readonly registry: AssistantCapabilityProviderRegistry,
        private readonly queries: QueryBus,
        private readonly realtimeCatalog: RealtimeModelCatalog
    ) {}

    blankTemplate(): TXpertTemplate {
        return blankAssistantTemplate(this.registry.list().filter((provider) => provider.availableForBlankAssistant))
    }

    /** Extend a seed with quick-creation providers without changing its existing workflow. */
    quickCreationTemplate(template: TXpertTemplate): TXpertTemplate {
        const draft = parseCapabilityTemplateDraft(template.export_data)
        const declarations = new Map((template.capabilities ?? []).map((item) => [item.key, item.required === true]))
        for (const provider of this.registry.list()) {
            const enabled = provider.isEnabled?.(draft) === true
            if (enabled || (provider.availableForBlankAssistant && provider.supportsQuickCreation))
                declarations.set(provider.key, enabled || declarations.get(provider.key) === true)
        }
        return { ...template, capabilities: [...declarations].map(([key, required]) => ({ key, required })) }
    }

    async creationOptions(
        template: TXpertTemplate,
        language: LanguagesEnum,
        client: AssistantCapabilityClient,
        workspaceId?: string
    ): Promise<(AssistantCapabilityOption & { available: boolean })[]> {
        const { active, options } = this.resolve(template, [])
        const keys = new Set([...active.map((provider) => provider.key), ...options.map((item) => item.key)])
        const draft = parseCapabilityTemplateDraft(template.export_data)
        return Promise.all(
            this.registry
                .list()
                .filter((provider) => keys.has(provider.key))
                .sort((a, b) => a.key.localeCompare(b.key))
                .map(async (provider) => {
                    const enabled = provider.isEnabled?.(draft) === true
                    const supported = !provider.supportedClients || provider.supportedClients.includes(client)
                    const check = supported
                        ? await this.setup(template, language, [provider.key], undefined, undefined, workspaceId)
                        : { canInstall: false, reason: t('server-ai:Error.CapabilityClientUnsupported') }
                    return {
                        ...capabilityMetadata(provider, language),
                        supportsQuickCreation: provider.supportsQuickCreation,
                        enabled,
                        available: check.canInstall,
                        reason: check.reason,
                        supportedClients: provider.supportedClients,
                        clientRequirements: provider.clientRequirements
                    }
                })
        )
    }

    async assertCreationSelection(template: TXpertTemplate, selected: string[], client: AssistantCapabilityClient) {
        const { active } = this.resolve(template, selected)
        const draft = parseCapabilityTemplateDraft(template.export_data)
        for (const provider of active) {
            if (
                selected.includes(provider.key) &&
                !provider.isEnabled?.(draft) &&
                provider.supportedClients &&
                !provider.supportedClients.includes(client)
            )
                throw new BadRequestException(t('server-ai:Error.CapabilityClientUnsupported'))
        }
    }

    realtimeModels() {
        return this.realtimeCatalog.list()
    }

    configurationTemplate(draft: TXpertTeamDraft): TXpertTemplate {
        const template = this.blankTemplate()
        template.capabilities = this.registry
            .list()
            .filter((provider) => provider.availableForBlankAssistant)
            .map((provider) => ({
                key: provider.key,
                required: provider.isEnabled?.(draft) === true
            }))
        template.export_data = stringify(draft)
        return template
    }

    async configurationOptions(
        template: TXpertTemplate,
        draft: TXpertTeamDraft,
        language: LanguagesEnum,
        sandboxProviders: { type: string }[]
    ): Promise<AssistantCapabilityConfiguration['options']> {
        const declarations = new Map(template.capabilities?.map((item) => [item.key, item]))
        return Promise.all(
            this.registry
                .list()
                .filter((provider) => declarations.has(provider.key))
                .map(async (provider) => {
                    let availability = await provider.check({ template, draft, language, sandboxProviders })
                    if (availability.available) {
                        try {
                            await this.resolveToolsets([provider], draft.team.workspaceId)
                        } catch (error) {
                            if (!(error instanceof BadRequestException)) throw error
                            availability = { available: false, reason: error.message }
                        }
                    }
                    return {
                        ...capabilityMetadata(provider, RequestContext.getLanguageCode()),
                        required: declarations.get(provider.key).required === true,
                        available: availability.available,
                        ...(availability.reason !== undefined ? { reason: availability.reason } : {})
                    }
                })
        )
    }

    async setup(
        template: TXpertTemplate,
        language: LanguagesEnum,
        selected: string[] = [],
        sandboxProviders?: { type: string }[],
        installationDraft?: TXpertTeamDraft,
        workspaceId?: string
    ): Promise<XpertTemplateSetup> {
        return (await this.resolveSetup(template, language, selected, sandboxProviders, installationDraft, workspaceId))
            .setup
    }

    /** Resolves model choices before the destination workspace and capability resources exist. */
    async modelSetup(
        template: TXpertTemplate,
        language: LanguagesEnum,
        catalog = new TemplateModelCatalog(this.queries)
    ) {
        return (await this.resolveSetup(template, language, [], undefined, undefined, undefined, catalog)).setup
    }

    private async resolveSetup(
        template: TXpertTemplate,
        language: LanguagesEnum,
        selected: string[],
        sandboxProviders?: { type: string }[],
        installationDraft?: TXpertTeamDraft,
        workspaceId?: string,
        checks: 'installation' | TemplateModelCatalog = 'installation'
    ): Promise<{ setup: XpertTemplateSetup; copilots: CopilotWithProviderDto[] }> {
        const { active, options } = this.resolve(template, selected)
        let manifestValue = template.manifest
        if (!manifestValue && template.export_data) {
            try {
                manifestValue = normalizeAssistantTemplate(template).manifest
            } catch {
                // The common readiness check reports invalid definitions; do not conceal that result with a setup error.
            }
        }
        const manifest = templateManifestSchema.safeParse(manifestValue)
        const modelFeatures = manifest.success ? (manifest.data.execution?.modelFeatures ?? []) : []
        const result: XpertTemplateSetup = {
            optionalCapabilities: options,
            requiredModelFeatures: [
                ...new Set([...modelFeatures, ...active.flatMap((provider) => provider.requiredModelFeatures ?? [])])
            ],
            models: [],
            canInstall: true
        }
        const draft = installationDraft ?? parseCapabilityTemplateDraft(template.export_data)
        if (checks === 'installation') {
            try {
                await this.resolveToolsets(active, workspaceId ?? draft.team.workspaceId)
            } catch (error) {
                if (!(error instanceof BadRequestException)) throw error
                return { setup: { ...result, canInstall: false, reason: error.message }, copilots: [] }
            }
        }
        // Model requirements constrain the catalog; omitting them must not hide model selection for Assistants.
        result.requiresModel =
            template.requiresModelSelection === true ||
            result.requiredModelFeatures.length > 0 ||
            template.type === XpertTypeEnum.Agent ||
            template.type === XpertTypeEnum.Copilot ||
            draft.nodes.some((node) => node.type === 'agent')
        if (!active.length && !result.requiresModel) return { setup: result, copilots: [] }
        const tenantAdministrator = RequestContext.isTenantScope() && RequestContext.hasRole(RolesEnum.SUPER_ADMIN)
        if (!RequestContext.currentTenantId() || (!RequestContext.getOrganizationId() && !tenantAdministrator)) {
            throw new BadRequestException(t('server-ai:Error.TemplateCapabilityOrganizationRequired'))
        }
        for (const provider of checks === 'installation' ? active : []) {
            const availability = await provider.check({ template, draft, language, sandboxProviders })
            if (!availability.available)
                return {
                    setup: {
                        ...result,
                        canInstall: false,
                        reason:
                            availability.reason ??
                            t('server-ai:Error.TemplateCapabilityUnavailable', { capability: provider.key })
                    },
                    copilots: []
                }
        }
        if (checks === 'installation' && active.some((provider) => provider.key === 'realtime-voice'))
            result.realtimeModels = await this.realtimeCatalog.list()
        if (!result.requiresModel) return { setup: result, copilots: [] }
        const catalog = checks === 'installation' ? new TemplateModelCatalog(this.queries) : checks
        const copilots = await catalog.list()
        const eligible = copilots.map(
            (copilot) =>
                new CopilotWithProviderDto({
                    ...copilot,
                    providerWithModels: {
                        ...copilot.providerWithModels,
                        models: copilot.providerWithModels.models.filter((model) =>
                            result.requiredModelFeatures.every(
                                (feature) =>
                                    model.features?.includes(feature) ||
                                    (feature === ModelFeature.TOOL_CALL &&
                                        model.features?.includes(ModelFeature.MULTI_TOOL_CALL))
                            )
                        )
                    }
                })
        )
        result.models = eligible.flatMap((copilot) =>
            copilot.providerWithModels.models.map((model) =>
                templateModelOption(copilot, model, RequestContext.getLanguageCode())
            )
        )
        const authored = authoredPrimary(draft)
        const fixed = findAvailableLlmSelection(eligible, authored)
        const role = draft.team.options?.modelSelection?.defaultModelRole ?? DefaultModelRole.Primary
        const preferred = authored ? fixed : findDefaultLlmSelection(eligible, role)
        if (!fixed && preferred) result.defaultModelRole = role
        result.defaultModelId = result.models.find(
            (option) =>
                option.copilotModel.copilotId === preferred?.copilotId && option.copilotModel.model === preferred?.model
        )?.id
        return {
            setup: result.models.length
                ? result
                : { ...result, canInstall: false, reason: t('server-ai:Error.TemplateCapabilityModelRequired') },
            copilots: eligible
        }
    }

    async prepareInstallation(
        template: TXpertTemplate,
        draft: TXpertTeamDraft,
        language: LanguagesEnum,
        selected: string[],
        model: TCopilotModel | undefined,
        sandboxProviders: { type: string }[],
        requestedRole?: LlmDefaultRole
    ) {
        assertRoleBinding(requestedRole, model)
        // Re-query runtime and governed models immediately before import. Never trust the UI preflight.
        const { setup: check, copilots } = await this.resolveSetup(
            template,
            language,
            selected,
            sandboxProviders,
            draft
        )
        if (!check.canInstall) {
            this.logger.warn({
                phase: 'template_model_preflight',
                eligibleModels: check.models.length,
                requiredFeatures: check.requiredModelFeatures
            })
            throw new BadRequestException(check.reason)
        }
        await this.bindResources(template, draft, selected)
        const role =
            requestedRole ??
            (model === undefined
                ? (check.defaultModelRole ?? draft.team.options?.modelSelection?.defaultModelRole)
                : undefined)
        if (role) {
            if (check.requiresModel) roleSnapshots(copilots, [role], undefined, check.requiredModelFeatures)
            else await loadRoleSnapshots(this.queries, new Set([role]))
            bindTeamRole(draft, role)
            return
        }
        if (model && draft.team.options?.modelSelection) delete draft.team.options.modelSelection.defaultModelRole
        if (!check.requiresModel) {
            if (model) {
                draft.team.copilotModel = model
                draft.team.copilotModelId = null
            }
            return
        }
        const preferred = authoredPrimary(draft)
            ? findAvailableLlmSelection(copilots, authoredPrimary(draft))
            : findDefaultLlmSelection(copilots)
        const choice = model !== undefined ? findAvailableLlmSelection(copilots, model) : preferred
        if (!choice) {
            this.logger.warn({
                phase: 'template_model_selection',
                eligibleModels: check.models.length,
                explicitSelection: model !== undefined
            })
            throw new BadRequestException(t('server-ai:Error.TemplateCapabilityModelRequired'))
        }
        // The selector returns only model identity; retain server-side options when that identity is unchanged.
        draft.team.copilotModel =
            model?.options === undefined &&
            preferred?.copilotId === choice.copilotId &&
            preferred.model === choice.model
                ? { ...preferred, ...choice }
                : choice
        const primary = draft.nodes.find((node) => node.type === 'agent' && node.key === draft.team.agent?.key)
        if (
            primary?.type === 'agent' &&
            (model !== undefined || !findAvailableLlmSelection(copilots, primary.entity.copilotModel))
        ) {
            primary.entity.copilotModel = null
            primary.entity.copilotModelId = null
        }
        if (model && draft.team.agent) {
            draft.team.agent.copilotModel = null
            draft.team.agent.copilotModelId = null
        }
    }

    async configureRealtimeVoice(draft: TXpertTeamDraft, selection?: RealtimeVoiceSelection) {
        if (!draft.team.features?.realtimeVoice?.enabled) {
            if (selection) throw new BadRequestException(t('server-ai:Error.RealtimeConfigurationInvalid'))
            return
        }
        const model = (await this.realtimeCatalog.list()).find((entry) => entry.id === selection?.modelId)
        if (!model || !model.voices.some((voice) => voice.id === selection?.voice))
            throw new BadRequestException(t('server-ai:Error.RealtimeConfigurationInvalid'))
        draft.team.features.realtimeVoice = { enabled: true, copilotModel: model.copilotModel, voice: selection.voice }
        const state = draft.team.options?.assistantCapabilities
        if (state?.realtimeVoice) state.realtimeVoice.after = structuredClone(draft.team.features.realtimeVoice)
    }

    async bindResources(template: TXpertTemplate, draft: TXpertTeamDraft, selected: string[]) {
        const { active } = this.resolve(template, selected)
        const bindings = await this.resolveToolsets(active, draft.team.workspaceId)
        if (!bindings.length) return
        const before = removeCapabilityState(draft)
        bindCapabilityToolsets(draft, bindings)
        recordCapabilityState(before, draft, selected)
    }

    private async resolveToolsets(providers: IAssistantCapabilityProvider[], workspaceId?: string) {
        const requirements = providers.flatMap((provider) => provider.toolsets ?? [])
        if (!requirements.length) return []
        if (!workspaceId) throw new BadRequestException(t('server-ai:Error.CapabilityWorkspaceRequired'))
        return this.queries.execute<ResolveCapabilityToolsetsQuery, AssistantCapabilityToolsetBinding[]>(
            new ResolveCapabilityToolsetsQuery(workspaceId, requirements)
        )
    }

    async compose(
        template: TXpertTemplate,
        language: LanguagesEnum,
        selected: string[],
        loadTemplate: (id: string) => Promise<TXpertTemplate>
    ): Promise<TXpertTemplate> {
        const { active } = this.resolve(template, selected)
        if (!active.length && !template.requiresModelSelection) return template
        const draft = parseCapabilityTemplateDraft(template.export_data)
        const before = structuredClone(draft)
        for (const provider of active) {
            if (!provider.isEnabled?.(draft)) await provider.apply({ template, draft, language, loadTemplate })
        }
        recordCapabilityState(before, draft, selected)
        const id = capabilityTemplateId(template.id, selected)
        return {
            ...template,
            id,
            key: id,
            enabledCapabilities: active.map(({ key }) => key),
            export_data: stringify(draft),
            contentHash: undefined
        }
    }

    private resolve(template: TXpertTemplate, selected: string[]) {
        const providers = new Map(this.registry.list().map((provider) => [provider.key, provider]))
        const reference = parseCapabilityTemplateId(template.id)
        const templateId = reference?.templateId ?? template.id
        const requested = parseTemplateCapabilities([...selected, ...(reference?.capabilities ?? [])])
        const declarations = new Map((template.capabilities ?? []).map((entry) => [entry.key, entry.required === true]))
        for (const provider of providers.values()) {
            const entry = provider.templates?.find((entry) => entry.templateId === templateId)
            if (entry) declarations.set(provider.key, entry.required || declarations.get(provider.key) === true)
        }
        for (const key of requested) {
            if (!declarations.has(key))
                throw new BadRequestException(t('server-ai:Error.TemplateCapabilityNotSupported'))
        }
        const active: IAssistantCapabilityProvider[] = []
        const options: XpertTemplateSetup['optionalCapabilities'] = []
        for (const [key, required] of [...declarations].sort(([a], [b]) => a.localeCompare(b))) {
            const provider = providers.get(key)
            if (!provider) {
                if (required || requested.includes(key))
                    throw new BadRequestException(
                        t('server-ai:Error.TemplateCapabilityUnavailable', { capability: key })
                    )
                continue
            }
            if (!required)
                options.push({
                    ...capabilityMetadata(provider, RequestContext.getLanguageCode()),
                    ...(provider.supportsQuickCreation === true ? { supportsQuickCreation: true } : {}),
                    ...(provider.supportedClients ? { supportedClients: provider.supportedClients } : {}),
                    ...(provider.clientRequirements ? { clientRequirements: provider.clientRequirements } : {})
                })
            if (required || requested.includes(key)) active.push(provider)
        }
        return { active, options }
    }
}
