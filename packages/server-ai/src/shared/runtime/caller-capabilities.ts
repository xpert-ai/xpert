import { ForbiddenException, Inject, Injectable } from '@nestjs/common'
import {
    ownsCapabilityProvider,
    pluginCallers,
    requirePluginCallers,
    type ViewRuntimeFactory
} from '@xpert-ai/server-core'
import {
    DefaultRuntimeCapabilityRegistry,
    WorkspaceAccessRuntimeCapability,
    type RuntimeCapabilityKey,
    type RuntimeCapabilityReader,
    type RuntimeCapabilityRegistry
} from '@xpert-ai/plugin-sdk'
import { RUNTIME_ROOT } from './runtime-root'
import {
    CapabilityBindingRegistry,
    scopedOperations,
    type CapabilityScope,
    type CapabilityBinding
} from './capability-binding-registry'

function denied(): never {
    throw new ForbiddenException()
}

function idOf<T>(key: RuntimeCapabilityKey<T> | string) {
    const id = typeof key === 'string' ? key : key?.id
    if (typeof id !== 'string' || !id) return denied()
    return id
}

// The reserved factory suffix applies to every plugin-facing lookup, including inherited keys.
function isFactory(id: string) {
    return id.endsWith('.factory')
}

/** Inherited reads must never acquire wider permissions after the original View returns. */
export function middlewareParent(parent: RuntimeCapabilityReader) {
    const chain = pluginCallers().length ? requirePluginCallers() : undefined
    return Object.freeze({
        get<T>(key: RuntimeCapabilityKey<T> | string) {
            const id = idOf(key)
            if (isFactory(id) || id === WorkspaceAccessRuntimeCapability.id) return undefined
            if (chain) requirePluginCallers(chain)
            return parent.get<T>(id)
        }
    })
}

function reader(get: RuntimeCapabilityReader['get']): RuntimeCapabilityReader {
    return Object.freeze({
        get,
        has: <T>(key: RuntimeCapabilityKey<T> | string) => get(key) !== undefined,
        require: <T>(key: RuntimeCapabilityKey<T> | string) => get(key) ?? denied()
    })
}

function bind<T>(
    policy: CapabilityBinding,
    scope: CapabilityScope,
    bound = new DefaultRuntimeCapabilityRegistry()
): T | undefined {
    const api = policy.bind(scope)
    if (!api) return undefined
    bound.register(scope.id, Object.freeze(api))
    return bound.get<T>(scope.id)
}

@Injectable()
export class ScopedViewRuntimeFactory implements ViewRuntimeFactory {
    constructor(
        @Inject(RUNTIME_ROOT) private readonly parent: RuntimeCapabilityReader,
        @Inject(CapabilityBindingRegistry) private readonly bindings: CapabilityBindingRegistry
    ) {}

    create() {
        const chain = requirePluginCallers()
        const check = () => requirePluginCallers(chain)
        const local = new DefaultRuntimeCapabilityRegistry()
        const capabilities = reader(<T>(key: RuntimeCapabilityKey<T> | string): T | undefined => {
            check()
            const id = idOf(key)
            if (isFactory(id)) return undefined
            if (!local.has(id)) {
                const policy = this.bindings.forId(id)
                if (policy) return bind<T>(policy, { mode: 'view', id, parent: this.parent, chain, check }, local)
                if (id.startsWith('platform.')) return undefined
                const service = this.parent.get(id)
                if (!service || typeof service !== 'object' || !ownsCapabilityProvider(chain, service)) return undefined
                local.register(id, scopedOperations(service, check))
            }
            return local.get<T>(id)
        })
        return Object.freeze({ capabilities })
    }
}

// Existing providers may use the injected registry. Only a View invocation narrows its reads.
export function compatibilityCapabilities(
    parent: RuntimeCapabilityReader,
    bindings: CapabilityBindingRegistry
): RuntimeCapabilityRegistry {
    const scoped = reader(<T>(key: RuntimeCapabilityKey<T> | string): T | undefined => {
        const id = idOf(key)
        if (!pluginCallers().length) return parent.get<T>(id)
        const chain = requirePluginCallers()
        if (isFactory(id)) return undefined
        const policy = bindings.forId(id)
        if (!policy) return parent.get<T>(id)
        return bind<T>(policy, {
            mode: 'compatibility',
            id,
            parent,
            chain,
            check: () => requirePluginCallers(chain)
        })
    })
    return Object.freeze({ ...scoped, register: denied })
}
