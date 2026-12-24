import { Reflector } from '@nestjs/core'
import { ViewCapabilityStrategy } from './view-capability-strategy.decorator'
import { ViewCapabilityStrategyRegistry, type ViewCapabilityStrategyContext } from './view-capability-strategy.registry'

const context = {} as ViewCapabilityStrategyContext

describe('ViewCapabilityStrategyRegistry', () => {
    it('discovers decorated providers and binds a fresh API for each callback', async () => {
        let binds = 0

        @ViewCapabilityStrategy('platform.test.dynamic')
        class DynamicStrategy {
            bind() {
                binds += 1
                return { value: binds }
            }
        }

        const registry = new ViewCapabilityStrategyRegistry(
            { getProviders: () => [{ instance: new DynamicStrategy() }] } as never,
            new Reflector()
        )
        registry.onModuleInit()

        expect(registry.capabilities()).toEqual(['platform.test.dynamic'])
        const first = await registry.bind(context)
        const second = await registry.bind(context)
        expect(first).toEqual([{ capability: 'platform.test.dynamic', api: { value: 1 } }])
        expect(second).toEqual([{ capability: 'platform.test.dynamic', api: { value: 2 } }])
    })

    it('rejects duplicate strategies for one capability', () => {
        @ViewCapabilityStrategy('platform.test.duplicate')
        class FirstStrategy {
            bind() {
                return { first: true }
            }
        }
        @ViewCapabilityStrategy('platform.test.duplicate')
        class SecondStrategy {
            bind() {
                return { second: true }
            }
        }

        const registry = new ViewCapabilityStrategyRegistry(
            {
                getProviders: () => [{ instance: new FirstStrategy() }, { instance: new SecondStrategy() }]
            } as never,
            new Reflector()
        )
        expect(() => registry.onModuleInit()).toThrow(
            "View capability 'platform.test.duplicate' has more than one strategy"
        )
    })

    it('ignores providers without the strategy decorator', () => {
        class UndecoratedStrategy {
            bind() {
                return { value: true }
            }
        }

        const registry = new ViewCapabilityStrategyRegistry(
            { getProviders: () => [{ instance: new UndecoratedStrategy() }] } as never,
            new Reflector()
        )
        registry.onModuleInit()
        expect(registry.capabilities()).toEqual([])
    })

    it('does not invoke an undeclared strategy when runtime permissions are explicit', async () => {
        let binds = 0

        @ViewCapabilityStrategy('platform.test.declared')
        class DeclaredStrategy {
            bind() {
                binds += 1
                return { value: true }
            }
        }

        const registry = new ViewCapabilityStrategyRegistry(
            { getProviders: () => [{ instance: new DeclaredStrategy() }] } as never,
            new Reflector()
        )
        registry.onModuleInit()

        const result = await registry.bind({
            ...context,
            runtimePermissions: [{ type: 'runtime', capability: 'platform.other', operations: ['read'] }]
        })
        expect(result).toEqual([])
        expect(binds).toBe(0)
    })
})
