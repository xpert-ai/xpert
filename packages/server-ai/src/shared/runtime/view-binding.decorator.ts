import type { RuntimeCapabilityKey } from '@xpert-ai/plugin-sdk'
import type { CapabilityBinding } from './capability-binding-registry'
import { bindView, type ViewBinding as ViewPolicy } from './view-domain-bindings'

type Handler = NonNullable<ViewPolicy['invoke']>
export type ViewInvocation = Parameters<Handler>
type Adapter = { readonly prototype: object }
type Options = Pick<ViewPolicy, 'entry' | 'required' | 'retainDeniedWrites'>
type Key = RuntimeCapabilityKey<unknown>

// Only the host selects adapters at composition time. Neither SDK providers nor plugins are scanned.
const declarations = new WeakMap<Adapter, Map<string, ViewPolicy>>()

/** Declare how a View invocation is bound to one or more platform capabilities. */
export function ViewBinding(keys: Key | readonly Key[], options: Options = {}) {
    return (adapter: Adapter, name: string, method: TypedPropertyDescriptor<Handler>) => {
        const capabilities = 'id' in keys ? [keys] : keys
        if (!method.value || !capabilities.length) throw new Error(`Invalid View binding on '${name}'`)
        const policies = declarations.get(adapter) ?? new Map<string, ViewPolicy>()
        const policy = Object.freeze({ ...options, invoke: method.value })
        for (const { id } of capabilities) {
            if (policies.has(id)) throw new Error(`Duplicate View binding for '${id}'`)
            policies.set(id, policy)
        }
        declarations.set(adapter, policies)
    }
}

/** Claim the entire namespace, including future capabilities without an explicit View policy. */
export function viewBindingsFor(namespace: string, adapter: Adapter): CapabilityBinding {
    const policies = new Map(declarations.get(adapter))
    if (!policies.size) throw new Error(`No View bindings for '${namespace}'`)
    for (const id of policies.keys()) {
        if (id !== namespace && !id.startsWith(namespace + '.'))
            throw new Error(`View binding '${id}' outside '${namespace}'`)
    }
    return {
        namespace,
        bind(scope) {
            const policy = policies.get(scope.id)
            return policy && bindView(scope, policy)
        }
    }
}
