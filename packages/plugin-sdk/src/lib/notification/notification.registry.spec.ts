import { StrategyBus } from '../core/strategy-bus'
import { NOTIFICATION_CHANNEL } from './index'
import 'reflect-metadata'
import { Reflector } from '@nestjs/core'
import { NotificationChannel, NotificationChannelRegistry, type INotificationChannel } from './index'
import { ORGANIZATION_METADATA_KEY, PLUGIN_METADATA_KEY } from '../types'
import { SetMetadata } from '@nestjs/common'

@SetMetadata(ORGANIZATION_METADATA_KEY, 'org-one')
@SetMetadata(PLUGIN_METADATA_KEY, '@acme/push')
@NotificationChannel('acme.push')
class Push implements INotificationChannel {
  configVersion = 1
  label = { en_US: 'Push', zh_Hans: '推送' }
  async form() {
    return { available: true, fields: [], defaults: {} }
  }
  async normalize() {
    return {}
  }
  async resolve() {
    return null
  }
}

it('discovers third-party channels by metadata, isolates organization registrations and removes an uninstalled provider', () => {
  const registry = new NotificationChannelRegistry({ getProviders: () => [] } as never, new Reflector())
  const push = new Push()
  registry.upsert(push)
  expect(registry.findByName('acme.push', 'org-one')).toBe(push)
  expect(registry.findByName('acme.push', 'org-two')).toBeUndefined()
  expect(registry.getSource(push)).toMatchObject({ kind: 'plugin', pluginName: '@acme/push' })
  registry.remove('org-one', '@acme/push')
  expect(registry.findByName('acme.push', 'org-one')).toBeUndefined()
})
it('rejects another plugin claiming an already registered identifier in the same scope', () => {
  const registry = new NotificationChannelRegistry({ getProviders: () => [] } as never, new Reflector())
  registry.upsert(new Push())
  @SetMetadata(PLUGIN_METADATA_KEY, '@acme/impostor')
  class Impostor extends Push {}
  expect(() => registry.upsert(new Impostor())).toThrow('already registered')
  expect(registry.getSource(registry.get('acme.push', 'org-one'))).toMatchObject({ pluginName: '@acme/push' })
})

it('rejects reserved IDs and keeps the current provider alive after a conflicting hot install', () => {
  const registry = new NotificationChannelRegistry({ getProviders: () => [] } as never, new Reflector())
  const bus = new StrategyBus()
  Object.assign(registry, { bus })
  registry.onModuleInit()
  const current = new Push()
  registry.upsert(current)
  @SetMetadata(PLUGIN_METADATA_KEY, '@acme/impostor')
  class Impostor extends Push {}
  bus.upsert(NOTIFICATION_CHANNEL, { instance: new Impostor(), sourceId: 'impostor', sourceKind: 'plugin' })
  expect(registry.get('acme.push', 'org-one')).toBe(current)
  expect(() => registry.register('in_app', current, { kind: 'builtin', scopeKey: 'org-one' })).toThrow()
  registry.onModuleDestroy()
})

it('preserves base-registry replacement semantics for the same plugin and scoped removal', () => {
  const registry = new NotificationChannelRegistry({ getProviders: () => [] } as never, new Reflector())
  const current = new Push()
  const replacement = new Push()
  registry.upsert(current)
  expect(() => registry.upsert(current)).not.toThrow()
  registry.upsert(replacement)
  expect(registry.get('acme.push', 'org-one')).toBe(replacement)
  expect(registry.getSource(replacement)).toMatchObject({ kind: 'plugin', pluginName: '@acme/push' })
  registry.remove('org-one', '@acme/push')
  expect(registry.findByName('acme.push', 'org-one')).toBeUndefined()
})

it('validates reserved names and implementations for decorators and programmatic registration', () => {
  const registry = new NotificationChannelRegistry({ getProviders: () => [] } as never, new Reflector())
  expect(() => NotificationChannel('in_app')).toThrow()
  const broken = new Push()
  broken.configVersion = 0
  expect(() => registry.upsert(broken)).toThrow('Invalid')
  expect(() => registry.register('email', broken, { kind: 'builtin', scopeKey: 'org-one' })).toThrow('Invalid')
  expect(registry.listAllRegistrations()).toEqual([])
})
