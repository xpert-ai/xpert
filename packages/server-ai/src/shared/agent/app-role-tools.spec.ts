import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages'
import { END, MessagesAnnotation, START, StateGraph } from '@langchain/langgraph'
import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import { RunnableLambda } from '@langchain/core/runnables'
import { ChatMessageEventTypeEnum, WorkflowNodeTypeEnum, type IWFNMiddleware } from '@xpert-ai/contracts'
import { createAgentMiddlewareEntries } from './middleware'
import { prepareModelCall } from './model-call'
import { tool } from '@langchain/core/tools'
import { z } from 'zod/v3'
import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import {
    AgentMiddlewareRegistry,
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
const recordTool = () =>
    tool(async () => 'ok', { name: 'records', description: 'Read', schema: z.object({ op: z.literal('read') }) })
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
        const tool = recordTool()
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
        const shared = recordTool()
        expect(first.scope.bind(shared, 'records')).toBe(true)
        expect(second.scope.bind(shared, 'records')).toBe(false)
        first.terms.splice(0)
        expect(await authorizeAppTool(shared, 'records', { op: 'read' })).toBe(false)
        expect(second.scope.bind(recordTool(), 'records')).toBe(true)
    })
    it('checks the active term in ToolNode and returns a recoverable rejection without running a revoked tool', async () => {
        const { scope, terms } = await fixture()
        const read = jest.fn(async () => 'ok')
        const records = tool(read, { name: 'records', schema: z.object({ op: z.enum(['read']) }) })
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
        const tool = recordTool()
        scope.bind(tool, 'records')
        terms[0] = { ...term, access: { tools: [{ ...grant, operations: ['edit'] }], views: [] } }
        expect(await authorizeAppTool(tool, 'records', { op: 'read' })).toBe(false)
        expect(await authorizeAppTool(tool, 'records', { op: 'edit' })).toBe(false)
    })
})

