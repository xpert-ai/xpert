import 'reflect-metadata'
import { SetMetadata } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'
import { Test, TestingModule } from '@nestjs/testing'
import { StrategyBus } from '../../core/strategy-bus'
import { RequestContext } from '../../core/context'
import { BUILTIN_GLOBAL_SCOPE, ORGANIZATION_METADATA_KEY, PLUGIN_METADATA_KEY } from '../../types'
import { AgentMiddlewareStrategy, AGENT_MIDDLEWARE_STRATEGY } from './strategy.decorator'
import { AgentMiddlewareRegistry } from './strategy.registry'
import type { IAgentMiddlewareStrategy } from './strategy.interface'
import type { AgentMiddlewareTemplatePolicy } from './template'

const examplePolicy: AgentMiddlewareTemplatePolicy = { kind: 'dependencies', validateDependencies: jest.fn() }

@AgentMiddlewareStrategy('Example', { template: examplePolicy })
class ExampleMiddleware implements IAgentMiddlewareStrategy {
  readonly meta = { name: 'Example', label: { en_US: 'Example' } }
  readonly createMiddleware = jest.fn(() => ({ name: 'Example' }))
}

// Simulates an existing plugin compiled with the old, single-metadata decorator.
@SetMetadata(AGENT_MIDDLEWARE_STRATEGY, 'Legacy')
class LegacyMiddleware implements IAgentMiddlewareStrategy {
  readonly meta = { name: 'Legacy', label: { en_US: 'Legacy' } }
  readonly createMiddleware = jest.fn(() => ({ name: 'Legacy' }))
}

const runtime = (): IAgentMiddlewareStrategy => ({
  meta: { name: 'Example', label: { en_US: 'Example' } },
  createMiddleware: jest.fn(() => ({ name: 'Example' }))
})
const localSource = { kind: 'plugin', pluginName: '@test/local', scopeKey: 'org-a' } as const

describe('middleware registration definitions', () => {
  let module: TestingModule, registry: AgentMiddlewareRegistry
  beforeEach(async () => {
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-a')
    module = await Test.createTestingModule({
      imports: [DiscoveryModule],
      providers: [StrategyBus, AgentMiddlewareRegistry, ExampleMiddleware, LegacyMiddleware]
    }).compile()
    await module.init()
    registry = module.get(AgentMiddlewareRegistry)
  })
  afterEach(async () => {
    await module.close()
    jest.restoreAllMocks()
  })

  it('discovers static registration metadata without adding it to or executing the runtime strategy', () => {
    const strategy = module.get(ExampleMiddleware)
    expect(registry.get('Example')).toBe(strategy)
    expect(registry.findDefinition('Example')).toEqual({ provider: 'Example', template: examplePolicy })
    expect(strategy).not.toHaveProperty('template')
    expect(strategy.createMiddleware).not.toHaveBeenCalled()
    expect(registry.findDefinition('Legacy')).toEqual({ provider: 'Legacy' })
    expect(registry.findDefinition('Missing')).toBeUndefined()
  })

  it('does not borrow a global policy when the selected organization provider has no custom template policy', () => {
    const local = runtime()
    registry.register('Example', local, localSource)
    expect(registry.findDefinition('Example', 'org-a')).toEqual({ provider: 'Example' })
    expect(registry.get('Example', 'org-a')).toBe(local)
    expect(registry.findDefinition('Example', 'org-b')?.template).toBe(examplePolicy)
    registry.remove('org-a', '@test/local')
    expect(registry.findDefinition('Example', 'org-a')?.template).toBe(examplePolicy)
  })

  it('replaces descriptors together with adapters and ignores stale unregister requests', () => {
    const previous = runtime(),
      replacement = runtime()
    registry.register('Example', previous, localSource, { template: examplePolicy })
    expect(registry.findDefinition('Example')?.template).toBe(examplePolicy)
    registry.register('Example', replacement, localSource)
    expect(registry.findDefinition('Example')).toEqual({ provider: 'Example' })
    expect(registry.unregister('Example', localSource, previous)).toBe(false)
    expect(registry.get('Example')).toBe(replacement)
    expect(registry.unregister('Example', localSource, replacement)).toBe(true)
    expect(registry.get('Example')).toBe(module.get(ExampleMiddleware))
  })

  it('leaves both strategy and descriptor intact when a conflicting plugin registration is rejected', () => {
    const original = runtime()
    registry.register('Example', original, localSource, { template: examplePolicy })
    expect(() => registry.register('Example', runtime(), { ...localSource, pluginName: '@test/other' })).toThrow()
    expect(registry.get('Example')).toBe(original)
    expect(registry.findDefinition('Example')?.template).toBe(examplePolicy)
  })

  it('never infers registration metadata from similarly named runtime fields or reuses removed declarations', () => {
    const strategy = { ...runtime(), template: examplePolicy }
    const source = { kind: 'builtin', scopeKey: BUILTIN_GLOBAL_SCOPE } as const
    registry.register('Generated', strategy, source)
    expect(registry.findDefinition('Generated')).toEqual({ provider: 'Generated' })
    registry.register('Generated', strategy, source, { template: examplePolicy })
    expect(registry.findDefinition('Generated')?.template).toBe(examplePolicy)
    registry.register('Generated', strategy, source)
    expect(registry.findDefinition('Generated')).toEqual({ provider: 'Generated' })
  })

  it('follows plugin lifecycle upserts and removal using stable decorator metadata keys', () => {
    @AgentMiddlewareStrategy('Example', { template: examplePolicy })
    class PluginMiddleware extends ExampleMiddleware {}
    Reflect.defineMetadata(ORGANIZATION_METADATA_KEY, 'org-a', PluginMiddleware)
    Reflect.defineMetadata(PLUGIN_METADATA_KEY, '@test/local', PluginMiddleware)
    const first = new PluginMiddleware()
    const bus = module.get(StrategyBus)
    bus.upsert(AGENT_MIDDLEWARE_STRATEGY, { instance: first, sourceId: 'first', sourceKind: 'plugin' })
    expect(registry.get('Example')).toBe(first)
    expect(registry.findDefinition('Example')?.template).toBe(examplePolicy)
    @AgentMiddlewareStrategy('Example')
    class UpdatedMiddleware extends ExampleMiddleware {}
    Reflect.defineMetadata(ORGANIZATION_METADATA_KEY, 'org-a', UpdatedMiddleware)
    Reflect.defineMetadata(PLUGIN_METADATA_KEY, '@test/local', UpdatedMiddleware)
    const next = new UpdatedMiddleware()
    bus.upsert(AGENT_MIDDLEWARE_STRATEGY, { instance: next, sourceId: 'next', sourceKind: 'plugin' })
    expect(registry.get('Example')).toBe(next)
    expect(registry.findDefinition('Example')?.template).toBeUndefined()
    bus.remove('org-a', '@test/local', 'uninstall')
    expect(registry.get('Example')).toBe(module.get(ExampleMiddleware))
    expect(registry.findDefinition('Example')?.template).toBe(examplePolicy)
  })
})
