// A View grant belongs to exactly one provider callback. Check both the lookup and
// the operation, including completion of outstanding work and returned handles.
// Ordinary Agent/worker lifetimes are independent of View invocation lifetimes.
import { ForbiddenException } from '@nestjs/common'
import type { AgentMiddlewareRuntimeApi, RuntimeCapabilityRegistry } from '@xpert-ai/plugin-sdk'
import { pluginCallers, requirePluginCallers, type PluginCallerChain } from '@xpert-ai/server-core'
import { isPromise } from 'node:util/types'

export function checkMiddlewareCaller(chain: PluginCallerChain) {
    if (requirePluginCallers(chain) !== chain) throw new ForbiddenException()
}

export function middlewareViewLease(source: 'host' | 'plugin') {
    const chain = pluginCallers().length ? requirePluginCallers() : undefined
    if (!chain && source === 'host') return undefined
    if (chain && source === 'plugin') throw new ForbiddenException()
    // A plugin may cache its ordinary middleware API before entering a View.
    const check = () => {
        if (chain) checkMiddlewareCaller(chain)
        else if (pluginCallers().length) throw new ForbiddenException()
    }

    return (runtime: AgentMiddlewareRuntimeApi): AgentMiddlewareRuntimeApi => {
        check()
        const { capabilities, ...operations } = runtime
        const bind = boundOperations(check)
        return Object.freeze({
            ...bind(operations),
            capabilities: capabilities && readOnlyCapabilities(capabilities, check, bind)
        })
    }
}

function readOnlyCapabilities(
    registry: RuntimeCapabilityRegistry,
    check: () => void,
    bind: <T>(value: T) => T
): RuntimeCapabilityRegistry {
    const reader: RuntimeCapabilityRegistry = {
        has(key) {
            check()
            return registry.has(key)
        },
        get(key) {
            check()
            return bind(registry.get(key))
        },
        require(key) {
            check()
            return bind(registry.require(key))
        },
        register() {
            throw new ForbiddenException()
        }
    }
    return Object.freeze(reader)
}

function isOperation(value: unknown): value is (...args: unknown[]) => unknown {
    return typeof value === 'function'
}

// Keep ordinary data results intact. Only handles, accessors and functions carry
// operations. Never invoke a getter while inspecting a result.
function isData(value: unknown, seen = new WeakSet<object>()): boolean {
    if (!value || typeof value !== 'object') return typeof value !== 'function'
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Date) return true
    if (seen.has(value)) return true
    const proto = Object.getPrototypeOf(value)
    if (proto !== null && proto !== Object.prototype && proto !== Array.prototype) return false
    seen.add(value)
    for (const key of Reflect.ownKeys(value)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key)
        if (!descriptor || !('value' in descriptor) || !isData(descriptor.value, seen)) return false
    }
    return true
}

// Separate facades work for frozen providers and detached methods. Calls use
// the original receiver, including for class instances with private fields.
export function boundOperations(check: () => void) {
    const facades = new WeakMap<object, object>()
    function call(method: (...args: unknown[]) => unknown, receiver?: object) {
        return (...args: unknown[]) => {
            check()
            const result: unknown = Reflect.apply(method, receiver, args)
            return deliver(result)
        }
    }

    function deliver(value: unknown): unknown {
        check()
        return isData(value) ? value : bind(value)
    }

    function bind<T>(value: T): T
    function bind(value: unknown): unknown {
        if (isOperation(value)) return call(value)
        if (!value || typeof value !== 'object') return value
        if (isPromise(value))
            return value.then(deliver, (error: unknown) => {
                check()
                throw error
            })
        if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Date) return value
        const existing = facades.get(value)
        if (existing) return existing

        const descriptors = new Map<PropertyKey, PropertyDescriptor>()
        for (let owner = value; owner && owner !== Object.prototype; owner = Object.getPrototypeOf(owner)) {
            if (owner === Array.prototype) break
            for (const key of Reflect.ownKeys(owner)) {
                if ((key === 'constructor' && owner !== value) || descriptors.has(key)) continue
                const descriptor = Object.getOwnPropertyDescriptor(owner, key)
                if (descriptor) descriptors.set(key, descriptor)
            }
        }
        const facade: object = Array.isArray(value) ? [] : {}
        facades.set(value, facade)
        for (const [key, descriptor] of descriptors) {
            const { enumerable, get } = descriptor
            const member: unknown = descriptor.value
            if (get) {
                Object.defineProperty(facade, key, { enumerable, get: call(get, value) })
            } else if (isOperation(member)) {
                Object.defineProperty(facade, key, { enumerable, value: call(member, value) })
            } else if (member && typeof member === 'object') {
                // Avoid traversing a whole Nest graph or model client during a lookup.
                Object.defineProperty(facade, key, { enumerable, get: () => deliver(member) })
            } else {
                Object.defineProperty(facade, key, { enumerable, value: member, writable: descriptor.writable })
            }
        }
        return facade
    }
    return bind
}