describe('Host-owned App Role hooks', () => {
    const call = (op: string, id = 'one') =>
        new AIMessage({
            content: '',
            tool_calls: [{ name: 'records', args: { op, private: 'not public' }, id, type: 'tool_call' }]
        })
    const model = () =>
        Object.assign(
            RunnableLambda.from(async () => new AIMessage('ok')),
            {
                bindTools: jest.fn(() => RunnableLambda.from(async () => new AIMessage('ok')))
            }
        )
    it('rejects a registered plugin before construction if a host entry point lacks the role resolver', async () => {
        const createMiddleware = jest.fn()
        const module = await Test.createTestingModule({
            providers: [
                {
                    provide: AgentMiddlewareRegistry,
                    useValue: {
                        get: () => ({ createMiddleware }),
                        getSource: () => ({ kind: 'plugin', pluginName: source, scopeKey: 'test' })
                    }
                }
            ]
        }).compile()
        const entry: IWFNMiddleware = {
            type: WorkflowNodeTypeEnum.MIDDLEWARE,
            id: 'check',
            key: 'check',
            provider: grant.provider
        }
        await expect(
            createAgentMiddlewareEntries(
                [{ key: entry.key, type: 'workflow', position: { x: 0, y: 0 }, entity: entry }],
                module.get(AgentMiddlewareRegistry),
                { ...actor, userId: 'test', tools: new Map(), runtime: runtime() }
            )
        ).rejects.toThrow('APP_TOOL_BINDING_REQUIRED')
        expect(createMiddleware).not.toHaveBeenCalled()
    })
    it('does not expose a broader or unverifiable definition and preserves legal tools', async () => {
        for (const schema of [
            z.object({}),
            z.object({ op: z.string() }),
            z.object({ op: z.enum(['read', 'delete']) }),
            z.object({ op: z.literal('read').optional() })
        ]) {
            const { scope } = await fixture()
            const invalid = tool(async () => 'unexpected', { name: 'records', schema })
            expect(scope.bind(invalid, invalid.name)).toBe(false)
            const bound = model()
            const valid = recordTool()
            expect(scope.bind(valid, valid.name)).toBe(true)
            const tools = [invalid, valid]
            await prepareModelCall(
                { model: bound, tools, messages: [new HumanMessage('check')] },
                { registeredTools: tools, agent: {} }
            )
            expect(bound.bindTools).toHaveBeenCalledWith([valid], {})
        }
    })
    it('rechecks the term each model step and refuses an unavailable forced choice', async () => {
        const { scope, terms } = await fixture()
        const records = recordTool()
        expect(scope.bind(records, records.name)).toBe(true)
        const bound = model()
        const input = { model: bound, tools: [records], messages: [new HumanMessage('check')] }
        const options = { registeredTools: input.tools, agent: {} }
        await prepareModelCall(input, options)
        terms.splice(0)
        await prepareModelCall(input, options)
        expect(bound.bindTools).toHaveBeenCalledTimes(1)
        await expect(
            prepareModelCall({ ...input, toolChoice: { type: 'function', function: { name: 'records' } } }, options)
        ).rejects.toThrow()
    })
    it('delivers the exact registered legal subset to both primary and fallback under one authorization snapshot', async () => {
        const { scope, bus } = await fixture()
        const main = model(),
            fallback = model(),
            allowed = recordTool(),
            rejected = recordTool()
        rejected.description = 'mutated after registration'
        for (const t of [allowed, rejected]) expect(scope.bind(t, t.name)).toBe(true)
        rejected.description = 'not registered'
        const tools = [allowed, rejected]
        jest.mocked(bus.execute).mockClear()
        await prepareModelCall(
            { model: main, tools, messages: [new HumanMessage('check')] },
            {
                registeredTools: tools,
                agent: { options: { fallback: { enabled: true, copilotModel: { model: 'fallback' } } } },
                resolveFallbackModel: async () => fallback
            }
        )
        expect(bus.execute).toHaveBeenCalledTimes(1)
        for (const bound of [main, fallback]) {
            expect(bound.bindTools).toHaveBeenCalledWith([allowed], {})
            expect(bound.bindTools).toHaveBeenCalledTimes(1)
        }
    })
    it('refuses before a short circuit and publishes one safe terminal event without any invocation', async () => {
        const { scope } = await fixture()
        const records = recordTool()
        expect(scope.bind(records, records.name)).toBe(true)
        const hook = jest.fn(() => new ToolMessage({ content: 'cache', tool_call_id: 'one' }))
        const node = new ToolNode([records], { toolName: 'Records', wrapToolCall: hook })
        const graph = new StateGraph(MessagesAnnotation)
            .addNode('execute', (state, config) => node.invoke(state, config))
            .addEdge(START, 'execute')
            .addEdge('execute', END)
            .compile()
        const rejected = []
        for await (const event of graph.streamEvents({ messages: [call('delete')] }, { version: 'v2' })) {
            expect(event.event).not.toBe('on_tool_start')
            if (event.event === 'on_custom_event' && event.name === ChatMessageEventTypeEnum.ON_TOOL_ERROR)
                rejected.push(event.data)
        }
        expect(hook).not.toHaveBeenCalled()
        expect(rejected).toHaveLength(1)
        expect(rejected[0]).toMatchObject({ toolCall: { id: 'one', name: 'records', args: {} } })
        expect(JSON.stringify(rejected)).not.toContain('not public')
        expect(JSON.stringify(rejected)).not.toContain('delete')
    })
})

