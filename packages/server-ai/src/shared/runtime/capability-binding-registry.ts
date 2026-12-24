import { resourcePermission } from './capability-method'
import { boundOperations } from './view-middleware-lease'
import type { PluginCallerChain, ResourceScope } from '@xpert-ai/server-core'
import type { AgentMiddlewareRuntimeScope, RuntimeCapabilityReader, RuntimePermission } from '@xpert-ai/plugin-sdk'
import type { XpertViewProjectAccess } from '@xpert-ai/contracts'

export type { ResourceScope } from '@xpert-ai/server-core'

export interface CapabilityScope {
    readonly resource?: ResourceScope
    readonly id: string
    readonly permission?: RuntimePermission
    readonly parent: RuntimeCapabilityReader
    readonly chain: PluginCallerChain
    readonly check: () => void
    /** Host-only context for capabilities exposed by View middleware. */
    readonly middleware?: MiddlewareCapabilityContext
}

export interface MiddlewareCapabilityContext {
    readonly resolvedProvider: string
    readonly requiredFeature: string
    readonly scope: AgentMiddlewareRuntimeScope
    readonly projectAccess: XpertViewProjectAccess | null | undefined
}

export interface CapabilityBinding {
    readonly namespace: string
    /** Exact nested capabilities that may be assembled for View middleware callbacks. */
    readonly middleware?: readonly string[]
    bind(scope: CapabilityScope): object | undefined
}

/** Closed at host composition time. A missing operation in a claimed namespace is a denial. */
export class CapabilityBindingRegistry {
    private readonly bindings: readonly CapabilityBinding[]

    constructor(bindings: readonly CapabilityBinding[]) {
        const entries: CapabilityBinding[] = []
        for (const { namespace, bind, middleware } of bindings) {
            if (
                !/^platform(?:\.[a-z0-9_-]+)+$/.test(namespace) ||
                entries.some((entry) => owns(entry.namespace, namespace) || owns(namespace, entry.namespace))
            ) {
                throw new Error(`Invalid or overlapping capability namespace '${namespace}'`)
            }
            entries.push(
                Object.freeze({
                    namespace,
                    bind,
                    ...(middleware ? { middleware: Object.freeze([...middleware]) } : {})
                })
            )
        }
        this.bindings = Object.freeze(entries)
        Object.freeze(this)
    }

    forId(id: string) {
        return this.bindings.find((entry) => owns(entry.namespace, id))
    }

    bind(scope: CapabilityScope) {
        const policy = this.forId(scope.id)
        if (!policy || !scope.resource) return policy?.bind(scope)
        const permission = resourcePermission(scope)
        return permission && policy.bind({ ...scope, permission })
    }

    bindMiddleware(scope: CapabilityScope) {
        const policy = this.forId(scope.id)
        if (!policy?.middleware?.includes(scope.id)) return undefined
        return policy.bind(scope)
    }

    middlewareNamespaces() {
        return this.bindings.flatMap((binding) => binding.middleware ?? [])
    }
}

function owns(namespace: string, id: string) {
    return id === namespace || id.startsWith(namespace + '.')
}

// A scoped API exposes methods, never the provider instance, its data or the host factory.
export function scopedOperations(service: object, check: () => void) {
    const bind = boundOperations(check)
    const keys = new Set<string>()
    for (let proto = service; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
        for (const key of Object.getOwnPropertyNames(proto)) {
            if (key !== 'constructor' && typeof Object.getOwnPropertyDescriptor(proto, key)?.value === 'function')
                keys.add(key)
        }
    }
    return Object.freeze(
        Object.fromEntries(
            [...keys].map((name) => [
                name,
                bind((...args: unknown[]) => Reflect.apply(Reflect.get(service, name), service, args))
            ])
        )
    )
}
