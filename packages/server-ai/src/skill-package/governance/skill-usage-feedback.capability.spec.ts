import { Test, type TestingModule } from '@nestjs/testing'
import { DiscoveryModule } from '@nestjs/core'
import { QueryBus } from '@nestjs/cqrs'
import i18next from 'i18next'
import en from '../../i18n/en.json'
import zh from '../../i18n/zh-Hans.json'
import {
    AiModelTypeEnum,
    LanguagesEnum,
    ModelFeature,
    XpertTypeEnum,
    SKILLS_MIDDLEWARE_NAME,
    SKILL_FEEDBACK_MIDDLEWARE_NAME
} from '@xpert-ai/contracts'
import { dailyTemplate } from '../../../../plugins/skill-engineering/src/daily-template'
import { leadTemplate } from '../../../../plugins/skill-engineering/src/template'
import type { TXpertTemplate } from '@xpert-ai/contracts'
import {
    AgentMiddlewareRegistry,
    AssistantCapabilityProviderRegistry,
    SandboxProviderRegistry,
    RequestContext,
    StrategyBus,
    applyAssistantMiddleware,
    hasAssistantMiddleware
} from '@xpert-ai/plugin-sdk'
import { SandboxService } from '../../sandbox/sandbox.service'
import { AssistantCapabilityService } from '../../xpert-template/capabilities/assistant-capability.service'
import { RealtimeModelCatalog } from '../../xpert-template/capabilities/realtime-voice.capability'
import { SandboxToolsCapabilityProvider } from '../../xpert-template/capabilities/builtin-capabilities'
import { parseCapabilityTemplateDraft } from '../../xpert-template/capabilities/template-draft'
import {
    primaryAgent,
    recordCapabilityState,
    removeCapabilityState,
    updateAssistantPrompt
} from '../../xpert-template/capabilities/capability-state'
import {
    SKILL_USAGE_FEEDBACK_CAPABILITY,
    SKILL_USAGE_FEEDBACK_INSTRUCTIONS,
    SkillUsageFeedbackCapabilityProvider
} from './skill-usage-feedback.capability'

const modules: TestingModule[] = []
async function harness() {
    const middleware = { findByName: jest.fn((name: string) => ({ name })) }
    const sandboxes = {
        list: jest.fn(() => [{ type: 'configured-sandbox', meta: {}, isAvailable: async () => true }])
    }
    const queries = {
        execute: jest.fn().mockResolvedValue([
            {
                id: 'authorized',
                providerWithModels: {
                    provider: 'configured-provider',
                    models: [
                        { model: 'text-only', features: [] },
                        { model: 'tool-capable', features: [ModelFeature.TOOL_CALL] }
                    ]
                }
            }
        ])
    }
    const module = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
            SkillUsageFeedbackCapabilityProvider,
            SandboxToolsCapabilityProvider,
            SandboxService,
            AssistantCapabilityService,
            { provide: AgentMiddlewareRegistry, useValue: middleware },
            { provide: SandboxProviderRegistry, useValue: sandboxes },
            { provide: QueryBus, useValue: queries },
            { provide: RealtimeModelCatalog, useValue: {} },
            AssistantCapabilityProviderRegistry,
            StrategyBus
        ]
    }).compile()
    modules.push(module)
    await module.init()
    const capability = module.get(SkillUsageFeedbackCapabilityProvider)
    const service = module.get(AssistantCapabilityService)
    const template = service.blankTemplate()
    const context = {
        template,
        draft: parseCapabilityTemplateDraft(template.export_data),
        language: LanguagesEnum.English,
        loadTemplate: jest.fn(async () => template)
    }
    return { module, capability, service, middleware, sandboxes, context }
}

