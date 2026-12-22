import { MODULE_METADATA } from '@nestjs/common/constants'
import { DiscoveryModule } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { AgentMiddlewareRegistry, AssistantCapabilityProviderRegistry, StrategyBus } from '@xpert-ai/plugin-sdk'
import { XpertTemplateModule } from '../../xpert-template/xpert-template.module'
import { PLAN_MODE_MIDDLEWARE } from '../plan-mode/constants'
import { PlanModeCapabilityProvider } from '../plan-mode/plan-mode.capability'
import { PlanModeMiddleware } from '../plan-mode/plan-mode.middleware'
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
        expect(middleware.filter((provider) => provider === PlanModeCapabilityProvider)).toHaveLength(1)
        expect(middleware).toContain(PlanModeMiddleware)
        expect(templates).not.toContain(PlanModeCapabilityProvider)
        expect(templates).not.toContain(RequestUserInputCapabilityProvider)
    })

    it('discovers the two capabilities and corresponding middleware independently without template providers', async () => {
        const module = await Test.createTestingModule({
            imports: [DiscoveryModule],
            providers: [
                StrategyBus,
                AssistantCapabilityProviderRegistry,
                AgentMiddlewareRegistry,
                RequestUserInputCapabilityProvider,
                RequestUserInputMiddleware,
                PlanModeCapabilityProvider,
                PlanModeMiddleware
            ]
        }).compile()
        try {
            await module.init()
            const capabilities = module.get(AssistantCapabilityProviderRegistry)
            const middleware = module.get(AgentMiddlewareRegistry)
            expect(capabilities.get('plan-mode')).toBe(module.get(PlanModeCapabilityProvider))
            expect(middleware.get(PLAN_MODE_MIDDLEWARE)).toBe(module.get(PlanModeMiddleware))
            expect(capabilities.get('request-user-input')).toBe(module.get(RequestUserInputCapabilityProvider))
            expect(middleware.get(REQUEST_USER_INPUT_MIDDLEWARE_NAME)).toBe(module.get(RequestUserInputMiddleware))
        } finally {
            await module.close()
        }
    })
})
