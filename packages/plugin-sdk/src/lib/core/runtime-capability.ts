import { SetMetadata } from '@nestjs/common'

export type RuntimeCapabilityKey<T> = {
  readonly id: string
  readonly description?: string
  readonly __type?: T
}

export function createRuntimeCapability<T>(
  id: string,
  options: { description?: string } = {}
): RuntimeCapabilityKey<T> {
  return Object.freeze({
    id,
    description: options.description
  }) as RuntimeCapabilityKey<T>
}

export interface RuntimeCapabilityRegistry {
  register<T>(key: RuntimeCapabilityKey<T> | string, implementation: T): this

  has<T>(key: RuntimeCapabilityKey<T> | string): boolean

  get<T>(key: RuntimeCapabilityKey<T> | string): T | undefined

  require<T>(key: RuntimeCapabilityKey<T> | string): T
}

/** Read-only access to capabilities available within a trusted invocation. */
export type RuntimeCapabilityReader = Pick<RuntimeCapabilityRegistry, 'has' | 'get' | 'require'>

/** Read-only capability view accepted by plugin-side consumers. */
export type RuntimeCapabilityResolver = Pick<RuntimeCapabilityRegistry, 'get'>

export const XPERT_RUNTIME_CAPABILITIES_TOKEN = 'XPERT_RUNTIME_CAPABILITIES'

/** Metadata key under which RuntimeCapabilityProviderExplorer discovers capability providers. */
export const RUNTIME_CAPABILITY_PROVIDER = 'XPERT_RUNTIME_CAPABILITY_PROVIDER'

/** Tags a Nest provider as the platform implementation of a runtime capability. */
export const RuntimeCapabilityProvider = <T>(capability: RuntimeCapabilityKey<T>) =>
  SetMetadata(RUNTIME_CAPABILITY_PROVIDER, capability)

export class DefaultRuntimeCapabilityRegistry implements RuntimeCapabilityRegistry {
  private readonly capabilities = new Map<string, unknown>()

  constructor(
    entries: Array<[RuntimeCapabilityKey<unknown> | string, unknown]> = [],
    private readonly parent?: RuntimeCapabilityResolver
  ) {
    entries.forEach(([key, implementation]) => this.register(key, implementation))
  }

  register<T>(key: RuntimeCapabilityKey<T> | string, implementation: T): this {
    this.capabilities.set(runtimeCapabilityId(key), implementation)
    return this
  }

  has<T>(key: RuntimeCapabilityKey<T> | string): boolean {
    return this.capabilities.has(runtimeCapabilityId(key)) || this.parent?.get(key) !== undefined
  }

  get<T>(key: RuntimeCapabilityKey<T> | string): T | undefined {
    const id = runtimeCapabilityId(key)
    return this.capabilities.has(id) ? (this.capabilities.get(id) as T | undefined) : this.parent?.get(key)
  }

  require<T>(key: RuntimeCapabilityKey<T> | string): T {
    const implementation = this.get(key)
    if (!implementation) {
      throw new Error(`Runtime capability '${runtimeCapabilityId(key)}' is not available`)
    }
    return implementation
  }
}

function runtimeCapabilityId(key: RuntimeCapabilityKey<unknown> | string) {
  return typeof key === 'string' ? key : key.id
}
