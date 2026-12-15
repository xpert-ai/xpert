import { RealtimeModelCatalog } from './realtime-voice.capability'
jest.mock('@xpert-ai/plugin-sdk', () => ({
    ...jest.requireActual('@xpert-ai/plugin-sdk'),
    RequestContext: {
        currentTenantId: jest.fn(() => 'tenant'),
        getOrganizationId: jest.fn(() => 'organization'),
        isTenantScope: jest.fn(() => false),
        hasRole: jest.fn(() => false),
        getLanguageCode: jest.fn(() => 'en-US')
    }
}))

import { AiModelTypeEnum, LanguagesEnum, ModelFeature, TXpertTemplate } from '@xpert-ai/contracts'
import { AssistantCapabilityProviderRegistry, IAssistantCapabilityProvider } from '@xpert-ai/plugin-sdk'
import { QueryBus } from '@nestjs/cqrs'
import { Logger } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AssistantCapabilityService } from './assistant-capability.service'
import {
    capabilityTemplateId,
    parseCapabilityTemplateId,
    parseTemplateCapabilities
} from './template-capability-reference'
import { parseCapabilityTemplateDraft } from './template-draft'
import { ProjectTasksCapabilityProvider } from '../../xpert-project/plugins/project-tasks/project-tasks.capability'
import { ProjectCapabilityProvider } from '../../xpert-project/plugins/project/project.capability'
import { ProviderWithModelsDto } from '../../copilot/dto/provider-with-models'
import { instanceToPlain } from 'class-transformer'

const language = LanguagesEnum.English
const model = { copilotId: 'authorized', model: 'capable', modelType: AiModelTypeEnum.LLM }
const template = {
    id: 'sample',
    export_data: JSON.stringify({
        team: { agent: { key: 'primary' } },
        nodes: [{ key: 'primary', type: 'agent', entity: {} }],
        connections: []
    })
} as TXpertTemplate

