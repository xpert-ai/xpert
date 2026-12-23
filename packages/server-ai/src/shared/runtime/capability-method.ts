import { boundOperations } from './view-middleware-lease'
import { ForbiddenException } from '@nestjs/common'
import { RUNTIME_CAPABILITY_PROVIDER, type RuntimeCapabilityKey } from '@xpert-ai/plugin-sdk'
import type { CapabilityScope, ResourceScope } from './capability-binding-registry'

type MethodPolicy = {
    readonly access: 'read' | 'write'
    /** Omission keeps this method out of delegated resource callbacks. */
    readonly resource?: readonly ResourceScope['operation'][]
    /** Cap arguments where the host implementation accepts additional, private options. */
    readonly maxArgs?: number
}
type Operation<T> = {
    [K in keyof T]-?: NonNullable<T[K]> extends (...args: never[]) => unknown ? K : never
}[keyof T] &
    string

interface Declaration extends MethodPolicy {
    readonly key: RuntimeCapabilityKey<unknown>
    readonly group?: string
    readonly implementation: unknown
}

// Only declarations made by this host module count. SDK provider metadata alone never grants access.
const declarations = new WeakMap<object, Map<string, Declaration>>()
const groups = new WeakMap<RuntimeCapabilityKey<unknown>, Set<string>>()
const adapters = new WeakMap<object, ReadonlyMap<string, Declaration>>()

/** Pin method names to the SDK contract without putting host authorization in the SDK. */
export function capabilityMethodFor<T extends object, G extends keyof T & string = never>(
    key: RuntimeCapabilityKey<T>,
    group?: G
) {
    type Api = [G] extends [never] ? T : T[G]
    return function CapabilityMethod(policy: MethodPolicy) {
        return (prototype: Api & object, name: Operation<Api>, descriptor: PropertyDescriptor) => {
            const methods = declarations.get(prototype) ?? new Map<string, Declaration>()
            if (typeof descriptor.value !== 'function' || methods.has(name) || name === 'constructor')
                throw new Error(`Invalid capability method '${name}'`)
            if (policy.maxArgs !== undefined && (!Number.isInteger(policy.maxArgs) || policy.maxArgs < 0))
                throw new Error('Invalid capability argument limit')
            if (group) {
                const names = groups.get(key) ?? new Set<string>()
                groups.set(key, names.add(group))
            }
            methods.set(name, {
                key,
                group,
                resource: policy.resource && Object.freeze([...policy.resource]),
                access: policy.access,
                maxArgs: policy.maxArgs,
                implementation: descriptor.value
            })
            declarations.set(prototype, methods)
        }
    }
}

function providerKey(provider: object): RuntimeCapabilityKey<unknown> | undefined {
    const ctor = Object.getPrototypeOf(provider)?.constructor
    return ctor && Reflect.getOwnMetadata(RUNTIME_CAPABILITY_PROVIDER, ctor)
}

function declaredMethods(provider: object, group?: string): ReadonlyMap<string, Declaration> | undefined {
    if (!group && adapters.has(provider)) return adapters.get(provider)
    const target = group ? Object.getOwnPropertyDescriptor(provider, group)?.value : provider
    if (!target || typeof target !== 'object') return undefined
    const proto = Object.getPrototypeOf(target)
    const methods = declarations.get(proto)
    if (!methods) return undefined
    const key = providerKey(provider)
    for (const [name, entry] of methods) {
        if (
            !key ||
            entry.key.id !== key.id ||
            entry.group !== group ||
            Object.hasOwn(target, name) ||
            Object.getOwnPropertyDescriptor(proto, name)?.value !== entry.implementation
        )
            return undefined
    }
    return methods
}

function permitted(scope: CapabilityScope, name: string, method: Declaration) {
    const { permission, resource } = scope
    if (permission && !permission.operations.includes(name)) return false
    if (!resource) return true
    if (method.access === 'write' && resource.operation !== 'write' && resource.operation !== 'session') return false
    return method.resource?.includes(resource.operation) === true
}

/** Read the registered implementation before a domain binds its actor-specific facade. */
export function resourcePermission(scope: CapabilityScope) {
    const { id, parent, permission, resource } = scope
    const provider = parent.get<object>(id)
    if (!provider || !resource) return
    const key = providerKey(provider)
    if (key?.id !== id) return
    const operations: string[] = []
    for (const group of [undefined, ...(groups.get(key) ?? [])]) {
        for (const [name, entry] of declaredMethods(provider, group) ?? []) {
            const path = group ? `${group}.${name}` : name
            if (permitted(scope, path, entry)) operations.push(path)
        }
    }
    if (operations.length) return { ...permission, type: 'runtime' as const, capability: id, operations }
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
    prepare?: (args: unknown[], method: string) => unknown[],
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
        if (!permitted(scope, name, entry)) continue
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
            return Reflect.apply(implementation, service, prepare ? prepare(input, name) : input)
        })
        facade[name] = invoke
        exposed.set(name, { ...entry, implementation: invoke })
    }
    if (!exposed.size) return undefined
    adapters.set(facade, exposed)
    return Object.freeze(facade)
}