describe('Skill usage and feedback Assistant capability', () => {
    beforeAll(async () => {
        await i18next.init({ lng: 'en', resources: { en: { 'server-ai': en }, 'zh-Hans': { 'server-ai': zh } } })
    })
    beforeEach(async () => {
        await i18next.changeLanguage('en')
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('organization')
        jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(LanguagesEnum.English)
        jest.spyOn(RequestContext, 'isTenantScope').mockReturnValue(false)
    })
    afterEach(async () => {
        for (const module of modules.splice(0)) await module.close()
        jest.restoreAllMocks()
    })
    it('composes the daily template with a server sandbox even when local shell is the global default', async () => {
        const { service, context, sandboxes, module } = await harness()
        sandboxes.list.mockReturnValue([
            { type: 'local-shell-sandbox', meta: {}, isAvailable: async () => true },
            { type: 'configured-sandbox', meta: {}, isAvailable: async () => true }
        ])
        await expect(module.get(SandboxService).getDefaultProviderType()).resolves.toBe('local-shell-sandbox')
        const template: TXpertTemplate = {
            id: `@xpert-ai/plugin-skill-engineering:${dailyTemplate.key}`,
            key: dailyTemplate.key,
            name: dailyTemplate.key,
            title: 'Skill-assisted work',
            description: 'Use Project skills and share feedback.',
            category: 'Plugin',
            copyright: '',
            avatar: {},
            type: XpertTypeEnum.Agent,
            export_data: dailyTemplate.dslContent,
            capabilities: dailyTemplate.capabilities,
            manifest: dailyTemplate.manifest
        }
        const setup = await service.setup(template, context.language)
        expect(setup.canInstall).toBe(true)
        expect(setup.models.map(({ copilotModel }) => copilotModel.model)).toEqual(['tool-capable'])
        const composed = await service.compose(template, context.language, [], context.loadTemplate)
        const draft = parseCapabilityTemplateDraft(composed.export_data)
        expect(draft.team.features?.sandbox).toEqual({ enabled: true, provider: 'configured-sandbox' })
        expect(draft.connections).toHaveLength(4)
        for (const name of [SKILLS_MIDDLEWARE_NAME, 'SandboxShell', 'SandboxFile', SKILL_FEEDBACK_MIDDLEWARE_NAME])
            expect(hasAssistantMiddleware(draft, name)).toBe(true)
        expect(hasAssistantMiddleware(draft, 'SkillEngineering')).toBe(false)
        expect(draft.team.options?.workspaceScope).toBeUndefined()
        expect(primaryAgent(draft).entity.prompt).toContain(SKILL_USAGE_FEEDBACK_INSTRUCTIONS)
    })
    it('keeps the maintenance template independent of daily sandbox tools', async () => {
        const { service, context, sandboxes } = await harness()
        sandboxes.list.mockReturnValue([])
        const template: TXpertTemplate = {
            id: `@xpert-ai/plugin-skill-engineering:${leadTemplate.key}`,
            key: leadTemplate.key,
            name: leadTemplate.key,
            title: 'Skill engineering lead',
            description: 'Coordinate authorized skill improvements.',
            category: 'Plugin',
            copyright: '',
            avatar: {},
            type: XpertTypeEnum.Agent,
            export_data: leadTemplate.dslContent,
            manifest: leadTemplate.manifest
        }
        const setup = await service.setup(template, context.language)
        expect(setup.canInstall).toBe(true)
        expect(setup.requiredModelFeatures).toEqual([ModelFeature.TOOL_CALL])
        const composed = await service.compose(template, context.language, [], context.loadTemplate)
        const draft = parseCapabilityTemplateDraft(composed.export_data)
        expect(hasAssistantMiddleware(draft, 'SkillEngineering')).toBe(true)
        expect(hasAssistantMiddleware(draft, SKILL_FEEDBACK_MIDDLEWARE_NAME)).toBe(false)
        expect(draft.team.features?.sandbox).toBeUndefined()
    })
    it('discovers the provider through the existing registry and offers a default-off switch with tool-capable models', async () => {
        const { service, context, capability } = await harness()
        const disabled = await service.setup(context.template, context.language)
        expect(disabled.optionalCapabilities).toContainEqual(
            expect.objectContaining({ key: capability.key, supportsQuickCreation: true })
        )
        expect(disabled.requiredModelFeatures).toEqual([])
        expect(capability.isEnabled(context.draft)).toBe(false)
        const enabled = await service.setup(context.template, context.language, [capability.key])
        expect(enabled.canInstall).toBe(true)
        expect(enabled.requiredModelFeatures).toEqual([ModelFeature.TOOL_CALL])
        expect(enabled.models.map((model) => model.copilotModel.model)).toEqual(['tool-capable'])
    })
    it('offers one optional quick-creation capability and composes a complete removable contribution', async () => {
        const { capability, service, context } = await harness()
        expect(capability.supportsQuickCreation).toBe(true)
        expect(context.template.capabilities).toContainEqual({ key: SKILL_USAGE_FEEDBACK_CAPABILITY, required: false })
        const composed = await service.compose(
            context.template,
            context.language,
            [capability.key],
            context.loadTemplate
        )
        const draft = parseCapabilityTemplateDraft(composed.export_data)
        expect(draft.nodes).toHaveLength(5)
        expect(draft.connections).toHaveLength(4)
        expect(draft.team.options?.assistantCapabilities.selected).toEqual([capability.key])
        expect(draft.team.features?.sandbox).toEqual({ enabled: true, provider: 'configured-sandbox' })
        for (const provider of [SKILLS_MIDDLEWARE_NAME, 'SandboxShell', 'SandboxFile', SKILL_FEEDBACK_MIDDLEWARE_NAME])
            expect(hasAssistantMiddleware(draft, provider)).toBe(true)
        expect(hasAssistantMiddleware(draft, 'SkillEngineering')).toBe(false)
        expect(capability.isEnabled(draft)).toBe(true)
        const beforeRetry = structuredClone(draft)
        await capability.apply({ ...context, draft })
        expect(draft).toEqual(beforeRetry)
        const restored = removeCapabilityState(draft)
        expect(restored.nodes.map(({ key }) => key)).toEqual(context.draft.nodes.map(({ key }) => key))
        expect(primaryAgent(restored).entity.prompt).toBe('')
        expect(primaryAgent(restored).entity.options?.middlewares).toBeUndefined()
        expect(restored.connections).toEqual([])
        expect(restored.team.features?.sandbox).toBeUndefined()
        expect(context.loadTemplate).not.toHaveBeenCalled()
    })

    it('preserves the business graph, model, prompt, configured providers and pre-existing middleware on disable', async () => {
        const { capability, context } = await harness()
        const { draft } = context
        draft.team.id = 'existing-business-assistant'
        draft.team.copilotModel = { copilotId: 'business-model', model: 'configured', modelType: AiModelTypeEnum.LLM }
        draft.team.features = { ...draft.team.features, sandbox: { enabled: true, provider: 'configured-sandbox' } }
        primaryAgent(draft).entity.prompt = 'Keep the business role and instructions.'
        for (const provider of ['BusinessTools', SKILLS_MIDDLEWARE_NAME, 'SandboxShell'])
            applyAssistantMiddleware(draft, {
                provider,
                key: provider,
                title: provider,
                instructions: '',
                preserveToolConcurrency: true
            })
        const before = structuredClone(draft)
        await capability.apply(context)
        recordCapabilityState(before, draft, [capability.key])
        expect(draft.nodes).toHaveLength(before.nodes.length + 2)
        expect(draft.team.copilotModel).toEqual(before.team.copilotModel)
        expect(draft.team.id).toBe(before.team.id)
        expect(primaryAgent(draft).entity.prompt).toMatch(/^Keep the business role and instructions\.\n\n/)
        expect(primaryAgent(draft).entity.prompt).toContain(SKILL_USAGE_FEEDBACK_INSTRUCTIONS)
        updateAssistantPrompt(draft, 'Updated business role')
        const restored = removeCapabilityState(draft)
        expect(restored.nodes.map(({ key }) => key)).toEqual(before.nodes.map(({ key }) => key))
        expect(restored.connections).toEqual(before.connections)
        expect(restored.team.features).toEqual(before.team.features)
        expect(primaryAgent(restored).entity.prompt).toBe('Updated business role')
        expect(primaryAgent(restored).entity.options).toEqual(primaryAgent(before).entity.options)
        expect(restored.team.copilotModel).toEqual(before.team.copilotModel)
    })

    it('does not reuse disconnected same-key nodes and refuses to silently erase later Studio edits', async () => {
        const { capability, context } = await harness()
        applyAssistantMiddleware(context.draft, {
            provider: 'SandboxShell',
            key: 'Capability_SandboxShell',
            title: 'custom',
            instructions: ''
        })
        context.draft.connections = []
        const before = structuredClone(context.draft)
        await capability.apply(context)
        expect(context.draft.nodes.map(({ key }) => key)).toContain('Capability_SandboxShell_2')
        recordCapabilityState(before, context.draft, [capability.key])
        const feedback = context.draft.nodes.find(({ key }) => key === 'Capability_SkillFeedback')
        if (feedback?.type !== 'workflow') throw new Error('Expected feedback node')
        feedback.entity.title = 'User modified this node'
        expect(() => removeCapabilityState(context.draft)).toThrow()
    })

    it('keeps sandbox tools when feedback is removed but the sandbox capability remains selected', async () => {
        const { service, capability, context } = await harness()
        const composed = await service.compose(
            context.template,
            context.language,
            ['sandbox-tools', capability.key],
            context.loadTemplate
        )
        const base = removeCapabilityState(parseCapabilityTemplateDraft(composed.export_data))
        const next = await service.compose(
            service.configurationTemplate(base),
            context.language,
            ['sandbox-tools'],
            context.loadTemplate
        )
        const draft = parseCapabilityTemplateDraft(next.export_data)
        expect(draft.nodes).toHaveLength(3)
        expect(hasAssistantMiddleware(draft, 'SandboxShell')).toBe(true)
        expect(hasAssistantMiddleware(draft, 'SandboxFile')).toBe(true)
        expect(hasAssistantMiddleware(draft, SKILL_FEEDBACK_MIDDLEWARE_NAME)).toBe(false)
        expect(primaryAgent(draft).entity.prompt).not.toContain(SKILL_USAGE_FEEDBACK_INSTRUCTIONS)
        expect(draft.team.features?.sandbox?.enabled).toBe(true)
    })

    it('supports an app template declaration without replacing its business definition', async () => {
        const { service, capability, context } = await harness()
        context.draft.team.id = 'app-assistant'
        context.draft.team.options = {
            workspaceScope: {
                mode: 'project-required',
                onMissing: 'confirm',
                projectType: {
                    applicationKey: 'business-app:checklist',
                    projectTypeKey: 'checklist'
                }
            }
        }
        const businessScope = structuredClone(context.draft.team.options.workspaceScope)
        primaryAgent(context.draft).entity.prompt = 'App business prompt'
        const template = {
            ...context.template,
            id: 'plugin:business-app:assistant',
            capabilities: [{ key: capability.key, required: true }],
            export_data: JSON.stringify(context.draft)
        }
        const composed = await service.compose(template, context.language, [], context.loadTemplate)
        const draft = parseCapabilityTemplateDraft(composed.export_data)
        expect(draft.team.id).toBe('app-assistant')
        expect(draft.team.options.workspaceScope).toEqual(businessScope)
        expect(primaryAgent(draft).entity.prompt).toMatch(/^App business prompt\n\n/)
        expect(capability.isEnabled(draft)).toBe(true)
    })

    it.each(['en', 'zh-Hans'])(
        'surfaces missing feedback middleware in %s through configuration options without modifying the business graph',
        async (language) => {
            await i18next.changeLanguage(language)
            const { service, capability, context, middleware } = await harness()
            middleware.findByName.mockImplementation((name) =>
                name === SKILL_FEEDBACK_MIDDLEWARE_NAME ? undefined : { name }
            )
            const before = structuredClone(context.draft)
            const options = await service.configurationOptions(context.template, context.draft, context.language, [
                { type: 'configured-sandbox' }
            ])
            expect(options.find((option) => option.key === capability.key)).toMatchObject({
                available: false,
                reason: expect.stringContaining(SKILL_FEEDBACK_MIDDLEWARE_NAME)
            })
            expect(options.find((option) => option.key === capability.key)?.reason).toBe(
                (language === 'en' ? en : zh).Error.AssistantSkillFeedbackUnavailable.replace(
                    '{{providers}}',
                    SKILL_FEEDBACK_MIDDLEWARE_NAME
                )
            )
            await expect(capability.apply(context)).rejects.toThrow()
            expect(context.draft).toEqual(before)
        }
    )

    it('rejects missing components, unavailable or disallowed sandboxes before mutating the draft', async () => {
        const { capability, middleware, sandboxes, context } = await harness()
        const before = structuredClone(context.draft)
        middleware.findByName.mockReturnValue(undefined)
        expect((await capability.check(context)).available).toBe(false)
        await expect(capability.apply(context)).rejects.toThrow()
        expect(context.draft).toEqual(before)
        middleware.findByName.mockImplementation((name) => ({ name }))
        sandboxes.list.mockReturnValue([])
        await expect(capability.apply(context)).rejects.toThrow()
        expect(context.draft).toEqual(before)
        sandboxes.list.mockReturnValue([{ type: 'configured-sandbox', meta: {}, isAvailable: async () => true }])
        expect((await capability.check({ ...context, sandboxProviders: [] })).available).toBe(false)
        context.draft.team.features = {
            ...context.draft.team.features,
            sandbox: { enabled: true, provider: 'unavailable-provider' }
        }
        expect((await capability.check(context)).available).toBe(false)
        expect(context.draft.team.features.sandbox.provider).toBe('unavailable-provider')
    })

    it.each([{ hidden: true }, { structuredOutputMethod: 'jsonSchema' as const }])(
        'does not require a Project during setup and rejects incompatible primary agent options %s',
        async (options) => {
            const { capability, context } = await harness()
            expect(await capability.check(context)).toMatchObject({ available: true })
            primaryAgent(context.draft).entity.options = options
            expect((await capability.check(context)).available).toBe(false)
        }
    )
})