describe('Assistant capabilities (OSS)', () => {
    const providers: IAssistantCapabilityProvider[] = []
    const registry = { list: () => providers }
    const query = { execute: jest.fn() }
    const service = new AssistantCapabilityService(
        registry as unknown as AssistantCapabilityProviderRegistry,
        query as unknown as QueryBus,
        new RealtimeModelCatalog(query as unknown as QueryBus)
    )
    const createProvider = (key: string, features: ModelFeature[] = []): IAssistantCapabilityProvider => ({
        key,
        label: key,
        description: key,
        templates: [{ templateId: template.id, required: false }],
        requiredModelFeatures: features,
        check: jest.fn(async () => ({ available: true })),
        apply: jest.fn(async ({ draft }) => {
            draft.team.description = key
        })
    })
    beforeEach(() => {
        providers.splice(0)
        jest.clearAllMocks()
        jest.mocked(RequestContext.currentTenantId).mockReturnValue('tenant')
        jest.mocked(RequestContext.isTenantScope).mockReturnValue(false)
        jest.mocked(RequestContext.hasRole).mockReturnValue(false)
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue('organization')
        jest.mocked(RequestContext.getLanguageCode).mockReturnValue(LanguagesEnum.English)
        query.execute.mockResolvedValue([
            {
                id: 'authorized',
                name: 'Organization connection',
                credentials: 'do-not-expose',
                providerWithModels: {
                    provider: 'sample-provider',
                    label: { en_US: 'Sample provider' },
                    models: [
                        { model: 'text', features: [ModelFeature.TOOL_CALL] },
                        {
                            model: model.model,
                            features: [ModelFeature.VISION, ModelFeature.MULTI_TOOL_CALL],
                            label: 'Capable',
                            model_properties: { context_size: '128000', privateValue: 'do-not-expose' },
                            modelConfig: { apiKey: 'do-not-expose' }
                        }
                    ]
                }
            }
        ])
    })
    it('extends creation from registry metadata and preserves the seed and existing capabilities', async () => {
        const builtIn = { ...createProvider('built-in'), templates: [], isEnabled: () => true }
        const quick = {
            ...createProvider('plugin.quick'),
            templates: [],
            availableForBlankAssistant: true,
            supportsQuickCreation: true
        }
        const advanced = { ...createProvider('advanced'), templates: [], availableForBlankAssistant: true }
        providers.push(builtIn, quick, advanced)
        const extended = service.quickCreationTemplate(template)
        expect(extended.capabilities).toEqual([
            { key: 'built-in', required: true },
            { key: 'plugin.quick', required: false }
        ])
        expect(extended.export_data).toBe(template.export_data)
        expect(template.capabilities).toBeUndefined()
        const result = await service.compose(extended, language, ['built-in'], jest.fn())
        const draft = parseCapabilityTemplateDraft(result.export_data)
        const original = parseCapabilityTemplateDraft(template.export_data)
        expect(draft.nodes).toEqual(original.nodes)
        expect(draft.connections).toEqual(original.connections)
        expect(draft.team.agent).toEqual(original.team.agent)
        expect(builtIn.apply).not.toHaveBeenCalled()
        expect(quick.apply).not.toHaveBeenCalled()
        expect(await service.creationOptions(extended, language, 'web')).toEqual([
            expect.objectContaining({ key: 'built-in', enabled: true, available: true }),
            expect.objectContaining({ key: 'plugin.quick', enabled: false, available: true })
        ])
    })
    it('uses provider icons in settings, creation and template choices without changing the draft', async () => {
        const icon = { type: 'emoji' as const, value: '📊' }
        const pluginIcon = { ...icon, internal: 'private' }
        providers.push(
            { ...createProvider('custom'), icon: pluginIcon, availableForBlankAssistant: true },
            { ...createProvider('invalid'), icon: { type: 'svg', value: '' }, availableForBlankAssistant: true },
            { ...createProvider('legacy'), availableForBlankAssistant: true }
        )
        const draft = parseCapabilityTemplateDraft(template.export_data)
        const config = service.configurationTemplate(draft)
        const settings = await service.configurationOptions(config, draft, language, [])
        const creation = await service.creationOptions(template, language, 'web')
        const setup = await service.setup(template, language)
        for (const options of [settings, creation, setup.optionalCapabilities]) {
            expect(options.find((option) => option.key === 'custom')?.icon).toEqual(icon)
            expect(options.find((option) => option.key === 'invalid')).not.toHaveProperty('icon')
            expect(options.find((option) => option.key === 'legacy')).not.toHaveProperty('icon')
        }
        expect(config.export_data).not.toContain(icon.value)
        expect(config.capabilities?.every((entry) => !('icon' in entry))).toBe(true)
    })
    it('localizes public guidance without persisting it or changing what can be enabled', async () => {
        const guide = {
            category: 'project' as const,
            examples: [{ prompt: { en_US: 'Plan', zh_Hans: '规划' }, result: '  A plan  ', debug: 'private' }],
            usageNotes: { en_US: 'Permission required' },
            relatedCapabilities: [{ key: 'target', hint: { en_US: 'Check', zh_Hans: '查看' } }],
            internal: true
        }
        const provider = {
            ...createProvider('custom'),
            guide,
            availableForBlankAssistant: true,
            check: jest.fn(async () => ({ available: false, reason: 'Offline' }))
        }
        providers.push(provider, { ...createProvider('legacy'), availableForBlankAssistant: true })
        jest.mocked(RequestContext.getLanguageCode).mockReturnValue(LanguagesEnum.SimplifiedChinese)
        const draft = parseCapabilityTemplateDraft(template.export_data)
        const config = service.configurationTemplate(draft)
        const settings = await service.configurationOptions(config, draft, language, [])
        const creation = await service.creationOptions(template, language, 'web')
        const setup = await service.setup(template, language)
        expect(settings.find((o) => o.key === 'custom')).toMatchObject({ available: false, reason: 'Offline' })
        for (const options of [settings, setup.optionalCapabilities, creation]) {
            const english = options === creation
            expect(options.find((o) => o.key === 'custom')?.guide).toEqual({
                category: 'project',
                examples: [{ prompt: english ? 'Plan' : '规划', result: 'A plan' }],
                usageNotes: 'Permission required',
                relatedCapabilities: [{ key: 'target', hint: english ? 'Check' : '查看' }]
            })
            expect(options.find((o) => o.key === 'legacy')).not.toHaveProperty('guide')
        }
        expect(config.export_data).not.toContain('Permission required')
        expect(config.capabilities?.every((entry) => !('guide' in entry))).toBe(true)
        expect(provider.apply).not.toHaveBeenCalled()
    })
    it('ignores incomplete guide content without dropping an available option', async () => {
        providers.push({
            ...createProvider('partial'),
            guide: { examples: [{ prompt: 'Ask', result: ' ' }], usageNotes: 'Note' }
        })
        const setup = await service.setup(template, language)
        expect(setup.optionalCapabilities[0].guide).toEqual({ usageNotes: 'Note' })
    })
    it('preflights client support and dependency availability without hiding registered choices', async () => {
        const native = {
            ...createProvider('native'),
            supportedClients: ['desktop'] as const,
            clientRequirements: ['desktop-shell'] as const
        }
        const missing = {
            ...createProvider('missing-dependency'),
            check: jest.fn(async () => ({ available: false, reason: 'Connection required' }))
        }
        providers.push(native, missing)
        expect(await service.creationOptions(template, language, 'web')).toEqual([
            expect.objectContaining({ key: 'missing-dependency', available: false, reason: 'Connection required' }),
            expect.objectContaining({
                key: 'native',
                available: false,
                supportedClients: ['desktop'],
                clientRequirements: ['desktop-shell']
            })
        ])
        expect(native.check).not.toHaveBeenCalled()
        expect(await service.creationOptions(template, language, 'desktop')).toEqual([
            expect.objectContaining({ key: 'missing-dependency', available: false }),
            expect.objectContaining({ key: 'native', available: true })
        ])
        await expect(service.assertCreationSelection(template, ['native'], 'web')).rejects.toThrow()
        await expect(service.assertCreationSelection(template, ['native'], 'desktop')).resolves.toBeUndefined()
        await expect(service.assertCreationSelection(template, ['not-registered'], 'desktop')).rejects.toThrow()
        await expect(
            service.assertCreationSelection(
                { ...template, capabilities: [{ key: 'removed-provider' }] },
                ['removed-provider'],
                'web'
            )
        ).rejects.toThrow()
    })
    it('marks choices unavailable when no compatible model exists and rechecks at installation', async () => {
        providers.push(createProvider('vision', [ModelFeature.VISION]))
        query.execute.mockResolvedValue([])
        expect(await service.creationOptions(template, language, 'web')).toEqual([
            expect.objectContaining({ key: 'vision', available: false })
        ])
        await expect(
            service.prepareInstallation(
                template,
                parseCapabilityTemplateDraft(template.export_data),
                language,
                ['vision'],
                model,
                []
            )
        ).rejects.toThrow()
    })
    it('retains built-in native capabilities on other clients without applying them again', async () => {
        const native = { ...createProvider('native'), supportedClients: ['desktop'] as const, isEnabled: () => true }
        providers.push(native)
        const extended = service.quickCreationTemplate(template)
        await expect(service.assertCreationSelection(extended, ['native'], 'web')).resolves.toBeUndefined()
        await service.compose(extended, language, ['native'], jest.fn())
        expect(native.apply).not.toHaveBeenCalled()
    })
    it('resolves capability-compatible models before workspace resources exist while installation still checks them', async () => {
        const provider = {
            ...createProvider('required-tool', [ModelFeature.VISION, ModelFeature.TOOL_CALL]),
            templates: [{ templateId: template.id, required: true }],
            toolsets: [{ bindingKey: 'tools', category: 'mcp' as const, requiredTools: ['run'] }]
        }
        providers.push(provider)
        const choice = await service.modelSetup(template, language)
        expect(choice.models.map((option) => option.id)).toEqual(['authorized/capable'])
        expect(provider.check).not.toHaveBeenCalled()
        expect(await service.setup(template, language)).toMatchObject({ canInstall: false, models: [] })
        await expect(
            service.prepareInstallation(
                template,
                parseCapabilityTemplateDraft(template.export_data),
                language,
                [],
                model,
                []
            )
        ).rejects.toThrow()
        provider.toolsets = []
        jest.mocked(provider.check).mockResolvedValue({ available: false, reason: 'provider_unavailable' })
        expect((await service.modelSetup(template, language)).models.map((option) => option.id)).toEqual([
            'authorized/capable'
        ])
        expect(await service.setup(template, language)).toMatchObject({
            canInstall: false,
            reason: 'provider_unavailable'
        })
    })

    it('offers models without distribution providers and leaves ordinary template composition unchanged', async () => {
        expect(await service.setup(template, language)).toMatchObject({
            canInstall: true,
            optionalCapabilities: [],
            requiredModelFeatures: []
        })
        expect(await service.compose(template, language, [], jest.fn())).toBe(template)
        expect(query.execute).toHaveBeenCalled()
        await expect(service.setup(template, language, ['missing'])).rejects.toThrow()
    })
    it('lets a tenant administrator prepare a tenant Assistant with authorized models', async () => {
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(undefined)
        jest.mocked(RequestContext.isTenantScope).mockReturnValue(true)
        jest.mocked(RequestContext.hasRole).mockReturnValue(true)
        expect(await service.setup(template, language)).toMatchObject({ canInstall: true, requiresModel: true })
        const draft = parseCapabilityTemplateDraft(template.export_data)
        await service.prepareInstallation(template, draft, language, [], model, [])
        expect(draft.team.copilotModel).toEqual(model)
        query.execute.mockResolvedValue([])
        await expect(service.prepareInstallation(template, draft, language, [], model, [])).rejects.toThrow()
    })
    it.each([
        { tenantScope: true, administrator: false, tenantId: 'tenant' },
        { tenantScope: false, administrator: true, tenantId: 'tenant' },
        { tenantScope: true, administrator: true, tenantId: undefined }
    ])('rejects an unqualified tenant authoring scope %j', async ({ tenantScope, administrator, tenantId }) => {
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(undefined)
        jest.mocked(RequestContext.currentTenantId).mockReturnValue(tenantId)
        jest.mocked(RequestContext.isTenantScope).mockReturnValue(tenantScope)
        jest.mocked(RequestContext.hasRole).mockReturnValue(administrator)
        await expect(service.setup(template, language)).rejects.toThrow()
        expect(query.execute).not.toHaveBeenCalled()
    })
    it('creates a blank Assistant with all capabilities off and lists only explicitly compatible providers', async () => {
        providers.push(createProvider('template-only'), {
            ...createProvider('optional-tool'),
            availableForBlankAssistant: true,
            supportsQuickCreation: true
        })
        const blank = service.blankTemplate()
        const draft = parseCapabilityTemplateDraft(blank.export_data)
        expect(draft.nodes).toHaveLength(1)
        expect(draft.connections).toEqual([])
        expect(draft.team.features?.sandbox?.enabled).not.toBe(true)
        const check = await service.setup(blank, language)
        expect(check.optionalCapabilities.map(({ key }) => key)).toEqual(['optional-tool'])
        expect(check.optionalCapabilities[0].supportsQuickCreation).toBe(true)
        expect(check.requiresModel).toBe(true)
        expect(check.models).toHaveLength(2)
        expect(providers[1].check).not.toHaveBeenCalled()
        await expect(service.setup(blank, language, ['template-only'])).rejects.toThrow()
        await expect(service.prepareInstallation(blank, draft, language, [], undefined, [])).rejects.toThrow()
        await service.prepareInstallation(blank, draft, language, [], model, [])
        expect(draft.team.copilotModel).toEqual(model)
        query.execute.mockResolvedValue([])
        await expect(service.prepareInstallation(blank, draft, language, [], model, [])).rejects.toThrow()
    })
    it.each([
        [new ProjectTasksCapabilityProvider(), 'Project tasks'],
        [new ProjectCapabilityProvider(), 'Project management']
    ] as const)(
        'offers %s in both creation clients, defaults off and requires an authorized tool-calling model',
        async (provider, label) => {
            providers.push(provider)
            query.execute.mockResolvedValue([
                {
                    id: 'authorized',
                    providerWithModels: {
                        provider: 'model-provider',
                        models: [
                            { model: 'text-only', features: [] },
                            { model: model.model, features: [ModelFeature.TOOL_CALL] }
                        ]
                    }
                }
            ])
            const blank = service.blankTemplate()
            const setup = await service.setup(blank, language)
            expect(setup.optionalCapabilities).toEqual([
                expect.objectContaining({
                    key: provider.key,
                    label,
                    icon: { type: 'svg', value: expect.stringContaining('data-icon-provider="hugeicons"') },
                    supportsQuickCreation: true
                })
            ])
            expect(
                provider.isEnabled(
                    parseCapabilityTemplateDraft((await service.compose(blank, language, [], jest.fn())).export_data)
                )
            ).toBe(false)
            const enabled = await service.setup(blank, language, [provider.key])
            expect(enabled.requiredModelFeatures).toEqual([ModelFeature.TOOL_CALL])
            expect(enabled.models.map((entry) => entry.copilotModel.model)).toEqual([model.model])
            const composed = await service.compose(blank, language, [provider.key], jest.fn())
            const draft = parseCapabilityTemplateDraft(composed.export_data)
            expect(provider.isEnabled(draft)).toBe(true)
            expect(draft.team.options?.assistantCapabilities?.selected).toEqual([provider.key])
            await service.prepareInstallation(composed, draft, language, [provider.key], model, [])
            query.execute.mockResolvedValue([])
            await expect(
                service.prepareInstallation(composed, draft, language, [provider.key], model, [])
            ).rejects.toThrow()
        }
    )
    it('lists 项目管理 and 项目任务 as separate localized options', async () => {
        providers.push(new ProjectCapabilityProvider(), new ProjectTasksCapabilityProvider())
        jest.mocked(RequestContext.getLanguageCode).mockReturnValue(LanguagesEnum.SimplifiedChinese)
        const setup = await service.setup(service.blankTemplate(), LanguagesEnum.SimplifiedChinese)
        expect(setup.optionalCapabilities).toEqual([
            expect.objectContaining({ key: 'project-management', label: '项目管理' }),
            expect.objectContaining({ key: 'project-tasks', label: '项目任务' })
        ])
    })
    it('offers arbitrary registered capabilities, defaults off, and checks only enabled ones', async () => {
        const provider = createProvider('document-analysis', [ModelFeature.VISION])
        providers.push(provider)
        expect(await service.setup(template, language)).toMatchObject({
            canInstall: true,
            optionalCapabilities: [{ key: provider.key }]
        })
        expect(provider.check).not.toHaveBeenCalled()
        expect(query.execute).toHaveBeenCalled()
        await service.setup(template, language, [provider.key])
        expect(provider.check).toHaveBeenCalledTimes(1)
    })
    it('combines model requirements and exposes only authorized safe bindings', async () => {
        providers.push(
            createProvider('documents', [ModelFeature.VISION]),
            createProvider('automation', [ModelFeature.TOOL_CALL])
        )
        const result = await service.setup(template, language, ['documents', 'automation'])
        expect(new Set(result.requiredModelFeatures)).toEqual(new Set([ModelFeature.VISION, ModelFeature.TOOL_CALL]))
        expect(result.models).toEqual([
            {
                id: 'authorized/capable',
                label: 'Capable',
                copilotModel: model,
                provider: { id: 'sample-provider', label: 'Sample provider' },
                connectionName: 'Organization connection',
                features: [ModelFeature.VISION, ModelFeature.MULTI_TOOL_CALL],
                contextWindow: 128000
            }
        ])
        expect(JSON.stringify(result)).not.toContain('do-not-expose')
    })
    it('keeps text models without computer requirements and omits unavailable display metadata', async () => {
        const result = await service.setup({ ...template, requiresModelSelection: true }, language)
        expect(result.models.map((item) => item.copilotModel.model)).toEqual(['text', 'capable'])
        expect(result.models[0].features).toEqual([ModelFeature.TOOL_CALL])
        expect(result.models[0].contextWindow).toBeUndefined()
        expect(result.models[0].provider?.iconUrl).toBeUndefined()
    })
    it.each(['icon_small', 'icon_large'] as const)(
        'reuses localized Xpert %s URLs for provider logos',
        async (iconType) => {
            jest.mocked(RequestContext.getLanguageCode).mockReturnValue(LanguagesEnum.SimplifiedChinese)
            const provider = new ProviderWithModelsDto(
                {
                    provider: 'sample-provider',
                    label: { en_US: 'Provider' },
                    [iconType]: { en_US: 'logo.svg', zh_Hans: 'logo-zh.svg' },
                    models: []
                },
                'https://api.example.com'
            )
            query.execute.mockResolvedValue([
                {
                    id: 'connection',
                    providerWithModels: {
                        ...provider,
                        models: [{ model: 'sample' }]
                    }
                }
            ])
            const { models } = await service.setup({ ...template, requiresModelSelection: true }, language)
            const iconUrl = `https://api.example.com/api/ai-model/provider/sample-provider/${iconType}/zh_Hans?organizationId=organization`
            expect(models[0].provider?.iconUrl).toBe(iconUrl)
            expect(instanceToPlain(provider)[iconType].zh_Hans).toBe(iconUrl)
        }
    )
    it('localizes provider labels and keeps same-name models in distinct connections selectable', async () => {
        jest.mocked(RequestContext.getLanguageCode).mockReturnValue(LanguagesEnum.SimplifiedChinese)
        query.execute.mockResolvedValue([
            ...['first-connection', 'second-connection'].map((id) => ({
                id,
                name: id,
                providerWithModels: {
                    provider: 'shared-provider',
                    label: { en_US: 'Shared provider', zh_Hans: '共同供应商' },
                    models: [{ model: 'family/model name', label: { en_US: 'Model', zh_Hans: '模型' } }]
                }
            })),
            {
                id: 'other-connection',
                providerWithModels: { provider: 'other-provider', models: [{ model: 'family/model name' }] }
            }
        ])
        const { models } = await service.setup({ ...template, requiresModelSelection: true }, language)
        expect(models.map((item) => item.id)).toEqual([
            'first-connection/family%2Fmodel%20name',
            'second-connection/family%2Fmodel%20name',
            'other-connection/family%2Fmodel%20name'
        ])
        expect(models[0]).toMatchObject({
            label: '模型',
            provider: { id: 'shared-provider', label: '共同供应商' },
            connectionName: 'first-connection',
            features: [],
            copilotModel: { copilotId: 'first-connection', model: 'family/model name', modelType: AiModelTypeEnum.LLM }
        })
        expect(models[1].provider).toEqual(models[0].provider)
        expect(models[2]).toMatchObject({
            label: 'family/model name',
            provider: { id: 'other-provider', label: 'other-provider' }
        })
    })
    it.each([
        [128000, 128000],
        [' 32768 ', 32768],
        [4096.9, 4096],
        [undefined, undefined],
        ['', undefined],
        [' ', undefined],
        ['128K', undefined],
        [0, undefined],
        [-1, undefined],
        [NaN, undefined],
        [Infinity, undefined],
        [true, undefined]
    ])('normalizes context capacity %p without exposing model configuration', async (value, expected) => {
        query.execute.mockResolvedValue([
            {
                id: 'connection',
                name: 'Connection',
                providerWithModels: {
                    models: [
                        {
                            model: 'plain',
                            model_properties: { context_size: value, private: 'hidden' },
                            modelConfig: { apiKey: 'hidden' }
                        }
                    ]
                }
            }
        ])
        const { models } = await service.setup({ ...template, requiresModelSelection: true }, language)
        expect(models[0].contextWindow).toBe(expected)
        expect(models[0].provider).toEqual({ id: 'connection', label: 'Connection' })
        expect(JSON.stringify(models)).not.toContain('hidden')
    })
    it('fails closed for required/selected uninstalled providers, but omits unavailable optional offerings', async () => {
        expect(
            (await service.setup({ ...template, capabilities: [{ key: 'missing' }] }, language)).optionalCapabilities
        ).toEqual([])
        await expect(
            service.setup({ ...template, capabilities: [{ key: 'missing', required: true }] }, language)
        ).rejects.toThrow()
        await expect(
            service.setup({ ...template, capabilities: [{ key: 'missing' }] }, language, ['missing'])
        ).rejects.toThrow()
    })
    it('supports template-declared requirements and cannot turn them off', async () => {
        const provider = createProvider('documents', [ModelFeature.VISION])
        providers.push(provider)
        const required = { ...template, capabilities: [{ key: 'documents', required: true }] }
        expect(await service.setup(required, language)).toMatchObject({
            optionalCapabilities: [],
            requiredModelFeatures: [ModelFeature.VISION]
        })
        expect(provider.check).toHaveBeenCalled()
    })
    it('checks organization, availability and revoked model access before draft mutation', async () => {
        const provider = createProvider('documents', [ModelFeature.VISION])
        providers.push(provider)
        const draft = parseCapabilityTemplateDraft(template.export_data),
            before = structuredClone(draft)
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(null)
        await expect(service.setup(template, language, ['documents'])).rejects.toThrow()
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue('organization')
        jest.mocked(provider.check).mockResolvedValueOnce({ available: false, reason: 'Unavailable' })
        expect(await service.setup(template, language, ['documents'])).toMatchObject({
            canInstall: false,
            reason: 'Unavailable'
        })
        await expect(
            service.prepareInstallation(template, draft, language, ['documents'], { ...model, copilotId: 'forged' }, [])
        ).rejects.toThrow()
        query.execute.mockResolvedValue([])
        await expect(service.prepareInstallation(template, draft, language, ['documents'], model, [])).rejects.toThrow()
        expect(draft).toEqual(before)
    })
    it('logs bounded model diagnostics without provider configuration or failed selections', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        try {
            providers.push(createProvider('documents', [ModelFeature.VISION]))
            const draft = parseCapabilityTemplateDraft(template.export_data)
            await expect(
                service.prepareInstallation(
                    template,
                    draft,
                    language,
                    ['documents'],
                    {
                        ...model,
                        copilotId: 'private-selection'
                    },
                    []
                )
            ).rejects.toThrow()
            expect(warn).toHaveBeenLastCalledWith({
                phase: 'template_model_selection',
                eligibleModels: 1,
                explicitSelection: true
            })
            query.execute.mockResolvedValue([])
            await expect(
                service.prepareInstallation(template, draft, language, ['documents'], model, [])
            ).rejects.toThrow()
            expect(warn).toHaveBeenLastCalledWith({
                phase: 'template_model_preflight',
                eligibleModels: 0,
                requiredFeatures: [ModelFeature.VISION]
            })
            expect(JSON.stringify(warn.mock.calls)).not.toMatch(/do-not-expose|private-selection|apiKey|credentials/)
        } finally {
            warn.mockRestore()
        }
    })
    it('accepts an omitted LLM type from persisted installation input but rejects a different model type', async () => {
        providers.push(createProvider('documents', [ModelFeature.TOOL_CALL]))
        const draft = parseCapabilityTemplateDraft(template.export_data)
        await service.prepareInstallation(
            template,
            draft,
            language,
            ['documents'],
            { copilotId: model.copilotId, model: model.model },
            []
        )
        expect(draft.team.copilotModel.modelType).toBe(AiModelTypeEnum.LLM)
        await expect(
            service.prepareInstallation(
                template,
                draft,
                language,
                ['documents'],
                { ...model, modelType: AiModelTypeEnum.REALTIME },
                []
            )
        ).rejects.toThrow()
    })

    it('composes selected providers into a stable variant and preserves selection when reloading', async () => {
        const provider = createProvider('documents', [ModelFeature.VISION])
        providers.push(provider)
        const result = await service.compose(template, language, ['documents'], jest.fn())
        expect(parseCapabilityTemplateId(result.id)).toEqual({ templateId: 'sample', capabilities: ['documents'] })
        expect(result.enabledCapabilities).toEqual(['documents'])
        expect(parseCapabilityTemplateDraft(result.export_data).team.description).toBe('documents')
        expect(parseCapabilityTemplateDraft(template.export_data).team.description).toBeUndefined()
        const draft = parseCapabilityTemplateDraft(result.export_data)
        await service.prepareInstallation(result, draft, language, [], model, [])
        expect(draft.team.copilotModel).toEqual(model)
        expect(draft.nodes[0].entity).toMatchObject({ copilotModel: null })
    })
    it('checks the actual target workspace draft during installation', async () => {
        const provider = createProvider('workspace-tool')
        providers.push(provider)
        const draft = parseCapabilityTemplateDraft(template.export_data)
        draft.team.workspaceId = 'selected-workspace'
        await service.prepareInstallation(template, draft, language, ['workspace-tool'], model, [])
        expect(provider.check).toHaveBeenCalledWith(
            expect.objectContaining({
                draft: expect.objectContaining({ team: expect.objectContaining({ workspaceId: 'selected-workspace' }) })
            })
        )
    })

    it('normalizes selections and rejects malformed/nested variant identities', () => {
        expect(capabilityTemplateId('sample', ['b', 'a', 'a'])).toBe(capabilityTemplateId('sample', ['a', 'b']))
        const id = capabilityTemplateId('sample', ['a'])
        expect(capabilityTemplateId(id, ['b'])).toBe(capabilityTemplateId('sample', ['a', 'b']))
        expect(() => parseTemplateCapabilities(['not a key'])).toThrow()
        expect(() => parseTemplateCapabilities([42])).toThrow()
        expect(() => parseCapabilityTemplateId('capabilities~invalid')).toThrow()
        expect(() =>
            parseCapabilityTemplateId(
                'capabilities~' +
                    Buffer.from(JSON.stringify({ templateId: id, capabilities: ['b'] })).toString('base64url')
            )
        ).toThrow()
    })
})

