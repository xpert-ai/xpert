// Invariants: only the registered object in its original appointment can be used.
// Plugins may narrow operations, never expand them. Every model step and dispatch
// checks the live term again. No authorization cache survives a model request.
import { z } from 'zod'
import { isLangChainTool } from '@langchain/core/utils/function_calling'
import { toJsonSchema } from '@langchain/core/utils/json_schema'
import { ConflictException, ForbiddenException, Logger } from '@nestjs/common'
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
type Binding = {
    appName: string
    appointmentId: string
    roleKey: string
    projection: string
    operations: readonly string[]
}
type ActiveRole = () => Promise<XpertResolvedAppRole | null>
type Definition = { snapshot: string; operations: string[]; composite: boolean }
type Admission = { name: string; definition: Definition; current: ActiveRole }
const logger = new Logger('AppRoleTools')
const admissions = new WeakMap<object, Admission>()
// A failed registration must never turn into an unmanaged tool in a direct ToolNode.
const invalid = new WeakSet<object>()

export function managedAppTool(tool: object) {
    return admissions.has(tool) || invalid.has(tool)
}

const operationSchema = z.object({
    type: z.literal('string'),
    enum: z.array(z.string().min(1)).min(1).optional(),
    const: z.string().min(1).optional()
})
const managedSchema = z.object({
    type: z.literal('object'),
    properties: z.object({ op: operationSchema.optional() }).optional(),
    required: z.array(z.string()).optional(),
    anyOf: z.never().optional(),
    oneOf: z.never().optional(),
    allOf: z.never().optional(),
    $ref: z.never().optional()
})

function definitionOf(tool: object, name: string): Definition | undefined {
    if (!isLangChainTool(tool) || tool.name !== name) return
    try {
        const raw = toJsonSchema(tool.schema)
        const schema = managedSchema.parse(raw)
        const snapshot = JSON.stringify([tool.name, tool.description, raw])
        const op = schema.properties?.op
        if (op === undefined) return { snapshot, operations: ['call'], composite: false }
        if (!schema.required?.includes('op')) return
        const operations = op.enum ?? (op.const ? [op.const] : [])
        if (!operations.length) return
        return { snapshot, operations, composite: true }
    } catch {
        return
    }
}

export function assertBoundDefinitions(tools: readonly object[]) {
    for (const tool of tools) {
        const admission = admissions.get(tool)
        if (invalid.has(tool) || (admission && !unchanged(tool, admission)))
            throw new Error('APP_TOOL_DEFINITION_CHANGED')
    }
}

function unchanged(tool: object, admission: Admission) {
    return definitionOf(tool, admission.name)?.snapshot === admission.definition.snapshot
}

/** Final model hook. Preserve the registered objects and isolate a stale or malformed definition. */
export async function selectAppTools<T extends object>(tools: T[]): Promise<T[]> {
    const roles = new Map<ActiveRole, Promise<XpertResolvedAppRole | null>>()
    const visible = await Promise.all(
        tools.map(async (tool) => {
            const entry = admissions.get(tool)
            if (!entry) return !invalid.has(tool)
            let current = roles.get(entry.current)
            if (!current) {
                current = entry.current()
                roles.set(entry.current, current)
            }
            const grant = (await current)?.access.tools.find((t) => t.toolName === entry.name)
            return (
                !!grant &&
                entry.definition.operations.every((op) => grant.operations.includes(op)) &&
                unchanged(tool, entry)
            )
        })
    )
    return tools.filter((_, index) => visible[index])
}

export function toolOperation(input: unknown) {
    return input && typeof input === 'object' && 'op' in input ? input.op : 'call'
}

export type AppToolDenial = 'INVALID_BINDING' | 'OPERATION_NOT_GRANTED' | 'AUTHORIZATION_CHANGED' | 'CALL_CHANGED'

export async function checkAppTool(tool: object, name: string, input: unknown): Promise<AppToolDenial | undefined> {
    const entry = admissions.get(tool)
    if (!entry) return invalid.has(tool) ? 'INVALID_BINDING' : undefined
    if (entry.name !== name) return 'CALL_CHANGED'
    const op = toolOperation(input)
    const hasOp = !!input && typeof input === 'object' && 'op' in input
    if (hasOp !== entry.definition.composite || typeof op !== 'string' || !entry.definition.operations.includes(op))
        return 'OPERATION_NOT_GRANTED'
    const grant = (await entry.current())?.access.tools.find((t) => t.toolName === name)
    if (!grant?.operations.includes(op)) return 'AUTHORIZATION_CHANGED'
    if (!unchanged(tool, entry)) return 'INVALID_BINDING'
}

