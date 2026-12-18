import { DiscoveryModule } from '@nestjs/core'
import { Test, type TestingModule } from '@nestjs/testing'
import { StrategyBus } from '../core/strategy-bus'
import { readPluginProviderRegistrations } from '../core/provider-registration'
import { setDefaultTenantId, getTenantGlobalScopeKey, ORGANIZATION_METADATA_KEY, PLUGIN_METADATA_KEY } from '../types'
import { RequestContext } from '../core/context'
import { WidgetActionProvider, WidgetActionProviderRegistry } from '../widgets/widget-action'
import {
  RESOURCE_CARD_ACTION_PROVIDER,
  ResourceCardActionProvider,
  ResourceCardActionProviderRegistry,
  resourceCardActionId,
  type ResourceCardActionContext,
  type ResourceCardActionResult
} from './index'

const owner = '@example/records'
const providerName = owner + ':resource-card'
const resource = { namespace: 'example', type: 'entry' }
const actionId = resourceCardActionId(owner, 'review')
function offer(id = actionId) {
  return {
    id,
    inputSchema: { type: 'object', properties: {} },
    execute: jest.fn(
      async ({ request }: ResourceCardActionContext): Promise<ResourceCardActionResult> => ({
        protocolVersion: 1,
        actionId: id,
        outcome: 'success',
        messageKey: 'Card.Prepared',
        retryable: false,
        idempotencyKey: request.idempotencyKey
      })
    )
  }
}
function plugin(scope = 'org', pluginName = owner) {
  @ResourceCardActionProvider(providerName)
  class Actions {
    readonly resources = [resource]
    readonly actions = { review: offer() }
  }
  Reflect.defineMetadata(PLUGIN_METADATA_KEY, pluginName, Actions)
  Reflect.defineMetadata(ORGANIZATION_METADATA_KEY, scope, Actions)
  return new Actions()
}