describe('realtime voice capability configuration', () => {
    const queries = { execute: jest.fn() }
    const catalog = new RealtimeModelCatalog(queries as unknown as QueryBus)
    const service = new AssistantCapabilityService(
        { list: () => [] } as unknown as AssistantCapabilityProviderRegistry,
        queries as unknown as QueryBus,
        catalog
    )
    const draft = () =>
        parseCapabilityTemplateDraft(
            JSON.stringify({
                team: {
                    agent: { key: 'primary' },
                    features: { realtimeVoice: { enabled: true } }
                },
                nodes: [{ key: 'primary', type: 'agent', entity: {} }],
                connections: []
            })
        )
    beforeEach(() =>
        queries.execute.mockResolvedValue([
            {
                id: 'authorized',
                credentials: 'secret',
                providerWithModels: {
                    provider: 'test',
                    label: 'Test',
                    models: [
                        {
                            model: 'voice',
                            model_type: AiModelTypeEnum.REALTIME,
                            realtime: {
                                voices: [{ id: 'speaker', label: 'Speaker' }],
                                defaultVoice: 'speaker',
                                notification: 'next-turn'
                            }
                        }
                    ]
                }
            }
        ])
    )
    it('resolves model and voice from the authorized catalog without exposing credentials', async () => {
        const value = draft()
        await service.configureRealtimeVoice(value, { modelId: 'authorized/voice', voice: 'speaker' })
        expect(value.team.features.realtimeVoice).toEqual({
            enabled: true,
            voice: 'speaker',
            copilotModel: {
                copilotId: 'authorized',
                model: 'voice',
                modelType: AiModelTypeEnum.REALTIME
            }
        })
        expect(JSON.stringify(await catalog.list())).not.toContain('secret')
    })
    it('rejects a forged voice, absent selection, or revoked model access', async () => {
        await expect(
            service.configureRealtimeVoice(draft(), { modelId: 'authorized/voice', voice: 'forged' })
        ).rejects.toThrow()
        await expect(service.configureRealtimeVoice(draft())).rejects.toThrow()
        queries.execute.mockResolvedValueOnce([])
        await expect(
            service.configureRealtimeVoice(draft(), { modelId: 'authorized/voice', voice: 'speaker' })
        ).rejects.toThrow()
    })
    it('rejects stale settings after the capability has been disabled', async () => {
        const value = draft()
        value.team.features.realtimeVoice.enabled = false
        await expect(
            service.configureRealtimeVoice(value, { modelId: 'authorized/voice', voice: 'speaker' })
        ).rejects.toThrow()
        await expect(service.configureRealtimeVoice(value)).resolves.toBeUndefined()
    })
})