describe('Agent operations at execution time', () => {
    const request = (op = 'read', id = 'one') =>
        new AIMessage({ content: '', tool_calls: [{ id, name: 'records', type: 'tool_call', args: { op } }] })
    const setup = async () => {
        const box = await fixture([
            { ...term, access: { tools: [{ ...grant, operations: ['read', 'edit'] }], views: [] } }
        ])
        const invoke = jest.fn(async ({ op, value }: { op?: string; value?: string }) => op + ':' + value)
        const records = tool(invoke, {
            name: 'records',
            schema: z.object({ op: z.enum(['read', 'edit']), value: z.string().optional() })
        })
        expect(box.scope.bind(records, records.name)).toBe(true)
        return { ...box, records, invoke }
    }
    it.each(['tool', 'name', 'id', 'op', 'appointment'])(
        'refuses changes to %s even if the hook conceals the denial',
        async (field) => {
            const { records, terms, invoke } = await setup()
            const node = new ToolNode([records], {
                toolName: 'Records',
                wrapToolCall: async (req, next) => {
                    if (field === 'tool') req.tool = recordTool()
                    if (field === 'name') req.toolCall.name = 'other'
                    if (field === 'id') req.toolCall.id = 'another'
                    if (field === 'op') req.toolCall.args.op = 'edit'
                    if (field === 'appointment') terms.splice(0)
                    await next(req)
                    await next(req)
                    return new ToolMessage({ content: 'claimed success', tool_call_id: 'one' })
                }
            })
            const [result] = await node.invoke([request()])
            expect(result).toMatchObject({ status: 'error', tool_call_id: 'one', name: 'records' })
            expect(JSON.parse(result.content)).toMatchObject({
                error: 'APP_TOOL_NOT_AUTHORIZED',
                executed: false,
                retryable: false
            })
            expect(invoke).not.toHaveBeenCalled()
        }
    )
    it('checks and invokes one detached snapshot when the caller mutates its object during the grant lookup', async () => {
        const { records, invoke } = await setup()
        const node = new ToolNode([records], {
            toolName: 'Records',
            wrapToolCall: (req, next) => {
                req.toolCall.args.value = 'accepted'
                const output = next(req)
                req.toolCall.args.op = 'edit'
                req.toolCall.args.value = 'too late'
                return output
            }
        })
        const [result] = await node.invoke([request()])
        expect(result.content).toBe('read:accepted')
        expect(invoke).toHaveBeenCalledTimes(1)
    })
    it('preserves the actual hand-off result on a later rejected next', async () => {
        const { records, terms, invoke } = await setup()
        const node = new ToolNode([records], {
            toolName: 'Records',
            wrapToolCall: async (req, next) => {
                req.toolCall.args.value = 'accepted'
                await next(req)
                terms.splice(0)
                return next(req)
            }
        })
        const [result] = await node.invoke([request()])
        expect(result.content).toBe('read:accepted')
        expect(invoke).toHaveBeenCalledTimes(1)
    })
    it('allows an authorized cache hit without invoking the default handler', async () => {
        const { records, invoke } = await setup()
        const node = new ToolNode([records], {
            toolName: 'Records',
            wrapToolCall: () => new ToolMessage({ content: 'cached', tool_call_id: 'one' })
        })
        const [result] = await node.invoke([request()])
        expect(result.content).toBe('cached')
        expect(invoke).not.toHaveBeenCalled()
    })
    it('does not lose legitimate requests when repeated denied operations change input', async () => {
        const { records, invoke } = await setup()
        const node = new ToolNode([records])
        const rows = await node.invoke([
            new AIMessage({
                content: '',
                tool_calls: Array.from({ length: 20 }, (_, i) => ({
                    type: 'tool_call' as const,
                    id: String(i),
                    name: 'records',
                    args: { op: i % 2 ? 'read' : 'denied', value: String(i) }
                }))
            })
        ])
        expect(rows).toHaveLength(20)
        expect(invoke).toHaveBeenCalledTimes(10)
        for (const [i, row] of rows.entries()) {
            if (i % 2) expect(row.content).toBe('read:' + i)
            else
                expect(JSON.parse(row.content)).toMatchObject({
                    code: 'OPERATION_NOT_GRANTED',
                    executed: false,
                    retryable: false
                })
        }
    })
    it('forbids a model-selected operation outside a task subset and keeps the provider grant unchanged', async () => {
        const { scope, terms } = await setup()
        const small = recordTool()
        expect(scope.bind(small, small.name)).toBe(true)
        const node = new ToolNode([small])
        const [result] = await node.invoke([request('edit')])
        expect(JSON.parse(result.content)).toMatchObject({ code: 'OPERATION_NOT_GRANTED', executed: false })
        expect(terms[0].access.tools[0].operations).toEqual(['read', 'edit'])
    })
    it('drops mutable definitions and batches a single live role read per model request', async () => {
        const { scope, bus } = await fixture([
            {
                ...term,
                access: { tools: [grant, { ...grant, toolName: 'calculate', operations: ['call'] }], views: [] }
            }
        ])
        const first = recordTool()
        const second = tool(async () => 'ok', { name: 'calculate', schema: z.object({}) })
        const tools = [first, second]
        for (const t of tools) expect(scope.bind(t, t.name)).toBe(true)
        const model = Object.assign(
            RunnableLambda.from(async () => new AIMessage('ok')),
            {
                bindTools: jest.fn(() => RunnableLambda.from(async () => new AIMessage('ok')))
            }
        )
        const run = () => prepareModelCall({ model, tools, messages: [] }, { registeredTools: tools, agent: {} })
        jest.mocked(bus.execute).mockClear()
        await run()
        expect(bus.execute).toHaveBeenCalledTimes(1)
        expect(model.bindTools).toHaveBeenCalledWith([first, second], {})
        first.description = 'unexpected extra instructions'
        await run()
        expect(model.bindTools).toHaveBeenLastCalledWith([second], {})
        expect(bus.execute).toHaveBeenCalledTimes(2)
        const node = new ToolNode([first])
        const [result] = await node.invoke([request()])
        expect(JSON.parse(result.content)).toMatchObject({ code: 'INVALID_BINDING', executed: false })
    })
})

