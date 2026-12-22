import { WorkerSummariesHandler } from './queries/handlers/worker-summaries.handler'
import { WorkerSummariesQuery } from './queries/worker-progress.query'
import { InvocationActivityState, InvocationActivityItem } from '../../agent-invocation/activity/activity.entity'
import { AgentInvocationEntity } from '../../agent-invocation/invocation.entity'
import {
    createInputGraphFixture,
    config,
    agentChannel,
    input,
    toolName
} from '../commands/handlers/subgraph-input.test-fixture'
import { isolatedLocalCandidate } from './local-migration'
import { Subscriber } from 'rxjs'
import { Command, interrupt } from '@langchain/langgraph'
import { AIMessage, HumanMessage, ToolMessage, isToolMessage } from '@langchain/core/messages'
import { tool } from '@langchain/core/tools'
import { z } from 'zod'
import { ToolsetGetToolsCommand } from '../../xpert-toolset/commands/index'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { AgentRuntimeRegistry, BUILTIN_GLOBAL_SCOPE, RequestContext } from '@xpert-ai/plugin-sdk'
import { AgentInvocationRuntime } from '../../agent-invocation/invocation-runtime'
import { MemoryInvocationStore } from '../../agent-invocation/invocation-test-store'
import { NativeAgentRuntimeStrategy } from '../../agent-invocation/native-agent.strategy'
import { VolumeHandle } from '../../shared/volume/volume'
import type { XpertWorkAreaResolver } from '../../shared/volume/work-area'
import type { ExecutionCancelService } from '../../execution-control/execution-cancel.service'
import { WorkerProgressHandler } from './queries/handlers/worker-progress.handler'
import { environment } from '@xpert-ai/server-config'
import { executionActivityBatchSchema } from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import { RunBackgroundWorkerHandler } from './commands/handlers/background-worker.handler'
import { RunBackgroundWorkerCommand } from './commands/index'
import { BACKGROUND_PROVIDER, BackgroundWorkerStrategy } from './background-strategy'
import { runtimeObservationEvent } from '../../handoff/runtime-messaging/runtime-message-outbox'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { AgentRuntimeInbox } from '../../handoff/runtime-messaging/runtime-message.entity'
import { WorkerReplyQuery, WorkerProgressQuery } from './queries/index'
import { WorkerReplyHandler, resultMessages } from './queries/handlers/worker-reply.handler'
import { WorkerAdmission, openJob } from './worker-admission'
import { WorkerRunner } from './worker-runner'
import { DynamicSubagentsMiddleware } from './dynamic-subagents.middleware'
import { captureSeed, finalResult, initialState, resolveTask, seedSchema, settingsSchema } from './worker-context'
import { SPAWN } from './worker-host'
import type { IXpertAgent } from '@xpert-ai/contracts'

