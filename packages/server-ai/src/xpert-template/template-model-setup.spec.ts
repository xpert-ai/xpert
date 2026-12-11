import { LanguagesEnum, ModelFeature } from '@xpert-ai/contracts'
import { RequestContext, SYSTEM_GLOBAL_SCOPE } from '@xpert-ai/plugin-sdk'
import { init } from 'i18next'
import { dailyTemplate } from '../../../plugins/skill-engineering/src/daily-template'
import { SandboxService } from '../sandbox/sandbox.service'
import { SkillUsageFeedbackCapabilityProvider } from '../skill-package/governance/skill-usage-feedback.capability'
import { AssistantCapabilityService } from './capabilities/assistant-capability.service'
import { SandboxToolsCapabilityProvider } from './capabilities/builtin-capabilities'
import { RealtimeModelCatalog } from './capabilities/realtime-voice.capability'
import { capabilityTemplateId } from './capabilities/template-capability-reference'
import { cleanupTemplateFixtures, createService, createTempDir } from './testing/template-test-harness'

afterEach(cleanupTemplateFixtures)

it.each([true, false])(
    'reads skill application models without an available sandbox (required capability: %s)',
    async (required) => {
        await init({
            lng: 'en',
            resources: { en: { 'server-ai': { Error: { AssistantSandboxUnavailable: 'Sandbox unavailable' } } } }
        })
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('organization')
        jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(LanguagesEnum.English)
        const sandbox = new SandboxToolsCapabilityProvider(new SandboxService({ list: () => [] } as never))
        const capability = new SkillUsageFeedbackCapabilityProvider(
            { findByName: (name: string) => ({ name }) } as never,
            sandbox
        )
        const apply = jest.spyOn(capability, 'apply')
        const check = jest.spyOn(capability, 'check')
        const queries = {
            execute: jest.fn().mockResolvedValue([
                {
                    id: 'connection',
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
        const capabilities = new AssistantCapabilityService(
            { list: () => [capability] } as never,
            queries as never,
            new RealtimeModelCatalog(queries as never)
        )
        const { service } = createService({
            serverRoot: createTempDir(),
            dataPath: createTempDir(),
            capabilities,
            loadedPlugins: [
                {
                    name: '@xpert-ai/plugin-skill-engineering',
                    scopeKey: SYSTEM_GLOBAL_SCOPE,
                    instance: {
                        meta: { name: '@xpert-ai/plugin-skill-engineering' },
                        templates: [{ ...dailyTemplate, capabilities: [{ key: capability.key, required }] }]
                    }
                }
            ]
        })
        const id = capabilityTemplateId(
            `@xpert-ai/plugin-skill-engineering:${dailyTemplate.key}`,
            required ? [] : [capability.key]
        )

        const setup = await service.getTemplateModelSetup(id, LanguagesEnum.English)
        expect(setup.models.map(({ id }) => id)).toEqual(['connection/tool-capable'])
        expect(apply).not.toHaveBeenCalled()
        expect(check).not.toHaveBeenCalled()

        // Initialization still composes and validates the capability against the real runtime prerequisites.
        await expect(service.getTemplateDetail(id, LanguagesEnum.English)).rejects.toThrow('Sandbox unavailable')
        expect(check).toHaveBeenCalled()
    }
)
