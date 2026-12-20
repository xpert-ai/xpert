import type { QueryBus } from '@nestjs/cqrs'
import type { XpertAppRoleDefinition, XpertResolvedAppRole } from '@xpert-ai/contracts'
import {
    AppRoleRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    type AgentMiddlewareRuntimeApi,
    type IAgentMiddlewareContext
} from '@xpert-ai/plugin-sdk'
import {
    ListAssistantAppointmentsQuery,
    ListManagedAppRolesQuery,
    type EffectiveAppointment
} from '../../assistant-appointment/queries/index'

type Scope = Pick<IAgentMiddlewareContext, 'tenantId' | 'organizationId' | 'xpertId'>
type Binding = { appName: string; appointmentId: string; operations: readonly string[] }
// Recheck the original appointment and operation immediately before tool invocation.
const checks = new WeakMap<object, (name: string, input: unknown) => Promise<boolean>>()
export function authorizeAppTool(tool: object, name: string, input: unknown) {
    return checks.get(tool)?.(name, input) ?? true
}

export async function resolveMiddlewareRole(
    bus: QueryBus,
    actor: Scope,
    pluginName: string,
    provider: string,
    registered: () => boolean
) {
    const { tenantId, xpertId, organizationId } = actor
    const source = { tenantId, organizationId: organizationId ?? '', pluginName }
    const declared = await bus.execute<ListManagedAppRolesQuery, readonly XpertAppRoleDefinition[]>(
        new ListManagedAppRolesQuery(source)
    )
    const reserved = declared.flatMap((d) => d.access.tools)
    const managed = reserved.some((t) => t.provider === provider)
    const load = async (appName?: string) => {
        if (!managed || !organizationId || !xpertId || !registered()) return []
        const rows = await bus.execute<ListAssistantAppointmentsQuery, EffectiveAppointment[]>(
            new ListAssistantAppointmentsQuery({ ...source, xpertId, appName })
        )
        return rows.filter(
            (a) => a.xpertId === xpertId && a.pluginName === pluginName && (!appName || a.appName === appName)
        )
    }
    const bindings = new Map<string, Binding>()
    for (const a of await load()) {
        for (const t of a.access.tools) {
            if (t.provider !== provider || !t.operations.length) continue
            if (bindings.has(t.toolName)) throw new Error('APP_TOOL_AMBIGUOUS')
            bindings.set(t.toolName, { appName: a.appName, appointmentId: a.appointmentId, operations: t.operations })
        }
    }
    const resolve = async (appName: string): Promise<XpertResolvedAppRole | null> => {
        if (!appName) return null
        const [row] = await load(appName)
        if (!row) return null
        const { roleKey, appointmentId } = row
        const tools = row.access.tools.filter(
            (t) => t.provider === provider && bindings.get(t.toolName)?.appointmentId === appointmentId
        )
        return tools.length ? { pluginName, appName, roleKey, appointmentId, access: { tools, views: [] } } : null
    }
    return {
        enabled: !managed || bindings.size > 0,
        runtime(parent: AgentMiddlewareRuntimeApi): AgentMiddlewareRuntimeApi {
            if (!managed || !bindings.size) return parent
            // A sibling provider must never inherit the current provider's appointment resolver.
            const capabilities = new DefaultRuntimeCapabilityRegistry([], parent.capabilities)
            capabilities.register(AppRoleRuntimeCapability, { resolve })
            return { ...parent, capabilities }
        },
        bind(tool: object, name: string) {
            // A managed tool belongs to one runtime. Never replace another invocation's authority.
            if (checks.has(tool)) return false
            if (!managed) return !reserved.some((t) => t.toolName === name)
            const binding = bindings.get(name)
            if (!binding) return false
            checks.set(tool, async (called, input) => {
                if (called !== name) return false
                const role = await resolve(binding.appName)
                const grant = role?.access.tools.find((t) => t.toolName === name)
                const operation = input && typeof input === 'object' && 'op' in input ? input.op : 'call'
                return (
                    typeof operation === 'string' &&
                    !!grant?.operations.includes(operation) &&
                    binding.operations.includes(operation)
                )
            })
            return true
        }
    }
}
