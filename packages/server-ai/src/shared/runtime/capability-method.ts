import { boundOperations } from './view-middleware-lease'
import { ForbiddenException } from '@nestjs/common'
import { RUNTIME_CAPABILITY_PROVIDER, type RuntimeCapabilityKey } from '@xpert-ai/plugin-sdk'
import type { CapabilityScope } from './capability-binding-registry'

type MethodPolicy = {
    readonly access: 'read' | 'write'
    /** Cap arguments where the host implementation accepts additional, private options. */
    readonly maxArgs?: number
}
type Operation<T> = {
    [K in keyof T]-?: T[K] extends (...args: never[]) => unknown ? K : never
}[keyof T] &
    string

interface Declaration {
    readonly key: RuntimeCapabilityKey<unknown>
    readonly access: MethodPolicy['access']
    readonly maxArgs?: number
    readonly implementation: unknown
}

// Only declarations made by this host module count. SDK provider metadata alone never grants access.
const declarations = new WeakMap<object, Map<string, Declaration>>()
const adapters = new WeakMap<object, ReadonlyMap<string, Declaration>>()

/** Pin method names to the SDK contract without putting host authorization in the SDK. */
export function capabilityMethodFor<T extends object>(key: RuntimeCapabilityKey<T>) {
    return function CapabilityMethod(policy: MethodPolicy) {
        return (prototype: T, name: Operation<T>, descriptor: PropertyDescriptor) => {
            const methods = declarations.get(prototype) ?? new Map<string, Declaration>()
            if (typeof descriptor.value !== 'function' || methods.has(name) || name === 'constructor')
                throw new Error(`Invalid capability method '${name}'`)
            if (policy.maxArgs !== undefined && (!Number.isInteger(policy.maxArgs) || policy.maxArgs < 0))
                throw new Error('Invalid capability argument limit')
            methods.set(name, {
                key,
                access: policy.access,
                maxArgs: policy.maxArgs,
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
    prepare?: (args: unknown[]) => unknown[],
    allow: (method: string, access: MethodPolicy['access']) => boolean = (_, access) => access === 'read'
) {
    const methods = declaredMethods(service)
    if (!methods) return undefined
    const exposed = new Map<string, Declaration>()
    const bind = boundOperations(scope.check)
    const facade: Record<string, (...args: unknown[]) => unknown> = {}
    for (const [name, entry] of methods) {
        if (scope.id !== entry.key.id) return undefined
        const { access, maxArgs, implementation } = entry
        if (scope.permission && !scope.permission.operations.includes(name)) continue
        if (!allow(name, access)) {
            // A readable SDK interface may also declare mutations. Retain its forbidden stubs.
            if (access === 'write')
                facade[name] = () => {
                    throw new ForbiddenException()
                }
            continue
        }
        if (typeof implementation !== 'function') return undefined
        const invoke = bind((...args: unknown[]) => {
            const input = maxArgs === undefined ? args : args.slice(0, maxArgs)
            return Reflect.apply(implementation, service, prepare ? prepare(input) : input)
        })
        facade[name] = invoke
        exposed.set(name, { ...entry, implementation: invoke })
    }
    if (!exposed.size) return undefined
    adapters.set(facade, exposed)
    return Object.freeze(facade)
}
