import { applyDecorators, Injectable, SetMetadata } from '@nestjs/common'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { sopHandoffDescriptorSchema, sopHandoffRefSchema, type SopHandoffDescriptor } from '@xpert-ai/contracts'
import { BaseStrategyRegistry, resolveStrategyMetadataTarget, type StrategySource } from '../strategy'
import { STRATEGY_META_KEY } from '../types'
import type { SopHandoffProviderHandler } from './types'

export const SOP_HANDOFF_PROVIDER = 'SOP_HANDOFF_PROVIDER'

/** Declares a plugin-owned Handoff capability and keeps its reference stable across SDK copies. */
export const SopHandoffProvider = (capabilityRef: string): ClassDecorator =>
  applyDecorators(
    Injectable(),
    SetMetadata(SOP_HANDOFF_PROVIDER, sopHandoffRefSchema.parse(capabilityRef)),
    SetMetadata(STRATEGY_META_KEY, SOP_HANDOFF_PROVIDER)
  )

function providerShape(value: unknown): {
  descriptor?: unknown
  accept?: unknown
  execute?: unknown
  inspect?: unknown
  cancel?: unknown
} | null {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') return null
  return value as {
    descriptor?: unknown
    accept?: unknown
    execute?: unknown
    inspect?: unknown
    cancel?: unknown
  }
}

export function assertSopHandoffProvider(value: unknown): asserts value is SopHandoffProviderHandler {
  const candidate = providerShape(value)
  const descriptor = candidate ? sopHandoffDescriptorSchema.safeParse(candidate.descriptor) : null
  if (!descriptor?.success) {
    throw new Error('SOP_HANDOFF_PROVIDER_CONTRACT_INVALID')
  }
  const requiredActions = ['accept', 'execute', 'inspect'] as const
  if (requiredActions.some((action) => !descriptor.data.actions.includes(action))) {
    throw new Error('SOP_HANDOFF_PROVIDER_CONTRACT_INVALID')
  }
  if (
    typeof candidate.accept !== 'function' ||
    typeof candidate.execute !== 'function' ||
    typeof candidate.inspect !== 'function'
  ) {
    throw new Error('SOP_HANDOFF_PROVIDER_CONTRACT_INVALID')
  }
  if (descriptor.data.actions.includes('cancel') && typeof candidate.cancel !== 'function') {
    throw new Error('SOP_HANDOFF_PROVIDER_CONTRACT_INVALID')
  }
}

@Injectable()
export class SopHandoffProviderRegistry extends BaseStrategyRegistry<SopHandoffProviderHandler> {
  constructor(discoveryService: DiscoveryService, reflector: Reflector) {
    super(SOP_HANDOFF_PROVIDER, discoveryService, reflector)
  }

  override upsert(instance: unknown): void {
    const target = resolveStrategyMetadataTarget(instance)
    const capabilityRef = target ? this.reflector.get<string>(SOP_HANDOFF_PROVIDER, target) : undefined
    if (!capabilityRef) return
    assertSopHandoffProvider(instance)
    this.register(capabilityRef, instance, this.getSource(instance))
  }

  override register(capabilityRef: string, provider: SopHandoffProviderHandler, source: StrategySource) {
    const descriptor = sopHandoffDescriptorSchema.parse(provider.descriptor)
    if (descriptor.capabilityRef !== capabilityRef) throw new Error('SOP_HANDOFF_CAPABILITY_MISMATCH')
    return super.register(capabilityRef, provider, source)
  }

  resolve(capabilityRef: string, organizationId?: string): SopHandoffProviderHandler {
    const provider = this.get(capabilityRef, organizationId)
    if (provider.descriptor.capabilityRef !== capabilityRef) throw new Error('SOP_HANDOFF_CAPABILITY_MISMATCH')
    return provider
  }

  listDescriptors(organizationId?: string): SopHandoffDescriptor[] {
    return this.list(organizationId).map((provider) => sopHandoffDescriptorSchema.parse(provider.descriptor))
  }
}