describe('ResourceCardActionProviderRegistry', () => {
  let module: TestingModule
  let registry: ResourceCardActionProviderRegistry
  let bus: StrategyBus
  beforeEach(async () => {
    setDefaultTenantId('default-tenant')
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
    module = await Test.createTestingModule({
      imports: [DiscoveryModule],
      providers: [StrategyBus, ResourceCardActionProviderRegistry, WidgetActionProviderRegistry]
    }).compile()
    await module.init()
    registry = module.get(ResourceCardActionProviderRegistry)
    bus = module.get(StrategyBus)
  })
  afterEach(async () => {
    await module.close()
    setDefaultTenantId(null)
    jest.restoreAllMocks()
  })

  it('requires an exact resource, action and source owner in the relevant installation scope', async () => {
    const provider = plugin()
    expect(readPluginProviderRegistrations(provider.constructor, owner)).toEqual([
      { kind: 'resource card action provider', key: providerName }
    ])
    expect(() => readPluginProviderRegistrations(provider.constructor, '@other/plugin')).toThrow()
    registry.upsert(provider)
    expect(registry.resolve(actionId, resource, undefined, 'org')).toBeUndefined()
    expect(registry.resolve(actionId, resource, '@other/plugin', 'org')).toBeUndefined()
    expect(registry.resolve(actionId, resource, owner, 'other')).toBeUndefined()
    expect(registry.resolve(actionId, { ...resource, type: 'other' }, owner, 'org')).toBeUndefined()
    expect(registry.resolve(actionId, { ...resource, namespace: 'other' }, owner, 'org')).toBeUndefined()
    for (const id of [
      'review',
      'resource-card.review',
      providerName + '.detail.review',
      providerName + '.toString',
      providerName + '.constructor',
      providerName + '.missing'
    ]) {
      expect(registry.resolve(id, resource, owner, 'org')).toBeUndefined()
    }
    const handler = registry.resolve(actionId, resource, owner, 'org')
    expect(handler).toBe(provider.actions.review)
    const context: ResourceCardActionContext = {
      principal: { tenantId: 'tenant', organizationId: 'org', userId: 'actor' },
      signal: new AbortController().signal,
      card: {
        resource: { ...resource, id: 'record' },
        title: 'Entry',
        open: { target: 'workbench.view', viewKey: 'example__entry' }
      },
      request: {
        protocolVersion: 1,
        actionId,
        cardId: 'card',
        messageId: 'message',
        groupId: 'group',
        requestId: 'attempt',
        idempotencyKey: 'intent',
        input: {}
      }
    }
    expect(await handler.execute(context)).toMatchObject({ actionId, outcome: 'success', idempotencyKey: 'intent' })
    expect(provider.actions.review.execute).toHaveBeenCalledWith(context)
  })

  it('unloads only the selected installation and preserves established handlers on conflict', () => {
    const global = plugin(getTenantGlobalScopeKey('tenant'))
    const local = plugin()
    const other = plugin('other')
    const install = (instance: object) =>
      bus.upsert(RESOURCE_CARD_ACTION_PROVIDER, { instance, sourceKind: 'plugin', sourceId: 'fixture' })
    install(global)
    install(local)
    install(other)
    expect(() => registry.upsert(plugin())).toThrow('already registered')
    expect(() => registry.upsert(plugin('target', '@other/plugin'))).toThrow('does not belong')
    expect(registry.resolve(actionId, resource, owner, 'org')).toBe(local.actions.review)
    bus.remove('org', owner, 'refresh')
    expect(registry.resolve(actionId, resource, owner, 'org')).toBe(global.actions.review)
    const updated = plugin()
    install(updated)
    expect(registry.resolve(actionId, resource, owner, 'org')).toBe(updated.actions.review)
    bus.remove('org', owner, 'uninstall')
    bus.remove(getTenantGlobalScopeKey('tenant'), owner, 'uninstall')
    expect(registry.resolve(actionId, resource, owner, 'org')).toBeUndefined()
    expect(registry.resolve(actionId, resource, owner, 'other')).toBe(other.actions.review)
  })

  it('keeps Widget declarations and platform actions in separate registration categories', () => {
    @WidgetActionProvider('resource-card')
    class Widget {
      readonly actions = { review: { execute: async () => ({}) } }
    }
    @ResourceCardActionProvider('resource-card')
    class Builtin {
      readonly resources = [resource]
      readonly actions = { review: offer('resource-card.review') }
    }
    const widget = new Widget()
    const builtin = new Builtin()
    const widgets = module.get(WidgetActionProviderRegistry)
    for (const instance of [widget, builtin]) {
      registry.upsert(instance)
      widgets.upsert(instance)
    }
    expect(registry.resolve('resource-card.review', resource, undefined)).toBe(builtin.actions.review)
    expect(registry.resolve('resource-card.review', resource, owner)).toBeUndefined()
    expect(widgets.resolve('resource-card.review')).toBe(widget.actions.review)
  })

  it('applies the same validation to direct and discovered registrations', () => {
    expect(() =>
      registry.register(
        providerName,
        { resources: [], actions: {} },
        { kind: 'plugin', pluginName: owner, scopeKey: 'org' }
      )
    ).toThrow('Invalid resource card action provider')
    expect(registry.findByName(providerName, 'org')).toBeUndefined()
  })

  it.each<unknown>([
    { resources: [] },
    { resources: [resource, resource] },
    { resources: [{ ...resource, type: ' ' }] },
    { actions: {} },
    { actions: { review: { id: actionId } } },
    { actions: { review: { ...offer(), inputSchema: { type: 'string' } } } },
    { actions: { review: offer(providerName + '.other') } },
    { actions: { constructor: offer(providerName + '.constructor') } },
    { actions: { 'other.key': offer(providerName + '.other.key') } }
  ])('rejects malformed registration %# without installing any route', (patch) => {
    const instance = plugin()
    Object.assign(instance, patch)
    expect(() => registry.upsert(instance)).toThrow()
    expect(registry.resolve(actionId, resource, owner, 'org')).toBeUndefined()
  })
})