export async function authorizeAppTool(tool: object, name: string, input: unknown) {
    return !(await checkAppTool(tool, name, input))
}

async function declaredTools(bus: QueryBus, source: ListManagedAppRolesQuery['scope']) {
    const declared = await bus.execute<ListManagedAppRolesQuery, readonly XpertAppRoleDefinition[]>(
        new ListManagedAppRolesQuery(source)
    )
    return declared.flatMap((d) => d.access.tools)
}

/** Studio probes and standalone MCP App sessions cannot establish a live invocation binding. */
export async function rejectUnboundProvider(
    bus: QueryBus,
    source: ListManagedAppRolesQuery['scope'],
    provider: string,
    toolName?: string
) {
    const reserved = await declaredTools(bus, source)
    if (reserved.some((t) => t.provider === provider || t.toolName === toolName))
        throw new ForbiddenException('APP_TOOL_BINDING_REQUIRED')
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
    const reserved = await declaredTools(bus, source)
    const managed = reserved.some((t) => t.provider === provider)
    const load = async (appName?: string) => {
        if (!managed || !organizationId || !xpertId || !registered()) return []
        try {
            const rows = await bus.execute<ListAssistantAppointmentsQuery, EffectiveAppointment[]>(
                new ListAssistantAppointmentsQuery({ ...source, xpertId, appName })
            )
            return registered()
                ? rows.filter(
                      (a) => a.xpertId === xpertId && a.pluginName === pluginName && (!appName || a.appName === appName)
                  )
                : []
        } catch (error) {
            if (error instanceof ConflictException || error instanceof ForbiddenException) return []
            throw error
        }
    }
    const bindings = new Map<string, Binding>()
    for (const a of await load()) {
        for (const t of a.access.tools) {
            if (t.provider !== provider || !t.operations.length) continue
            if (bindings.has(t.toolName)) throw new Error('APP_TOOL_AMBIGUOUS')
            bindings.set(t.toolName, {
                appName: a.appName,
                appointmentId: a.appointmentId,
                roleKey: a.roleKey,
                projection: t.projection,
                operations: [...t.operations]
            })
        }
    }
    const resolve = async (appName: string): Promise<XpertResolvedAppRole | null> => {
        if (!appName) return null
        const [row] = await load(appName)
        if (!row) return null
        const { roleKey, appointmentId } = row
        const tools = row.access.tools.flatMap((t) => {
            const original = bindings.get(t.toolName)
            if (
                !original ||
                original.appName !== appName ||
                original.appointmentId !== appointmentId ||
                original.roleKey !== roleKey ||
                original.projection !== t.projection ||
                t.provider !== provider
            )
                return []
            const operations = t.operations.filter((op) => original.operations.includes(op))
            return operations.length ? [{ ...t, operations }] : []
        })
        return tools.length ? { pluginName, appName, roleKey, appointmentId, access: { tools, views: [] } } : null
    }
    const apps = new Map<string, ActiveRole>()
    return {
        enabled: !managed || bindings.size > 0,
        runtime(parent: AgentMiddlewareRuntimeApi): AgentMiddlewareRuntimeApi {
            if (!managed || !bindings.size) return parent
            const capabilities = new DefaultRuntimeCapabilityRegistry([], parent.capabilities)
            capabilities.register(AppRoleRuntimeCapability, { resolve })
            return { ...parent, capabilities }
        },
        bind(tool: object, name: string) {
            if (managedAppTool(tool)) return false
            if (!managed && !reserved.some((t) => t.toolName === name)) return true
            const binding = bindings.get(name)
            const definition = definitionOf(tool, name)
            const extra = definition?.operations.filter((op) => !binding?.operations.includes(op))
            if (!binding || !definition || extra?.length) {
                invalid.add(tool)
                logger.warn({
                    code: 'APP_TOOL_INVALID_DEFINITION',
                    pluginName,
                    provider,
                    tool: name,
                    extra: extra?.slice(0, 32)
                })
                return false
            }
            const current = apps.get(binding.appName) ?? (() => resolve(binding.appName))
            apps.set(binding.appName, current)
            admissions.set(tool, { name, definition, current })
            return true
        }
    }
}
