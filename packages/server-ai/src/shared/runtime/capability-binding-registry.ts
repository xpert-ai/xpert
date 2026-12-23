import { resourcePermission } from './capability-method'
import { boundOperations } from './view-middleware-lease'
import type { PluginCallerChain } from '@xpert-ai/server-core'
import type { RuntimeCapabilityReader, RuntimePermission } from '@xpert-ai/plugin-sdk'

/** Authorization for one resource callback. Each invocation gets its own bindings. */
export type ResourceScope = Readonly<
    { projectId?: string | null } & (
        | { operation: 'describe' }
        | { operation: 'read' | 'write'; path: string; resourceId: string }
        | { operation: 'session'; resourceId: string }
    )
>

export interface CapabilityScope {
    readonly resource?: ResourceScope
    readonly id: string
    readonly permission?: RuntimePermission
    readonly parent: RuntimeCapabilityReader
    readonly chain: PluginCallerChain
    readonly check: () => void
}

export interface CapabilityBinding {
    readonly namespace: string
    bind(scope: CapabilityScope): object | undefined
}

/** Closed at host composition time. A missing operation in a claimed namespace is a denial. */
export class CapabilityBindingRegistry {
    private readonly bindings: readonly CapabilityBinding[]

    constructor(bindings: readonly CapabilityBinding[]) {
        const entries: CapabilityBinding[] = []
        for (const { namespace, bind } of bindings) {
            if (
                !/^platform(?:\.[a-z0-9_-]+)+$/.test(namespace) ||
                entries.some((entry) => owns(entry.namespace, namespace) || owns(namespace, entry.namespace))
            ) {
                throw new Error(`Invalid or overlapping capability namespace '${namespace}'`)
            }
            entries.push(Object.freeze({ namespace, bind }))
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
