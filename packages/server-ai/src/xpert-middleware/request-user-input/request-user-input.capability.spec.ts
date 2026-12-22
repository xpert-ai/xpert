import { MODULE_METADATA } from '@nestjs/common/constants'
import { DiscoveryModule } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { AgentMiddlewareRegistry, AssistantCapabilityProviderRegistry, StrategyBus } from '@xpert-ai/plugin-sdk'
import { XpertTemplateModule } from '../../xpert-template/xpert-template.module'
import { XpertMiddlewareModule } from '../xpert-middleware.module'
import { REQUEST_USER_INPUT_MIDDLEWARE_NAME } from './constants'
import { RequestUserInputCapabilityProvider } from './request-user-input.capability'
import { RequestUserInputMiddleware } from './request-user-input.middleware'

describe('User input capability registration', () => {
    it('registers the capability once alongside its middleware, outside the template module', () => {
        const middleware: unknown[] = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, XpertMiddlewareModule)
        const templates: unknown[] = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, XpertTemplateModule)
        expect(middleware.filter((provider) => provider === RequestUserInputCapabilityProvider)).toHaveLength(1)
        expect(middleware).toContain(RequestUserInputMiddleware)
        expect(templates).not.toContain(RequestUserInputCapabilityProvider)
    })

    it('discovers both built-ins by their existing keys without template providers', async () => {
        const module = await Test.createTestingModule({
            imports: [DiscoveryModule],
            providers: [
                StrategyBus,
                AssistantCapabilityProviderRegistry,
                AgentMiddlewareRegistry,
                RequestUserInputCapabilityProvider,
                RequestUserInputMiddleware
            ]
        }).compile()
        try {
            await module.init()
            const capabilities = module.get(AssistantCapabilityProviderRegistry)
            const middleware = module.get(AgentMiddlewareRegistry)
            expect(capabilities.get('request-user-input')).toBe(module.get(RequestUserInputCapabilityProvider))
            expect(middleware.get(REQUEST_USER_INPUT_MIDDLEWARE_NAME)).toBe(module.get(RequestUserInputMiddleware))
        } finally {
            await module.close()
        }
    })
})
