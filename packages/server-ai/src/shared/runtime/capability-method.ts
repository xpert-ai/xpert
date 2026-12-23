import { boundOperations } from './view-middleware-lease'
import { ForbiddenException } from '@nestjs/common'
import { capabilityMethodsOf, type CapabilityMethodDeclaration as Declaration } from '@xpert-ai/server-core'
import type { CapabilityScope } from './capability-binding-registry'

export { capabilityMethodFor } from '@xpert-ai/server-core'

const adapters = new WeakMap<object, ReadonlyMap<string, Declaration>>()

function declaredMethods(service: object) {
    return adapters.get(service) ?? capabilityMethodsOf(service)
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
    const methods = capabilityMethodsOf(provider, id)
    if (!methods) return
    const operations = [...methods].filter(([name, entry]) => permitted(scope, name, entry)).map(([name]) => name)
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
    allow: (method: string, access: Declaration['access']) => boolean = (_, access) => access === 'read'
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
