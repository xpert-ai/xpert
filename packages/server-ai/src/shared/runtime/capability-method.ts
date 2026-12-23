import { capabilityMethodsOf, type CapabilityMethodDeclaration as Declaration } from '@xpert-ai/server-core'
import type { CapabilityScope } from './capability-binding-registry'

export { capabilityMethodFor } from '@xpert-ai/server-core'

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