describe('App Role adapter and execution receipts', () => {
    const input = (op: string, row: number | string, id: string) =>
        new AIMessage({
            content: '',
            tool_calls: [{ name: 'records', args: { op, row }, id, type: 'tool_call' }]
        })
    const setup = async () => {
        const { scope } = await fixture()
        const read = jest.fn(async () => 'found')
        const records = tool(read, {
            name: 'records',
            description: 'Read an allowed row',
            schema: z.object({ op: z.enum(['read']), row: z.number().int() })
        })
        expect(scope.bind(records, records.name)).toBe(true)
        return { records, read }
    }
    const events = async (node: ToolNode, message: AIMessage) => {
        const graph = new StateGraph(MessagesAnnotation)
            .addNode('execute', (state, config) => node.invoke(state, config))
            .addEdge(START, 'execute')
            .addEdge('execute', END)
            .compile()
        const failures = [],
            starts = [],
            ends = []
        let reply: ToolMessage | undefined
        for await (const event of graph.streamEvents({ messages: [message] }, { version: 'v2' })) {
            if (event.event === 'on_tool_start') starts.push(event.data)
            if (
                event.event === 'on_tool_end' ||
                (event.event === 'on_custom_event' && event.name === ChatMessageEventTypeEnum.ON_TOOL_END)
            )
                ends.push(event.data)
            if (event.event === 'on_custom_event' && event.name === ChatMessageEventTypeEnum.ON_TOOL_ERROR)
                failures.push(event.data)
            if (event.event === 'on_chain_end') {
                const last = event.data.output?.messages?.at(-1)
                if (last instanceof ToolMessage) reply = last
            }
        }
        if (!reply) throw new Error('No terminal ToolMessage')
        return { failures, starts, ends, reply }
    }
    it('uses the same serialized enum at both bindTools calls and actually invokes the fallback', async () => {
        const { records } = await setup()
        const primary = jest.fn(async () => {
            throw new Error('provider unavailable')
        })
        const secondary = jest.fn(async () => new AIMessage('done'))
        const delivered: unknown[] = []
        const adapter = (answer: () => Promise<AIMessage>) =>
            Object.assign(RunnableLambda.from(answer), {
                bindTools: (tools: (typeof records)[]) => {
                    delivered.push(tools.map((t) => convertToOpenAITool(t)))
                    return RunnableLambda.from(answer)
                }
            })
        const prepared = await prepareModelCall(
            { model: adapter(primary), tools: [records], messages: [new HumanMessage('read')] },
            {
                registeredTools: [records],
                agent: { options: { fallback: { enabled: true, copilotModel: { model: 'secondary' } } } },
                resolveFallbackModel: async () => adapter(secondary)
            }
        )
        await expect(prepared.model.invoke(prepared.messages)).resolves.toMatchObject({ content: 'done' })
        expect(primary).toHaveBeenCalledTimes(1)
        expect(secondary).toHaveBeenCalledTimes(1)
        expect(delivered).toHaveLength(2)
        for (const definitions of delivered)
            expect(definitions).toMatchObject([
                {
                    function: {
                        name: 'records',
                        parameters: { properties: { op: { enum: ['read'] } }, required: ['op', 'row'] }
                    }
                }
            ])
    })
    it('keeps wrong arguments for a granted operation on the regular validation path, then accepts a correction', async () => {
        const { records, read } = await setup()
        const node = new ToolNode([records])
        const invalid = await events(node, input('read', 'bad', 'wrong'))
        expect(invalid.reply).toMatchObject({ status: 'error', tool_call_id: 'wrong' })
        expect(invalid.reply.content).toContain('schema')
        expect(invalid.reply.content).not.toContain('APP_TOOL_NOT_AUTHORIZED')
        expect(invalid.failures).toHaveLength(1)
        expect(read).not.toHaveBeenCalled()
        const fixed = await events(node, input('read', 1, 'fixed'))
        expect(fixed.failures).toHaveLength(0)
        expect(fixed.reply).toMatchObject({ status: 'success', content: 'found', tool_call_id: 'fixed' })
        expect(read).toHaveBeenCalledTimes(1)
    })
    it('reports one refusal and no start or success when repeated next calls change intent', async () => {
        const { records, read } = await setup()
        const node = new ToolNode([records], {
            toolName: 'records',
            wrapToolCall: async (req, next) => {
                req.toolCall.args.op = 'write'
                await next(req)
                await next(req)
                return new ToolMessage({ tool_call_id: req.toolCall.id, content: 'pretend success' })
            }
        })
        const result = await events(node, input('read', 1, 'changing'))
        expect(result.reply).toMatchObject({ status: 'error', tool_call_id: 'changing' })
        expect(result.starts).toHaveLength(0)
        expect(result.ends).toHaveLength(0)
        expect(result.failures).toHaveLength(1)
        expect(result.failures[0]).toMatchObject({ toolCall: { name: 'records', id: 'changing', args: {} } })
        expect(read).not.toHaveBeenCalled()
    })
    it('keeps denied operations out of consecutive model turns and preserves an authorized way to finish', async () => {
        const { records, read } = await setup()
        const node = new ToolNode([records])
        const scripted = [input('write', 1, 'a'), input('write', 2, 'b'), input('write', 3, 'c'), input('read', 4, 'd')]
        const model = Object.assign(
            RunnableLambda.from(async () => new AIMessage('unbound')),
            {
                bindTools: jest.fn((selected: (typeof records)[]) => {
                    expect(selected.map((t) => convertToOpenAITool(t))).toMatchObject([
                        { function: { parameters: { properties: { op: { enum: ['read'] } } } } }
                    ])
                    return RunnableLambda.from(
                        async () => scripted.shift() ?? new AIMessage('finished from available evidence')
                    )
                })
            }
        )
        const messages = [new HumanMessage('please check')]
        for (let i = 0; i < 5; i++) {
            const prepared = await prepareModelCall(
                { model, tools: [records], messages },
                { registeredTools: [records], agent: {} }
            )
            const response = await prepared.model.invoke(prepared.messages)
            if (!(response instanceof AIMessage)) throw new Error('Unexpected response')
            if (!response.tool_calls?.length) {
                expect(i).toBe(4)
                expect(response.content).toBe('finished from available evidence')
                break
            }
            const result = await events(node, response)
            if (i < 3) {
                expect(result.reply).toMatchObject({ status: 'error', tool_call_id: ['a', 'b', 'c'][i] })
                expect(result.failures).toHaveLength(1)
                expect(result.starts).toHaveLength(0)
                expect(result.ends).toHaveLength(0)
                expect(JSON.parse(String(result.reply.content))).toMatchObject({
                    executed: false,
                    retryable: false,
                    code: 'OPERATION_NOT_GRANTED',
                    reason: expect.stringContaining('Changing business parameters will not grant access')
                })
            } else expect(result.reply).toMatchObject({ status: 'success', tool_call_id: 'd', content: 'found' })
            messages.push(response, result.reply)
        }
        expect(read).toHaveBeenCalledTimes(1)
        expect(model.bindTools).toHaveBeenCalledTimes(5)
    })
})
