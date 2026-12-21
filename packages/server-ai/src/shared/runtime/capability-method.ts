import { ForbiddenException } from '@nestjs/common'
import { RUNTIME_CAPABILITY_PROVIDER, type RuntimeCapabilityKey } from '@xpert-ai/plugin-sdk'
import type { CapabilityScope } from './capability-binding-registry'

type Consumer = CapabilityScope['mode']
type MethodPolicy = {
    /** Cap arguments where the host implementation accepts additional, private options. */
    readonly maxArgs?: number
} & (
    | { readonly access: 'read'; readonly consumers?: readonly Consumer[] }
    | { readonly access: 'write'; readonly consumers?: readonly Exclude<Consumer, 'view'>[] }
)
type Operation<T> = {
    [K in keyof T]-?: T[K] extends (...args: never[]) => unknown ? K : never
}[keyof T] &
    string

interface Declaration {
    readonly key: RuntimeCapabilityKey<unknown>
    readonly access: MethodPolicy['access']
    readonly consumers: readonly Consumer[]
    readonly maxArgs?: number
    readonly implementation: unknown
}

// Only declarations made by this host module count. SDK provider metadata alone never grants access.
const declarations = new WeakMap<object, Map<string, Declaration>>()
const adapters = new WeakMap<object, ReadonlyMap<string, Declaration>>()
const defaults: readonly Consumer[] = ['compatibility']

/** Pin method names to the SDK contract without putting host authorization in the SDK. */
export function capabilityMethodFor<T extends object>(key: RuntimeCapabilityKey<T>) {
    return function CapabilityMethod(policy: MethodPolicy) {
        return (prototype: T, name: Operation<T>, descriptor: PropertyDescriptor) => {
            const methods = declarations.get(prototype) ?? new Map<string, Declaration>()
            if (typeof descriptor.value !== 'function' || methods.has(name) || name === 'constructor')
                throw new Error(`Invalid capability method '${name}'`)
            const consumers = Object.freeze([...(policy.consumers ?? defaults)])
            if (policy.access === 'write' && consumers.includes('view'))
                throw new Error('View methods must be read-only')
            if (policy.maxArgs !== undefined && (!Number.isInteger(policy.maxArgs) || policy.maxArgs < 0))
                throw new Error('Invalid capability argument limit')
            methods.set(name, {
                key,
                access: policy.access,
                maxArgs: policy.maxArgs,
                consumers,
                implementation: descriptor.value
            })
            declarations.set(prototype, methods)
        }
    }
}

function declaredMethods(provider: object): ReadonlyMap<string, Declaration> | undefined {
    const adapted = adapters.get(provider)
    if (adapted) return adapted
    const proto = Object.getPrototypeOf(provider)
    const methods = declarations.get(proto)
    if (!methods) return undefined
    const key: RuntimeCapabilityKey<unknown> | undefined = Reflect.getOwnMetadata(
        RUNTIME_CAPABILITY_PROVIDER,
        proto.constructor
    )
    for (const [name, entry] of methods) {
        if (
            !key ||
            entry.key.id !== key.id ||
            Object.hasOwn(provider, name) ||
            Object.getOwnPropertyDescriptor(proto, name)?.value !== entry.implementation
        )
            return undefined
    }
    return methods
}

/** Host adapters may preserve or narrow the provider's declared operations. */
export function inheritCapabilityMethods<T extends object>(source: object, adapter: T): T {
    const methods = declaredMethods(source)
    if (methods) {
        const inherited = new Map<string, Declaration>()
        for (const [name, entry] of methods) {
            const implementation = Object.getOwnPropertyDescriptor(adapter, name)?.value
            if (typeof implementation === 'function') inherited.set(name, { ...entry, implementation })
        }
        adapters.set(adapter, inherited)
    }
    return adapter
}

export function bindCapabilityMethods(
    scope: CapabilityScope,
    service: object,
    prepare?: (args: unknown[]) => unknown[]
) {
    const methods = declaredMethods(service)
    if (!methods) return undefined
    const exposed = new Map<string, Declaration>()
    const facade: Record<string, (...args: unknown[]) => unknown> = {}
    for (const [name, entry] of methods) {
        if (scope.id !== entry.key.id) return undefined
        const { access, consumers, maxArgs, implementation } = entry
        if (!consumers.includes(scope.mode)) {
            // A readable SDK interface may also declare mutations. Retain its forbidden stubs.
            if (scope.mode === 'view' && access === 'write')
                facade[name] = () => {
                    throw new ForbiddenException()
                }
            continue
        }
        if (typeof implementation !== 'function') return undefined
        const invoke = (...args: unknown[]) => {
            scope.check()
            const input = maxArgs === undefined ? args : args.slice(0, maxArgs)
            return Reflect.apply(implementation, service, prepare ? prepare(input) : input)
        }
        facade[name] = invoke
        exposed.set(name, { ...entry, implementation: invoke })
    }
    if (!exposed.size) return undefined
    adapters.set(facade, exposed)
    return Object.freeze(facade)
}