describe('dynamic workers on the compiled Assistant graph', () => {
    let dir: string
    const key = environment.secretsEncryptionKey
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'dynamic-worker-'))
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
    })
    afterEach(async () => {
        environment.secretsEncryptionKey = key
        jest.restoreAllMocks()
        await rm(dir, { recursive: true, force: true })
    })
    function fixture(background = false, isolation?: string, settings?: object) {
        const store = new MemoryInvocationStore()
        const registry = new AgentRuntimeRegistry({} as DiscoveryService, new Reflector())
        registry.register('xpert', new NativeAgentRuntimeStrategy(), {
            kind: 'builtin',
            scopeKey: BUILTIN_GLOBAL_SCOPE
        })
        const runtime = new AgentInvocationRuntime(store, registry)
        registry.register(BACKGROUND_PROVIDER, new BackgroundWorkerStrategy(), {
            kind: 'builtin',
            scopeKey: BUILTIN_GLOBAL_SCOPE
        })
        const f = createInputGraphFixture({
            xpertId: background ? randomUUID() : undefined,
            localFollower: isolation === undefined ? undefined : { workspaceId: 'workspace' }
        })
        const volume = new VolumeHandle(
            { tenantId: 'tenant', catalog: 'xperts', xpertId: 'xpert-1' },
            dir,
            dir,
            '/files'
        )
        const controls = { attach: jest.fn(), check: jest.fn(), register: jest.fn(), unregister: jest.fn() }
        const queries = f.queryBus as unknown as QueryBus
        const runner = new WorkerRunner(
            f.commandBus as unknown as CommandBus,
            queries,
            controls as unknown as ExecutionCancelService,
            {
                resolve: async () => ({ volume, workspaceRoot: dir, defaultPath: { relativePath: '' } })
            } as unknown as XpertWorkAreaResolver
        )
        const middleware = new DynamicSubagentsMiddleware(
            runtime,
            runner,
            queries,
            new WorkerAdmission(
                runtime,
                f.commandBus as unknown as CommandBus,
                controls as unknown as ExecutionCancelService
            )
        )
        f.addMiddleware(middleware, isolation ? { ...settings, isolatedFollowers: isolation } : settings)
        f.toolRun.mockResolvedValue('child-secret'.repeat(1000))
        f.model.mockImplementation(async (messages) => {
            const last = messages.at(-1)
            if (last.content === 'delegate')
                return new AIMessage({
                    content: '',
                    tool_calls: ['fork', 'task'].map((context) => ({
                        id: 'dispatch-' + context,
                        name: SPAWN,
                        args: { title: 'same', input: 'review-' + context, context }
                    }))
                })
            if (isToolMessage(last)) return new AIMessage(last.name === SPAWN ? 'done' : 'conclusion')
            return new AIMessage({ content: '', tool_calls: [{ id: 'worker-call', name: toolName, args: {} }] })
        })
        return { f, store, controls, runner, queries }
    }
    async function backgroundFixture(mode: 'fork' | 'task', approval = false, tools?: object) {
        environment.secretsEncryptionKey = '0123456789abcdef0123456789abcdef'
        const { f, store, controls, runner, queries } = fixture(true)
        const applied = jest.fn()
        if (approval)
            f.toolRun.mockImplementation(async () => {
                applied(interrupt('Confirm worker action'))
                return 'private'
            })
        f.model.mockImplementationOnce(
            async () =>
                new AIMessage({
                    content: '',
                    tool_calls: [
                        {
                            id: 'dispatch',
                            name: SPAWN,
                            args: {
                                context: mode,
                                returnMode: 'async',
                                input: 'review-' + mode,
                                ...(tools ? { tools } : {})
                            }
                        }
                    ]
                })
        )
        const graph = await f.compile({ isDraft: false, inputMessageId: 'message', conversationId: randomUUID() })
        const history = [new HumanMessage('dispatch-history')]
        const result = await graph.invoke(
            { ...input('delegate'), messages: history, [agentChannel]: { messages: history } },
            config
        )
        expect(f.requests).toHaveLength(2)
        expect(f.toolRun).not.toHaveBeenCalled()
        expect(store.rows.size).toBe(1)
        const [id] = store.rows.keys()
        const current = () => structuredClone(store.rows.get(id))
        const receipt = result.messages.filter(isToolMessage).map((m) => m.content)
        expect(receipt).toEqual([JSON.stringify({ status: 'accepted', invocationId: id })])
        expect(controls.attach).toHaveBeenCalledWith(id, 'execution-1', 'detached')
        const invocation = current().invocation
        expect(JSON.stringify(invocation)).not.toContain('dispatch-history')
        expect(JSON.stringify(openJob(id, invocation.handle.metadata.job)).includes('dispatch-history')).toBe(
            mode === 'fork'
        )
        const recorder = { append: jest.fn(async (input) => executionActivityBatchSchema.parse(input)) }
        const manager = { getRepository: () => ({ update: jest.fn() }) }
        const updates = jest.fn()
        const database = {
            transaction: async (work) => work(manager),
            getRepository: () => ({ findOneBy: async (where) => (where.id ? current() : {}), update: updates })
        }
        const tasks = {
            execution: async (key) => ({ id: key, currentExecutionId: key }),
            desired: async () => 'running',
            find: jest.fn(),
            receipt: jest.fn()
        }
        const access = {
            withReply: async (_id, _row, work) =>
                work({ invocation: current().invocation, dispatch: invocation.request.dispatch })
        }
        const worker = new RunBackgroundWorkerHandler(
            database as never,
            store,
            access as never,
            { tasks, end: jest.fn() } as never,
            runner,
            queries,
            null,
            { recorder: () => recorder } as never
        )
        const execute = () => worker.execute(new RunBackgroundWorkerCommand(id, 'lease'))
        async function notification() {
            const event = runtimeObservationEvent(current().invocation)
            const executionId = randomUUID()
            const inbox = {
                id: randomUUID(),
                phase: 'started',
                event,
                invocationId: id,
                claim: {
                    invocationId: id,
                    resultRevision: event.revision,
                    recipient: invocation.request.dispatch.replyTo,
                    consumer: { type: 'follow_up', executionId }
                }
            }
            const execution = {
                id: executionId,
                metadata: { runtimeContinuation: { inboxId: inbox.id } },
                createdById: 'user',
                ...invocation.request.dispatch.replyTo,
                type: 'agent'
            }
            const db = {
                manager: {
                    findOneBy: async (target) =>
                        target === XpertAgentExecution ? execution : target === AgentRuntimeInbox ? inbox : current()
                }
            }
            const reader = new WorkerReplyHandler(db as never, access as never, store, tasks as never)
            const query = f.queryBus.execute.getMockImplementation()
            f.queryBus.execute.mockImplementation(async (q) =>
                q instanceof WorkerReplyQuery ? (reader.execute(q) as never) : query(q)
            )
            const next = await f.compile({
                execution: { id: executionId },
                conversationId: invocation.scope.conversationId,
                isDraft: false,
                inputMessageId: inbox.id
            })
            const cfg = { ...config, configurable: { ...config.configurable, executionId } }
            return { next, cfg, inbox, reader }
        }
        return { execute, current, store, id, f, recorder, applied, notification, tasks, updates }
    }
    it.each([
        [{ toolMode: 'none' }, { mode: 'inherit' }],
        [
            { toolMode: 'allowlist', allowedTools: 'other' },
            { mode: 'allowlist', names: [toolName] }
        ],
        [{ toolMode: 'allowlist', allowedTools: '' }, undefined],
        [{}, { mode: 'none' }]
    ] as const)('blocks unlisted calls at both model binding and execution for %j / %j', async (settings, tools) => {
        const { f } = fixture(false, undefined, settings)
        f.model.mockResolvedValueOnce(
            new AIMessage({
                content: '',
                tool_calls: [{ id: 'dispatch', name: SPAWN, args: { input: 'review', ...(tools ? { tools } : {}) } }]
            })
        )
        const graph = await f.compile()
        const result = await graph.invoke(input('delegate'), config)
        // The fixture deliberately emits test_operation even when no tools are bound.
        expect(f.toolRun).not.toHaveBeenCalled()
        expect(f.requests).toHaveLength(4)
        expect(f.bindTools).toHaveBeenCalledTimes(2)
        for (const [bound] of f.bindTools.mock.calls) {
            expect(bound).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ name: toolName }),
                    expect.objectContaining({ name: SPAWN })
                ])
            )
        }
        expect(result.messages.filter(isToolMessage).map((m) => m.content)).toEqual(['conclusion'])
    })
    it('intersects toolsets, disabled user preferences and middleware permissions without changing parent bindings', async () => {
        const { f } = fixture(false, undefined, { toolMode: 'allowlist', allowedTools: 'read,disabled' })
        const read = jest.fn(async () => 'permitted')
        const denied = jest.fn(async () => 'must not run')
        const execute = f.commandBus.execute.getMockImplementation()
        f.commandBus.execute.mockImplementation(async (command) => {
            if (!(command instanceof ToolsetGetToolsCommand)) return execute(command)
            return [
                {
                    providerName: 'files',
                    getName: () => 'files',
                    getId: () => 'files',
                    getVariables: () => [],
                    getToolTitle: (name: string) => ({ en_US: name }),
                    close: async () => undefined,
                    initTools: () =>
                        ['read', 'write', 'disabled'].map((name) =>
                            tool(name === 'read' ? read : denied, { name, description: name, schema: z.object({}) })
                        )
                }
            ]
        })
        f.model
            .mockResolvedValueOnce(
                new AIMessage({
                    content: '',
                    tool_calls: [
                        {
                            id: 'dispatch',
                            name: SPAWN,
                            args: {
                                input: 'review',
                                tools: { mode: 'allowlist', names: ['write', 'read', 'disabled', toolName] }
                            }
                        }
                    ]
                })
            )
            .mockResolvedValueOnce(
                new AIMessage({
                    content: '',
                    tool_calls: ['read', 'write', 'disabled', toolName].map((name) => ({
                        id: 'attempt-' + name,
                        name,
                        args: {}
                    }))
                })
            )
        const graph = await f.compile({
            toolPreferences: {
                version: 1,
                toolsets: { files: { toolsetName: 'files', disabledTools: ['disabled'] } }
            }
        })
        await graph.invoke(input('delegate'), config)
        expect(read).toHaveBeenCalledTimes(1)
        expect(denied).not.toHaveBeenCalled()
        expect(f.toolRun).not.toHaveBeenCalled()
        const bindings = f.bindTools.mock.calls.map(([items]) => items)
        expect(bindings[0]).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ name: 'write' }),
                expect.objectContaining({ name: toolName })
            ])
        )
        expect(bindings.at(-1)).toEqual(bindings[0])
        expect(bindings[1]).toEqual([expect.objectContaining({ name: 'read' })])
    })
    it('keeps per-dispatch tool policies separate for concurrent children', async () => {
        const { f } = fixture(false, undefined, { toolMode: 'allowlist', allowedTools: 'other, ' + toolName })
        f.model.mockResolvedValueOnce(
            new AIMessage({
                content: '',
                tool_calls: [
                    {
                        id: 'one',
                        name: SPAWN,
                        args: { input: 'review', tools: { mode: 'allowlist', names: [toolName, SPAWN] } }
                    },
                    { id: 'two', name: SPAWN, args: { input: 'review', context: 'task', tools: { mode: 'none' } } }
                ]
            })
        )
        const graph = await f.compile()
        const result = await graph.invoke(input('delegate'), config)
        expect(f.toolRun).toHaveBeenCalledTimes(1)
        expect(result.messages.filter(isToolMessage).map((m) => m.content)).toEqual(['conclusion', 'conclusion'])
        const childBindings = f.bindTools.mock.calls.slice(1, -1)
        expect(childBindings).toHaveLength(2)
        for (const [bound] of childBindings) expect(bound).toEqual([expect.objectContaining({ name: toolName })])
    })
    it('keeps a no-tools policy when a detached job is reopened and redelivered', async () => {
        const { current, id, execute, f } = await backgroundFixture('task', false, { mode: 'none' })
        const job = openJob(id, current().invocation.handle.metadata.job)
        expect(job.task).toMatchObject({ toolNames: [] })
        await execute()
        await execute()
        expect(current().invocation).toMatchObject({ status: 'succeeded', result: { text: 'conclusion' } })
        expect(f.toolRun).not.toHaveBeenCalled()
        expect(f.bindTools).toHaveBeenCalledTimes(2)
    })
    it.each(['fork', 'task'] as const)(
        'executes a durable %s job after the caller ends and never repeats it on redelivery',
        async (mode) => {
            const { execute, current, id, f, recorder } = await backgroundFixture(mode)
            await execute()
            expect(current().invocation).toMatchObject({
                status: 'succeeded',
                result: { text: 'conclusion' },
                handle: { sessionId: id, runId: id }
            })
            expect(current().invocation.handle.metadata).toBeUndefined()
            await execute()
            expect(f.toolRun).toHaveBeenCalledTimes(1)
            expect(f.requests).toHaveLength(4)
            expect(f.requests[2].some((m) => m.content === 'dispatch-history')).toBe(mode === 'fork')
            for (const request of f.requests.slice(2)) {
                expect(String(request[0].content).includes('already delegated')).toBe(mode === 'fork')
                const assignment = request.find((m) => m.id?.startsWith(`input:${id}:`))
                expect(assignment?.content).toBe(mode === 'fork' ? '[Delegated task]\nreview-fork' : 'review-task')
            }
            const items = recorder.append.mock.calls.flatMap(([batch]) => batch.items)
            expect(items.map((i) => i.content.kind)).toEqual(['tool', 'tool', 'message'])
            expect(JSON.stringify(items)).not.toContain('child-secret')
            const [call, answer] = resultMessages(id, current().invocation.result.text)
            expect(call).toMatchObject({
                content: '',
                tool_calls: [{ name: 'read_agent_result', id: expect.not.stringMatching(/^dispatch$/) }]
            })
            expect(answer).toMatchObject({ content: 'conclusion', tool_call_id: call.id })
        }
    )
    it('leaves output, side effect, routing, nested and interrupt dependencies on the original compiler', () => {
        const parent = { key: 'main', team: { id: 'team', workspaceId: 'ws', agentConfig: {} } } as IXpertAgent
        const child = { key: 'helper', teamId: 'team' } as IXpertAgent
        const link = { type: 'agent' as const, key: 'link', from: 'main', to: 'helper' }
        const graph = { nodes: [], connections: [link] }
        expect(isolatedLocalCandidate(parent, child, 'helper', graph)).toBe(true)
        for (const candidate of [
            { ...child, parameters: [{}] },
            { ...child, options: { memories: [{}] } },
            { ...child, outputVariables: [{}] },
            { ...child, followers: [{}] },
            { ...child, teamId: 'other' },
            { ...child, options: { structuredOutputMethod: 'jsonMode' } }
        ])
            expect(isolatedLocalCandidate(parent, candidate as IXpertAgent, 'helper', graph)).toBe(false)
        expect(
            isolatedLocalCandidate(parent, child, 'helper', {
                ...graph,
                connections: [link, { ...link, type: 'edge', from: 'helper', to: 'next' }]
            })
        ).toBe(false)
        parent.team.agentConfig.interruptBefore = ['helper']
        expect(isolatedLocalCandidate(parent, child, 'helper', graph)).toBe(false)
    })
    it('applies the Assistant tool ceiling to an opted-in local worker without changing its arguments', async () => {
        const { f, store } = fixture(false, 'buyer', { toolMode: 'none' })
        f.model.mockResolvedValueOnce(
            new AIMessage({
                content: '',
                tool_calls: [{ id: 'original', name: 'buyer', args: { input: 'Check quote' } }]
            })
        )
        const graph = await f.compile({ subscriber: new Subscriber<MessageEvent>() })
        const result = await graph.invoke(input('delegate'), config)
        expect(store.rows.size).toBe(1)
        expect(f.toolRun).not.toHaveBeenCalled()
        expect(result.messages.filter(isToolMessage)).toMatchObject([
            { tool_call_id: 'original', content: 'conclusion' }
        ])
    })
    it.each(['buyer', 'other', ''])(
        'only migrates an opted-in local tool (%s) and retains its original call ID',
        async (isolation) => {
            const { f, store } = fixture(false, isolation)
            f.model.mockImplementation(async (messages) => {
                const last = messages.at(-1)
                if (isToolMessage(last)) return new AIMessage('done')
                if (last.content === 'Check quote') return new AIMessage('checked')
                return new AIMessage({
                    content: '',
                    tool_calls: [{ id: 'original', name: 'buyer', args: { input: 'Check quote' } }]
                })
            })
            const graph = await f.compile({ subscriber: new Subscriber<MessageEvent>() })
            const result = await graph.invoke(input('delegate'), config)
            expect(result.messages.filter(isToolMessage)).toMatchObject([
                { tool_call_id: 'original', content: 'checked' }
            ])
            expect(store.rows.size).toBe(isolation === 'buyer' ? 1 : 0)
            if (isolation === 'buyer') {
                expect(f.requests[1].map((m) => m.content)).not.toContain('delegate')
                expect([...store.rows.values()][0].invocation.request.input.parameters).toMatchObject({
                    context: 'task',
                    returnMode: 'sync'
                })
                expect(result.buyer?.messages?.length ?? 0).toBe(0)
            }
        }
    )
    it('returns mixed synchronous results and asynchronous receipts from the same dispatch boundary', async () => {
        environment.secretsEncryptionKey = '0123456789abcdef0123456789abcdef'
        const { f, store } = fixture(true)
        f.model.mockImplementationOnce(
            async () =>
                new AIMessage({
                    content: '',
                    tool_calls: ['sync', 'async'].map((returnMode) => ({
                        name: SPAWN,
                        id: returnMode,
                        args: { input: 'do-' + returnMode, context: 'fork', returnMode }
                    }))
                })
        )
        const graph = await f.compile({ isDraft: false, inputMessageId: 'mixed', conversationId: randomUUID() })
        const result = await graph.invoke(input('delegate'), config)
        const messages = result.messages.filter(isToolMessage)
        expect(messages).toHaveLength(2)
        expect(messages.find((m) => m.tool_call_id === 'sync').content).toBe('conclusion')
        const job = [...store.rows.values()].find((row) => row.invocation.request.dispatch).invocation
        expect(messages.find((m) => m.tool_call_id === 'async').content).toBe(
            JSON.stringify({ status: 'accepted', invocationId: job.id })
        )
        expect(openJob(job.id, job.handle.metadata.job).seed.history.map((m) => m.content)).toEqual(['delegate'])
        expect(f.toolRun).toHaveBeenCalledTimes(1)
    })
    it('reads a scoped worker batch and redacts private and expired activity on every discovery read', async () => {
        const { execute, current, id } = await backgroundFixture('task')
        await execute()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        const stamp = new Date()
        const stored = { ...current(), id }
        const query = new WorkerSummariesQuery([id], config.configurable.thread_id, false)
        const claim = {
            invocationId: id,
            resultRevision: stored.invocation.revision,
            recipient: { threadId: query.threadId },
            consumer: { type: 'follow_up', executionId: 'continuation' }
        }
        const inbox = { invocationId: id, state: 'processed', phase: 'started', claim }
        const data = new Map<unknown, unknown[]>([
            [AgentInvocationEntity, [stored]],
            [AgentRuntimeInbox, [inbox]],
            [InvocationActivityState, [{ id, seq: 7 }]],
            [
                InvocationActivityItem,
                [
                    {
                        invocationId: id,
                        seq: 7,
                        createdAt: stamp,
                        item: { id: 'reply', content: { kind: 'message', text: 'private answer' } }
                    }
                ]
            ]
        ])
        const inspect = jest.fn()
        const db = { getRepository: (entity: unknown) => ({ find: async () => data.get(entity) ?? [] }) }
        const handler = new WorkerSummariesHandler(db as never, { inspect } as never)
        expect((await handler.execute({ ...query, threadId: 'other' })).size).toBe(0)
        expect(inspect).not.toHaveBeenCalled()
        expect((await handler.execute(query)).get(id)).toMatchObject({
            notification: 'received',
            continuationExecutionId: 'continuation',
            transcriptVersion: 8,
            lastActivity: { preview: 'private answer' }
        })
        expect((await handler.execute({ ...query, restricted: true })).get(id).lastActivity).toBeUndefined()
        data.set(InvocationActivityState, [{ id, seq: 7, expired: true }])
        expect((await handler.execute(query)).get(id).lastActivity).toBeUndefined()
        expect(inspect).toHaveBeenCalledTimes(3)
        for (const row of [
            { ...inbox, claim: null },
            { ...inbox, phase: 'reserved' },
            { ...inbox, state: 'blocked' },
            { ...inbox, claim: { ...claim, consumer: { type: 'wait', executionId: 'parent' } } },
            { ...inbox, claim: { ...claim, recipient: { threadId: 'different' } } },
            { ...inbox, claim: { ...claim, invocationId: 'another' } },
            { ...inbox, claim: { ...claim, resultRevision: claim.resultRevision + 1 } }
        ]) {
            data.set(AgentRuntimeInbox, [row])
            expect((await handler.execute(query)).get(id).continuationExecutionId).toBeUndefined()
        }
    })
    it('keeps delivery independent of success and strips private details from restricted activity', async () => {
        const { execute, current, id } = await backgroundFixture('task')
        await execute()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        const db = {
            getRepository: (target) => ({
                findOneBy: async () => (target === AgentRuntimeInbox ? { state: 'blocked' } : current())
            })
        }
        const activity = {
            page: async () => ({
                items: [
                    {
                        id: 'op',
                        firstSeq: 1,
                        content: { kind: 'tool', name: 'private', input: 'raw', status: 'succeeded' }
                    },
                    { id: 'answer', firstSeq: 2, content: { kind: 'message', text: 'answer' } }
                ],
                gaps: []
            })
        }
        const handler = new WorkerProgressHandler(db as never, { inspect: async (i) => i } as never, activity as never)
        expect(await handler.execute(new WorkerProgressQuery(id, 'wrong-thread', false))).toBeUndefined()
        const view = await handler.execute(new WorkerProgressQuery(id, config.configurable.thread_id, true))
        expect(view).toEqual({
            notification: 'blocked',
            incomplete: false,
            items: [{ kind: 'tool', id: 'op', name: 'Tool', status: 'succeeded' }]
        })
        expect(current().invocation.status).toBe('succeeded')
    })
    it('reads only the terminal result into a newly claimed parent turn with its own pair', async () => {
        const { execute, notification, f } = await backgroundFixture('fork')
        await execute()
        const { next, cfg } = await notification()
        await next.invoke(input('finished'), cfg)
        const supplied = f.requests.at(-1)
        expect(supplied.filter(isToolMessage).map((m) => m.name)).toEqual([SPAWN, 'read_agent_result'])
        expect(supplied.at(-1).content).toBe('conclusion')
        expect(JSON.stringify(supplied)).not.toContain('child-secret')
    })
    it.each([undefined, { mode: 'allowlist', names: [toolName] }])(
        'resumes the approved worker exactly once with policy %j',
        async (tools) => {
            const { execute, notification, current, applied } = await backgroundFixture('task', true, tools)
            await execute()
            expect(current().invocation).toMatchObject({ status: 'waiting' })
            const { next, cfg } = await notification()
            const pending = await next.invoke(input('confirm'), cfg)
            expect(pending.__interrupt__?.[0].value).toBe('Confirm worker action')
            expect(applied).not.toHaveBeenCalled()
            await next.invoke(new Command({ resume: 'approved' }), cfg)
            expect(current().invocation.status).toBe('running')
            await execute()
            expect(current().invocation).toMatchObject({ status: 'succeeded', result: { text: 'conclusion' } })
            expect(applied).toHaveBeenCalledTimes(1)
            expect(applied).toHaveBeenCalledWith('approved')
        }
    )
    it('keeps a paused job scheduled and waits for parent resume', async () => {
        const { execute, current, tasks, updates, f } = await backgroundFixture('task')
        const intent = jest.spyOn(tasks, 'desired').mockResolvedValue('paused')
        await execute()
        expect(updates).toHaveBeenCalledTimes(1)
        expect(updates.mock.calls[0][1]).toMatchObject({
            nextObservationAt: expect.any(Date),
            observationError: 'paused'
        })
        expect(f.toolRun).not.toHaveBeenCalled()
        intent.mockResolvedValue('running')
        await execute()
        expect(current().invocation.status).toBe('succeeded')
    })
    it('cancels queued work on explicit parent termination with a scoped receipt', async () => {
        const { execute, current, tasks, id, f } = await backgroundFixture('fork')
        jest.spyOn(tasks, 'desired').mockResolvedValue('terminated')
        await execute()
        expect(current().invocation).toMatchObject({
            status: 'cancelled',
            controlEvidence: { source: 'provider', state: 'settled', runId: id }
        })
        expect(f.toolRun).not.toHaveBeenCalled()
    })
    it('never repeats a side effect when the process died after launch without a completed checkpoint', async () => {
        const { execute, current, store, id, f } = await backgroundFixture('task')
        const row = current()
        row.invocation.handle.metadata.phase = 'executing'
        store.rows.set(id, row)
        await execute()
        expect(current().invocation.status).toEqual('unknown')
        expect(f.toolRun).not.toHaveBeenCalled()
    })
    it('keeps the next parent request constant as worker tool output grows', async () => {
        const observations = []
        for (const repeats of [1, 1000]) {
            const { f, store } = fixture()
            f.toolRun.mockResolvedValue('child-secret'.repeat(repeats))
            const graph = await f.compile()
            const result = await graph.invoke(input('delegate'), config)
            const payload = (request: (typeof f.requests)[number]) =>
                JSON.stringify(
                    request.map((m) => ({
                        role: m.getType(),
                        content: m.content,
                        calls: m instanceof AIMessage ? m.tool_calls : undefined,
                        ...(isToolMessage(m) ? { name: m.name, callId: m.tool_call_id } : {})
                    }))
                )
            const parent = payload(f.requests.at(-1))
            const children = f.requests
                .filter((ms) => ms.some((m) => isToolMessage(m) && m.name === toolName))
                .map(payload)
            const checkpointBytes = await Promise.all(
                [...store.rows.keys()].map(async (id) => {
                    const tuple = await f.saver.getTuple({
                        configurable: { thread_id: config.configurable.thread_id, checkpoint_ns: 'fork_' + id }
                    })
                    return Buffer.byteLength(JSON.stringify(tuple.checkpoint.channel_values))
                })
            )
            expect(children).toHaveLength(2)
            expect(parent).not.toContain('child-secret')
            expect(JSON.stringify(result.messages)).not.toContain('child-secret')
            observations.push({
                parent,
                children,
                checkpointBytes,
                bytes: Buffer.byteLength(JSON.stringify(result.messages))
            })
        }
        expect(observations[0].parent).toBe(observations[1].parent)
        expect(observations[1].checkpointBytes[0]).toBeGreaterThan(observations[0].checkpointBytes[0])
        if (process.env.XPERT_WORKER_TEST_EVIDENCE === '1')
            console.log('worker_request_measurement ' + JSON.stringify(observations))
    })
    it('separates the parent dispatch instruction from the worker task only at the model boundary', async () => {
        const { f, store } = fixture()
        const dispatch = '请调用一次 spawn_agent，不要自行代答，只转述结果。'
        const task = '只根据上轮用户消息返回代号。'
        const history = [new HumanMessage('本轮代号为松塔-4731。只回复就绪。'), new AIMessage('就绪')]
        f.model
            .mockResolvedValueOnce(
                new AIMessage({
                    content: '',
                    tool_calls: [{ name: SPAWN, id: 'dispatch', args: { context: 'fork', input: task } }]
                })
            )
            .mockResolvedValueOnce(new AIMessage('松塔-4731'))
            .mockResolvedValueOnce(new AIMessage('松塔-4731'))
        const graph = await f.compile()
        const output = await graph.invoke(
            { ...input(dispatch), messages: history, [agentChannel]: { messages: history } },
            config
        )
        const [parent, child, resumed] = f.requests
        expect(child[0].getType()).toBe('system')
        expect(child[0].content).toContain('already delegated')
        expect(child[0].content).not.toContain(task)
        expect(child.slice(1, -1).map((m) => m.content)).toEqual(parent.slice(1).map((m) => m.content))
        expect(child.at(-1)).toMatchObject({ content: '[Delegated task]\n' + task })
        expect(resumed[0].content).toBe(parent[0].content)
        expect(resumed.at(-1)).toMatchObject({ tool_call_id: 'dispatch', content: '松塔-4731' })
        expect(JSON.stringify(output.messages)).not.toContain('[Delegated task]')
        const [id] = store.rows.keys()
        const saved = await f.saver.getTuple({
            configurable: { thread_id: config.configurable.thread_id, checkpoint_ns: 'fork_' + id }
        })
        expect(saved.checkpoint.channel_values.messages).toEqual([
            ...history.map((m) => expect.objectContaining({ content: m.content })),
            expect.objectContaining({ content: dispatch }),
            expect.objectContaining({ content: task, id: child.at(-1).id }),
            expect.objectContaining({ content: '松塔-4731' })
        ])
    })
    it('isolates same-name parallel calls, delivers only one answer per ID and never replays the parent input', async () => {
        const { f, store, controls } = fixture()
        const graph = await f.compile()
        const history = [new HumanMessage('history'), new AIMessage('old result')]
        const result = await graph.invoke(
            {
                ...input('delegate'),
                messages: history,
                [agentChannel]: { messages: history, summary: 'earlier context' }
            },
            config
        )
        const requests = f.requests.map((ms) => ms.map((m) => String(m.content)).join('|'))
        const fork = requests.filter((s) => s.includes('review-fork')),
            task = requests.filter((s) => s.includes('review-task'))
        expect(fork).toHaveLength(2)
        expect(task).toHaveLength(2)
        expect(fork[0]).toContain('history|old result|delegate|[Delegated task]\nreview-fork')
        expect(fork[0].split('earlier context')).toHaveLength(2)
        expect(task.join()).not.toMatch(/earlier context|history|delegate|review-fork/)
        expect(fork[1]).toContain('child-secret')
        expect(task[1]).toContain('child-secret')
        expect(requests.at(-1)).not.toMatch(/child-secret|review-task|review-fork/)
        expect(
            result.messages
                .filter(isToolMessage)
                .map((m) => [m.tool_call_id, m.content])
                .sort()
        ).toEqual([
            ['dispatch-fork', 'conclusion'],
            ['dispatch-task', 'conclusion']
        ])
        expect(store.rows.size).toBe(2)
        expect(controls.unregister).toHaveBeenCalledTimes(2)
        for (const [id, { invocation }] of store.rows) {
            expect(invocation.status).toBe('succeeded')
            expect(invocation.request.dispatch).toBeUndefined()
            const saved = await f.saver.getTuple({
                configurable: { thread_id: config.configurable.thread_id, checkpoint_ns: 'fork_' + id }
            })
            expect(saved?.checkpoint.channel_values.messages).toBeDefined()
        }
    })
    it('resumes approval at the worker checkpoint after recompiling the parent', async () => {
        const { f, store } = fixture()
        f.model.mockImplementationOnce(
            async () =>
                new AIMessage({ content: '', tool_calls: [{ id: 'one', name: SPAWN, args: { input: 'review-fork' } }] })
        )
        const applied = jest.fn()
        f.toolRun.mockImplementation(async () => {
            const approval = interrupt('Approve worker operation')
            applied(approval)
            return 'private'
        })
        const graph = await f.compile()
        await graph.invoke(input('delegate'), config)
        expect(applied).not.toHaveBeenCalled()
        expect([...store.rows.values()][0].invocation.status).toBe('waiting')
        const result = await (await f.compile()).invoke(new Command({ resume: 'approved' }), config)
        expect(applied).toHaveBeenCalledTimes(1)
        expect(applied).toHaveBeenCalledWith('approved')
        expect(result.messages.filter(isToolMessage).map((m) => m.content)).toEqual(['conclusion'])
        expect(store.rows.size).toBe(1)
    })
    it('keeps earlier tool pairs, strips private metadata, and excludes the entire active batch', () => {
        const agent = { key: 'agent-1' } as IXpertAgent
        const messages = [
            new HumanMessage('request'),
            new AIMessage({
                content: '',
                tool_calls: [
                    {
                        id: 'prior',
                        name: 'search',
                        args: { query: 'q', nested: { access_token: 'private credential' } }
                    }
                ],
                additional_kwargs: { reasoning_content: 'private' }
            }),
            new ToolMessage({ content: 'found', tool_call_id: 'prior' }),
            new AIMessage({
                content: '',
                tool_calls: [
                    { id: 'one', name: SPAWN, args: {} },
                    { id: 'two', name: SPAWN, args: {} }
                ]
            }),
            new ToolMessage({ content: 'partial', tool_call_id: 'one' })
        ]
        const state = { ...input('root'), [agentChannel]: { messages }, messages: [new HumanMessage('global')] }
        const seed = captureSeed(state, agent, 'two', 'fork')
        expect(seed.history.map((row) => row.role)).toEqual(['human', 'ai', 'tool'])
        expect(JSON.stringify(seed)).not.toMatch(/global|private|partial|spawn_agent/)
        expect(() => captureSeed(state, { ...agent, options: { historyVariable: 'missing' } }, 'two', 'fork')).toThrow(
            'boundary'
        )
    })
    it.each(['task', 'fork'] as const)('keeps plan mode and approval local to the parent in %s mode', (context) => {
        const agent = { key: 'agent-1' } as IXpertAgent
        const messages = [
            new HumanMessage('request'),
            new AIMessage({ content: '', tool_calls: [{ id: 'call', name: SPAWN, args: {} }] })
        ]
        const parent = {
            ...input('root'),
            [agentChannel]: { messages },
            human: { input: 'root', planMode: true },
            planDecision: { decision: 'approved', turn: 'root', toolCallId: 'approval' }
        }
        const seed = captureSeed(parent, agent, 'call', context)
        expect(seed).not.toHaveProperty('planMode')
        expect(seed).not.toHaveProperty('planDecision')
        expect(seed.history).toHaveLength(context === 'fork' ? 1 : 0)
        const task = resolveTask(settingsSchema.parse({}), { input: 'child', context })
        const child = initialState(seedSchema.parse(JSON.parse(JSON.stringify(seed))), task, 'worker', 'id')
        expect(child.human).toEqual({ input: 'child' })
        expect(child).not.toHaveProperty('planMode')
        expect(child).not.toHaveProperty('planDecision')
    })

    it('never reuses an inherited answer or an unpaired tool round', () => {
        expect(() => finalResult([new AIMessage('former')], 'worker', 'key')).toThrow('no final')
        const agent = { key: 'agent-1' } as IXpertAgent
        const messages = [
            new ToolMessage({ content: 'orphan', tool_call_id: 'other' }),
            new AIMessage({ content: '', tool_calls: [{ name: SPAWN, id: 'id', args: {} }] })
        ]
        const state = { ...input('root'), [agentChannel]: { messages } }
        expect(() => captureSeed(state, agent, 'id', 'fork')).toThrow('boundary')
        expect(captureSeed(state, agent, 'id', 'task').history).toEqual([])
    })
    it('resolves the two settings independently and rejects conflicting locks', () => {
        const fixed = settingsSchema.parse({ context: 'task', lockContext: true })
        expect(resolveTask(fixed, { input: 'x', returnMode: 'async' })).toMatchObject({
            context: 'task',
            returnMode: 'async'
        })
        expect(() => resolveTask(fixed, { input: 'x', context: 'fork' })).toThrow('fixed context=task (requested fork)')
        const locked = settingsSchema.parse({ lockContext: true, lockReturnMode: true })
        expect(() => resolveTask(locked, { input: 'x', returnMode: 'async' })).toThrow(
            'fixed returnMode=sync (requested async)'
        )
        expect(() => resolveTask(locked, { input: 'x', context: 'task', returnMode: 'async' })).toThrow(
            /No sub-agent started.*context=fork \(requested task\).*returnMode=sync \(requested async\).*Do not retry/
        )
        expect(resolveTask(settingsSchema.parse({}), { input: 'x' })).toMatchObject({
            context: 'fork',
            returnMode: 'sync'
        })
    })
})
