import 'reflect-metadata'
import { DiscoveryModule } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { PLUGIN_METADATA_KEY } from '../types'
import { StrategyBus } from '../core/strategy-bus'
import { SopHandoffProvider, SopHandoffProviderRegistry } from './registry'
import type { SopHandoffProviderContext, SopHandoffProviderHandler } from './types'

const capabilityRef = 'finance.posting-preview@1'
const inputSchemaRef = 'erp.quote-comparison@1'
const descriptor = {
  schemaVersion: 1 as const,
  capabilityRef,
  inputSchemaRef,
  outputSchemaRef: 'finance.posting-preview-result@1',
  actions: ['accept', 'execute', 'inspect'] as const
}

function receipt(context: SopHandoffProviderContext) {
  return {
    schemaVersion: 1 as const,
    status: 'accepted' as const,
    handoffId: context.envelope.handoffId,
    receiptId: '66666666-6666-4666-8666-666666666666',
    attempt: 1,
    occurredAt: '2026-12-28T10:00:00.000Z'
  }
}

@SopHandoffProvider(capabilityRef)
class NeutralProvider implements SopHandoffProviderHandler {
  readonly descriptor = descriptor

  accept(context: SopHandoffProviderContext) {
    return Promise.resolve(receipt(context))
  }

  execute(context: SopHandoffProviderContext) {
    return Promise.resolve(receipt(context))
  }

  inspect(context: SopHandoffProviderContext) {
    return Promise.resolve(receipt(context))
  }
}

async function fixture() {
  const module = await Test.createTestingModule({
    imports: [DiscoveryModule],
    providers: [StrategyBus, SopHandoffProviderRegistry, NeutralProvider]
  }).compile()
  await module.init()
  return { module, registry: module.get(SopHandoffProviderRegistry) }
}

describe('SopHandoffProviderRegistry', () => {
  it('discovers a provider and lists its validated descriptor without invoking business code', async () => {
    const { module, registry } = await fixture()
    expect(registry.resolve(capabilityRef)).toBe(module.get(NeutralProvider))
    expect(registry.listDescriptors()).toEqual([descriptor])
    await module.close()
  })

  it('resolves organization registrations before the built-in fallback and removes plugin scope cleanly', async () => {
    const { module, registry } = await fixture()
    const scoped = new NeutralProvider()
    Reflect.defineMetadata(PLUGIN_METADATA_KEY, 'finance-plugin', scoped.constructor)
    registry.register(capabilityRef, scoped, {
      kind: 'plugin',
      pluginName: 'finance-plugin',
      scopeKey: 'org-a'
    })
    expect(registry.resolve(capabilityRef, 'org-a')).toBe(scoped)
    expect(registry.resolve(capabilityRef, 'org-b')).toBe(module.get(NeutralProvider))
    registry.remove('org-a', 'finance-plugin')
    expect(registry.resolve(capabilityRef, 'org-a')).toBe(module.get(NeutralProvider))
    await module.close()
  })

  it('rejects capability mismatches and invalid provider implementations before registration', async () => {
    const { module, registry } = await fixture()
    expect(() =>
      registry.register('finance.other@1', new NeutralProvider(), { kind: 'builtin', scopeKey: 'builtin:global' })
    ).toThrow('SOP_HANDOFF_CAPABILITY_MISMATCH')
    @SopHandoffProvider(capabilityRef)
    class InvalidProvider {
      readonly descriptor = descriptor
      accept() {
        return Promise.resolve()
      }
    }
    expect(() => registry.upsert(new InvalidProvider())).toThrow('SOP_HANDOFF_PROVIDER_CONTRACT_INVALID')
    await module.close()
  })

  it('requires an implementation when a descriptor declares cancellation', async () => {
    const { module, registry } = await fixture()
    @SopHandoffProvider(capabilityRef)
    class CancelWithoutMethod {
      readonly descriptor = {
        ...descriptor,
        actions: ['accept', 'execute', 'inspect', 'cancel'] as const
      }

      accept(context: SopHandoffProviderContext) {
        return Promise.resolve(receipt(context))
      }

      execute(context: SopHandoffProviderContext) {
        return Promise.resolve(receipt(context))
      }

      inspect(context: SopHandoffProviderContext) {
        return Promise.resolve(receipt(context))
      }
    }
    expect(() => registry.upsert(new CancelWithoutMethod())).toThrow('SOP_HANDOFF_PROVIDER_CONTRACT_INVALID')
    await module.close()
  })

  it('rejects cross-plugin takeover in the same scope', async () => {
    const { module, registry } = await fixture()
    const first = new NeutralProvider()
    const second = new NeutralProvider()
    registry.register(capabilityRef, first, { kind: 'plugin', pluginName: 'first', scopeKey: 'org-a' })
    expect(() =>
      registry.register(capabilityRef, second, { kind: 'plugin', pluginName: 'second', scopeKey: 'org-a' })
    ).toThrow('already registered')
    await module.close()
  })

  it('does not call provider methods during discovery or resolution', async () => {
    const { module, registry } = await fixture()
    const provider = module.get(NeutralProvider)
    const accept = jest.spyOn(provider, 'accept')
    const execute = jest.spyOn(provider, 'execute')
    const inspect = jest.spyOn(provider, 'inspect')
    registry.resolve(capabilityRef)
    expect(accept).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
    expect(inspect).not.toHaveBeenCalled()
    await module.close()
  })
})
