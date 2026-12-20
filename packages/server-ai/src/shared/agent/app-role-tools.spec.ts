import { AIMessage } from '@langchain/core/messages'
import { tool } from '@langchain/core/tools'
import { z } from 'zod/v3'
import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import {
    AppRoleRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    createRuntimeCapability,
    type AgentMiddlewareRuntimeApi
} from '@xpert-ai/plugin-sdk'
import { ListManagedAppRolesQuery, type EffectiveAppointment } from '../../assistant-appointment/queries/index'
import { ToolNode } from '../../xpert-agent/commands/handlers/tool_node'
import { authorizeAppTool, resolveMiddlewareRole } from './app-role-tools'

const actor = { tenantId: 'tenant', organizationId: 'org', xpertId: 'agent' }
const source = 'example'
const grant = { provider: 'Review', toolName: 'records', operations: ['read'], projection: 'summary' }
const term: EffectiveAppointment = {
    pluginName: source,
    appName: 'review',
    xpertId: 'agent',
    installationId: 'installation',
    appointmentId: 'first',
    roleKey: 'reviewer',
    access: {
        tools: [grant, { ...grant, provider: 'Other', toolName: 'notes' }],
        views: [{ viewKey: 'desk__report', pages: [] }]
    }
}
const parentFeature = createRuntimeCapability<string>('test.parent')
function runtime(): AgentMiddlewareRuntimeApi {
    const unused = (): never => {
        throw Error('Unexpected model or workflow execution')
    }
    return {
        createModelClient: unused,
        wrapWorkflowNodeExecution: unused,
        capabilities: new DefaultRuntimeCapabilityRegistry().register(parentFeature, 'inherited')
    }
}

async function fixture(terms: EffectiveAppointment[] = [term]) {
    const execute = jest.fn(async (query: unknown) =>
        query instanceof ListManagedAppRolesQuery ? [{ access: term.access }] : terms
    )
    const module = await Test.createTestingModule({
        providers: [{ provide: QueryBus, useValue: { execute } }]
    }).compile()
    const registered = jest.fn(() => true)
    const scope = await resolveMiddlewareRole(module.get(QueryBus), actor, source, 'Review', registered)
    return { scope, registered, terms, bus: module.get(QueryBus) }
}

describe('Provider-local Assistant roles', () => {
    it('isolates sibling registries and exposes only tools belonging to the provider', async () => {
        const { scope, bus } = await fixture()
        const parent = runtime()
        const child = scope.runtime(parent)
        const sibling = await resolveMiddlewareRole(bus, actor, source, 'Other', () => true)
        expect(child.capabilities?.get(parentFeature)).toBe('inherited')
        expect(parent.capabilities?.get(AppRoleRuntimeCapability)).toBeUndefined()
        const roles = child.capabilities?.require(AppRoleRuntimeCapability)
        expect(await roles?.resolve('review')).toEqual({
            pluginName: source,
            appName: 'review',
            roleKey: 'reviewer',
            appointmentId: 'first',
            access: { tools: [grant], views: [] }
        })
        expect(await roles?.resolve('another')).toBeNull()
        const other = await sibling.runtime(parent).capabilities?.require(AppRoleRuntimeCapability).resolve('review')
        expect(other?.access.tools.map((t) => t.toolName)).toEqual(['notes'])
        expect(scope.bind({}, 'notes')).toBe(false)
    })
    it('omits managed providers without an appointment and leaves ordinary middleware unchanged', async () => {
        const { scope, bus } = await fixture([])
        expect(scope.enabled).toBe(false)
        const ordinary = await resolveMiddlewareRole(bus, actor, source, 'Plain', () => true)
        const parent = runtime()
        expect(ordinary.runtime(parent)).toBe(parent)
        expect(ordinary.bind({}, 'records')).toBe(false)
        expect(ordinary.bind({}, 'plain')).toBe(true)
    })
    it('checks the name, operation, current registration and original term for each tool execution', async () => {
        const { scope, registered, terms } = await fixture()
        const tool = {}
        expect(scope.bind(tool, 'records')).toBe(true)
        const run = () => authorizeAppTool(tool, 'records', { op: 'read' })
        expect(await run()).toBe(true)
        expect(await authorizeAppTool(tool, 'records', { op: 'delete' })).toBe(false)
        expect(await authorizeAppTool(tool, 'notes', { op: 'read' })).toBe(false)
        registered.mockReturnValue(false)
        expect(await run()).toBe(false)
        registered.mockReturnValue(true)
        terms.splice(0)
        expect(await run()).toBe(false)
        terms.push({ ...term, appointmentId: 'rehired' })
        expect(await run()).toBe(false)
        expect(
            await scope.runtime(runtime()).capabilities?.require(AppRoleRuntimeCapability).resolve('review')
        ).toBeNull()
    })
    it('does not transfer authority when a plugin returns the same tool object to another runtime', async () => {
        const first = await fixture()
        const second = await fixture([{ ...term, appointmentId: 'second' }])
        const shared = {}
        expect(first.scope.bind(shared, 'records')).toBe(true)
        expect(second.scope.bind(shared, 'records')).toBe(false)
        first.terms.splice(0)
        expect(await authorizeAppTool(shared, 'records', { op: 'read' })).toBe(false)
        expect(second.scope.bind({}, 'records')).toBe(true)
    })
    it('checks the active term in ToolNode and returns a recoverable rejection without running a revoked tool', async () => {
        const { scope, terms } = await fixture()
        const read = jest.fn(async () => 'ok')
        const records = tool(read, { name: 'records', schema: z.object({ op: z.string() }) })
        expect(scope.bind(records, records.name)).toBe(true)
        const node = new ToolNode([records])
        const call = (id: string) =>
            node.invoke([
                new AIMessage({
                    content: '',
                    tool_calls: [{ name: 'records', args: { op: 'read' }, id, type: 'tool_call' }]
                })
            ])
        await expect(call('first')).resolves.toMatchObject([{ tool_call_id: 'first', content: 'ok' }])
        terms.splice(0)
        const [rejected] = await call('second')
        expect(rejected.tool_call_id).toBe('second')
        expect(JSON.parse(rejected.content)).toMatchObject({ error: 'APP_TOOL_NOT_AUTHORIZED', executed: false })
        expect(read).toHaveBeenCalledTimes(1)
    })
    it('does not expand an existing binding when the operation list changes', async () => {
        const { scope, terms } = await fixture()
        const tool = {}
        scope.bind(tool, 'records')
        terms[0] = { ...term, access: { tools: [{ ...grant, operations: ['edit'] }], views: [] } }
        expect(await authorizeAppTool(tool, 'records', { op: 'read' })).toBe(false)
        expect(await authorizeAppTool(tool, 'records', { op: 'edit' })).toBe(false)
    })
})
