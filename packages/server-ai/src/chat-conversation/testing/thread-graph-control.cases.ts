import type { TWorkflowGraphNode } from '../../shared/agent/workflow'
import { withRunWriter } from '../thread-run-writer'
import { currentTaskControl, currentTaskExecution, TaskControlStore, withTaskControl } from '@xpert-ai/server-core'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { I18nService } from 'nestjs-i18n'
import { of, Subscriber } from 'rxjs'
import { CreateWNIteratingHandler } from '../../xpert-agent/workflow/handlers/create-wn-iterating.handler'
import { CreateWNIteratingCommand } from '../../xpert-agent/workflow/create-wn-iterating.command'
import { XpertAgentSubgraphCommand } from '../../xpert-agent/commands/subgraph.command'
import { XpertAgentExecutionUpsertCommand } from '../../xpert-agent-execution/commands/upsert.command'
import { Test } from '@nestjs/testing'
import { DynamicTool } from '@langchain/core/tools'
import { RunnableLambda } from '@langchain/core/runnables'
import { Annotation, END, InMemoryStore, MemorySaver, START, StateGraph } from '@langchain/langgraph'
import { createClient, RedisClientType } from 'redis'
import { ExecutionCancelService } from '../../execution-control/execution-cancel.service'
import { executionToolReceipts } from '../../execution-control/adapters/execution-tool-receipts'
import { installThreadPauseGuards } from '../../shared/agent/thread-pause'
import { ExecutionControlStore } from '../../execution-control/execution-control.store'
import { ExecutionControl } from '../../execution-control/execution-control.entity'
import {
    channelName,
    WorkflowNodeTypeEnum,
    type IWFNIterating,
    type TXpertGraph,
    type TXpertTeamNode
} from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { ThreadRunControlService } from '../thread-run-control.service'
import { CopilotCheckpoint } from '../../copilot-checkpoint/copilot-checkpoint.entity'

interface GraphFixture {
    database: DataSource
    first: ThreadRunControlService
    second: ThreadRunControlService
    threadId: string
    executionId: string
    scope: { tenantId: string; organizationId: string }
}

/** Resolve each producer after the enclosing suite installs its fresh Thread and controllers. */
export function graphControlCases(current: () => GraphFixture) {
    const producerTest = (title: string, test: () => Promise<void>) =>
        it(title, () => {
            const { first, threadId, executionId } = current()
            return withRunWriter(first.captureWriter(threadId, executionId), test)
        })
    it('repairs a lost Redis notice and fences an old execution after a new run starts', async () => {
        const { database, first, second, threadId, executionId } = current()
        const redisUrl = process.env.XPERT_CONTROL_TEST_REDIS_URL
        if (!redisUrl) throw new Error('Set XPERT_CONTROL_TEST_REDIS_URL to an isolated test Redis')
        const redis = createClient({ url: redisUrl }) as RedisClientType
        await redis.connect()
        const store = new ExecutionControlStore(database, new TaskControlStore(database))
        const api = new ExecutionCancelService(redis, store)
        const worker = new ExecutionCancelService(
            redis,
            new ExecutionControlStore(database, new TaskControlStore(database))
        )
        const controller = new AbortController()
        worker.register(executionId, controller)
        await worker.onModuleInit()
        const publish = jest.spyOn(redis, 'publish').mockRejectedValueOnce(new Error('Injected lost notice'))
        try {
            await second.cancel(threadId, [executionId])
            await api.cancelExecutions([executionId])
            expect(controller.signal.aborted).toBe(false)
            await expect(second.start(threadId, randomUUID())).rejects.toThrow()
            await new Promise<void>((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error('Control delivery timed out')), 4000)
                controller.signal.addEventListener(
                    'abort',
                    () => {
                        clearTimeout(timeout)
                        resolve()
                    },
                    { once: true }
                )
            })
            expect(controller.signal.aborted).toBe(true)
            await first.finish(
                threadId,
                executionId,
                'interrupted',
                undefined,
                undefined,
                first.captureWriter(threadId, executionId)
            )
            await second.start(threadId, randomUUID())
            const tool = jest.fn(async () => 'must not run')
            const nodes = { tool: { runnable: RunnableLambda.from(tool) } }
            installThreadPauseGuards(nodes, () =>
                first.shouldPause(threadId, executionId, undefined, first.captureWriter(threadId, executionId))
            )
            await expect(nodes.tool.runnable.invoke('')).rejects.toThrow('Execution ownership ended')
            expect(tool).not.toHaveBeenCalled()
            // A new process registering after the original notice reads the same tombstone.
            const restarted = new ExecutionCancelService(
                redis,
                new ExecutionControlStore(database, new TaskControlStore(database))
            )
            const late = new AbortController()
            restarted.register(executionId, late)
            await restarted.check(executionId)
            expect(late.signal.aborted).toBe(true)
            await expect(first.start(threadId, executionId)).rejects.toThrow()
        } finally {
            publish.mockRestore()
            await worker.onModuleDestroy()
            await redis.quit()
        }
    })

    producerTest(
        'binds a registered child execution inside an invocation and restores the caller on exit',
        async () => {
            const { database, executionId, scope } = current()
            const store = new ExecutionControlStore(database, new TaskControlStore(database))
            const root = await store.tasks.execution(executionId)
            const invocation = await store.tasks.register({
                ...scope,
                kind: 'invocation',
                resourceId: randomUUID(),
                policy: 'attached',
                parent: { version: 2, targetId: root.id }
            })
            const caller = { version: 2 as const, targetId: invocation.id }
            await withTaskControl(caller, async () => {
                const child = randomUUID()
                await store.runAttached(child, executionId, async () => {
                    const task = await store.tasks.execution(child)
                    expect(task.parentId).toBe(invocation.id)
                    expect(currentTaskExecution()).toBe(child)
                    expect(currentTaskControl()?.targetId).toBe(task.id)
                    expect(await store.tasks.producer()).toEqual({ version: 2, targetId: task.id })
                })
                expect(currentTaskControl()).toEqual(caller)
                expect(currentTaskExecution()).toBeUndefined()
            })
        }
    )

    producerTest('keeps independent/shared roots and siblings alive when controlling an attached subtree', async () => {
        const { database, executionId } = current()
        const store = new ExecutionControlStore(database, new TaskControlStore(database))
        const child = randomUUID(),
            grandchild = randomUUID(),
            sibling = randomUUID()
        const detached = randomUUID(),
            shared = randomUUID()
        await store.attach(child, executionId, 'attached')
        await store.attach(grandchild, child, 'attached')
        await store.attach(sibling, executionId, 'attached')
        await store.attach(detached, executionId, 'detached')
        await store.attach(shared, executionId, 'shared')
        await store.terminate([child])
        expect(await store.isTerminated(grandchild)).toBe(true)
        expect(await store.isTerminated(sibling)).toBe(false)
        expect(await store.isTerminated(executionId)).toBe(false)
        await store.terminate([executionId])
        await expect(store.attach(randomUUID(), child, 'attached')).rejects.toThrow()
        await expect(store.admit(sibling, 'late-tool')).rejects.toThrow()
        for (const id of [detached, shared]) {
            expect(await store.isTerminated(id)).toBe(false)
            await store.admit(id, 'independent-tool')
            await store.settle(id, 'independent-tool')
        }
    })

    producerTest('does not mistake an aborted Runnable for a tool completion receipt', async () => {
        const { database, first, second, threadId, executionId } = current()
        const store = new ExecutionControlStore(database, new TaskControlStore(database))
        let release!: () => void
        let entered!: () => void
        const started = new Promise<void>((resolve) => {
            entered = resolve
        })
        const pending = new Promise<void>((resolve) => {
            release = resolve
        })
        const calls = jest.fn(async () => {
            entered()
            await pending
            return 'finished'
        })
        const tool = new DynamicTool({ name: 'slow', description: 'controlled test', func: calls })
        const controller = new AbortController()
        let actual!: Promise<unknown>
        const wrapper = RunnableLambda.from(async (_input, config) => {
            actual = tool.invoke('input', config)
            return actual
        })
        const running = wrapper.invoke('', {
            signal: controller.signal,
            callbacks: [executionToolReceipts(store, executionId)]
        })
        const aborted = expect(running).rejects.toThrow()
        await started
        await second.cancel(threadId, [executionId])
        controller.abort(new Error('terminate'))
        await aborted
        expect(
            await first.finish(
                threadId,
                executionId,
                'interrupted',
                undefined,
                undefined,
                first.captureWriter(threadId, executionId)
            )
        ).toBe('busy')
        await expect(second.start(threadId, randomUUID())).rejects.toThrow()
        await expect(second.requestPause(threadId, executionId)).rejects.toThrow()
        expect((await first.get(threadId)).state).toBe('terminating')
        release()
        await actual
        await second.reconcileRuns()
        expect(await first.get(threadId)).toBeNull()
        expect(calls).toHaveBeenCalledTimes(1)
        await expect(second.start(threadId, executionId)).rejects.toThrow()
        await second.start(threadId, randomUUID())
    })

    it('pauses at the complete node boundary and resumes only once without repeating the tool', async () => {
        const { database, first, second, threadId, executionId, scope } = current()
        const store = new ExecutionControlStore(database, new TaskControlStore(database))
        const tools = jest.fn(async () => {
            await second.requestPause(threadId, executionId)
            return 'saved result'
        })
        const tool = new DynamicTool({ name: 'once', description: 'controlled test', func: tools })
        const next = jest.fn(async () => ({ result: 'reported' }))
        const State = Annotation.Root({ result: Annotation<string> })
        const builder = new StateGraph(State)
            .addNode('tool', async (_state, config) => {
                await tool.invoke('first', config)
                return { result: await tool.invoke('second', config) }
            })
            .addNode('next', next)
            .addEdge(START, 'tool')
            .addEdge('tool', 'next')
            .addEdge('next', END)
        installThreadPauseGuards(builder.nodes, () => first.shouldPause(threadId, executionId))
        const graph = builder.compile({ checkpointer: new MemorySaver() })
        const config = {
            configurable: { thread_id: threadId },
            callbacks: [executionToolReceipts(store, executionId, first.captureWriter(threadId, executionId))]
        }
        await first.recordGraph(
            threadId,
            executionId,
            'revision',
            undefined,
            first.captureWriter(threadId, executionId)
        )
        await withRunWriter(first.captureWriter(threadId, executionId), () => graph.invoke({ result: '' }, config))
        const saved = await graph.getState(config)
        expect(saved.next).toEqual(['next'])
        const checkpoint = { threadId, checkpointNs: '', checkpointId: saved.config.configurable.checkpoint_id }
        await database.getRepository(CopilotCheckpoint).save({
            ...scope,
            id: randomUUID(),
            thread_id: threadId,
            checkpoint_ns: '',
            checkpoint_id: checkpoint.checkpointId
        })
        await first.stageCheckpoint(threadId, executionId, checkpoint, first.captureWriter(threadId, executionId))
        expect(
            await first.finish(
                threadId,
                executionId,
                'interrupted',
                undefined,
                undefined,
                first.captureWriter(threadId, executionId)
            )
        ).toBe('paused')
        const pause = await first.get(threadId)
        const claims = await Promise.allSettled([
            first.claimResume(threadId, executionId, pause.pauseId, 'revision'),
            second.claimResume(threadId, executionId, pause.pauseId, 'revision')
        ])
        expect(claims.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
        const winner = claims[0].status === 'fulfilled' ? first : second
        const resumed = winner.captureWriter(threadId, executionId)
        await withRunWriter(resumed, () =>
            graph.invoke(null, {
                callbacks: [executionToolReceipts(store, executionId, resumed)],
                configurable: saved.config.configurable
            })
        )
        expect(tools).toHaveBeenCalledTimes(2)
        expect(next).toHaveBeenCalledTimes(1)
    })

    it('makes termination monotonic against pause, rollback and repeated requests', async () => {
        const { database, first, second, threadId, executionId } = current()
        await Promise.allSettled([first.requestPause(threadId, executionId), second.cancel(threadId, [executionId])])
        expect((await first.get(threadId)).state).toBe('terminating')
        const initial = await database.getRepository(ExecutionControl).findOneByOrFail({ executionId })
        await second.cancel(threadId, [executionId])
        await first.releaseResume(threadId, executionId, 'stale-pause')
        await first.stageCheckpoint(
            threadId,
            executionId,
            { threadId, checkpointNs: '', checkpointId: 'late' },
            first.captureWriter(threadId, executionId)
        )
        const final = await database.getRepository(ExecutionControl).findOneByOrFail({ executionId })
        expect(final.desired).toBe('terminated')
        expect(final.revision).toBe(initial.revision)
        expect((await first.get(threadId)).state).toBe('terminating')
    })

    producerTest(
        'admits a concurrent tool identity only once and fails closed when its control is unavailable',
        async () => {
            const { database, threadId, executionId, scope } = current()
            const store = new ExecutionControlStore(database, new TaskControlStore(database))
            const calls = jest.fn()
            const invoke = async () => {
                await store.admit(executionId, 'same-tool')
                calls()
            }
            const results = await Promise.allSettled([invoke(), invoke()])
            expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
            expect(calls).toHaveBeenCalledTimes(1)
            await expect(store.admit(randomUUID(), 'unknown')).rejects.toThrow()
            await expect(
                database.transaction((manager) =>
                    store.root(
                        manager,
                        {
                            ...scope,
                            tenantId: randomUUID(),
                            threadId
                        },
                        executionId
                    )
                )
            ).rejects.toThrow()
        }
    )

    producerTest('registers each legacy iteration child before its tool starts and closes it after exit', async () => {
        const { database, first, second, threadId, executionId } = current()
        const store = new ExecutionControlStore(database, new TaskControlStore(database))
        const convert = async (file: string) => 'text-' + file
        const tool = new DynamicTool({ name: 'pdf_to_markdown', description: 'Extract text', func: convert })
        const reader = RunnableLambda.from(async (state: { file: string }, config) => ({
            text: await tool.invoke(state.file, config)
        }))
        const persistOrCompile = async (command: object) => {
            if (command instanceof XpertAgentExecutionUpsertCommand)
                return { ...command.execution, id: command.execution.id ?? randomUUID() }
            if (command instanceof XpertAgentSubgraphCommand) return { graph: reader, agent: { key: 'reader' } }
            throw new Error('Unexpected command')
        }
        const module = await Test.createTestingModule({
            providers: [
                CreateWNIteratingHandler,
                { provide: ExecutionControlStore, useValue: store },
                { provide: CommandBus, useValue: { execute: persistOrCompile } },
                { provide: QueryBus, useValue: { execute: async () => ({}) } },
                { provide: I18nService, useValue: {} }
            ]
        }).compile()
        try {
            const entity: IWFNIterating = {
                id: 'loop',
                key: 'loop',
                type: WorkflowNodeTypeEnum.ITERATING,
                inputVariable: 'files',
                inputParams: [{ name: '$item', variable: 'file' }],
                outputParams: [{ name: '$item', variable: 'text' }]
            }
            const node: TXpertTeamNode<'workflow'> = { key: 'loop', type: 'workflow', position: { x: 0, y: 0 }, entity }
            const graph: TXpertGraph = {
                nodes: [node, { key: 'reader', type: 'agent', position: { x: 0, y: 0 }, entity: { key: 'reader' } }],
                connections: [{ key: 'loop-reader', type: 'agent', from: 'loop', to: 'reader' }]
            }
            const { workflowNode }: TWorkflowGraphNode = await module.get(CreateWNIteratingHandler).execute(
                new CreateWNIteratingCommand('assistant', graph, node, {
                    isDraft: false,
                    mute: [],
                    store: new InMemoryStore(),
                    subscriber: new Subscriber(),
                    environment: { name: 'test', variables: [] }
                })
            )
            const rootTask = await store.tasks.execution(executionId)
            const result = await withTaskControl({ version: 2, targetId: rootTask.id }, () =>
                workflowNode.graph.invoke(
                    { files: ['first', 'second'] },
                    {
                        configurable: { executionId, thread_id: threadId },
                        signal: new AbortController().signal,
                        callbacks: [executionToolReceipts(store, executionId)]
                    }
                )
            )
            expect(result[channelName('loop')].output).toEqual(['text-first', 'text-second'])
            const root = await database.getRepository(ExecutionControl).findOneByOrFail({ executionId })
            expect(new Set(root.work.map((work) => work.executionId)).size).toBe(2)
            for (const work of root.work) {
                expect(work.settled).toBe(true)
                const child = await database
                    .getRepository(ExecutionControl)
                    .findOneByOrFail({ executionId: work.executionId })
                expect(child.ownership.parentExecutionId).toBe(executionId)
                expect(child.graphEnded).toBe(true)
                expect((await store.tasks.execution(work.executionId)).state).toBe('completed')
                await expect(store.admit(work.executionId, 'late', executionId)).rejects.toThrow()
            }
        } finally {
            await module.close()
        }
    })

    producerTest('denies a late child tool before its body even when its parent is still running', async () => {
        const { database, executionId } = current()
        const store = new ExecutionControlStore(database, new TaskControlStore(database))
        const child = randomUUID()
        await store.attach(child, executionId, 'attached')
        await store.terminate([child])
        const body = jest.fn(async () => 'unexpected')
        const tool = new DynamicTool({ name: 'late', description: 'controlled test', func: body })
        const callbacks = [executionToolReceipts(store, executionId)]
        await expect(tool.invoke('', { callbacks, metadata: { executionId: child } })).rejects.toThrow()
        expect(body).not.toHaveBeenCalled()
        expect(await store.isTerminated(executionId)).toBe(false)
        await tool.invoke('', { callbacks, metadata: { executionId } })
        expect(body).toHaveBeenCalledTimes(1)
    })

    producerTest('fails closed on database failure before executing a tool', async () => {
        const { database, executionId } = current()
        const store = new ExecutionControlStore(database, new TaskControlStore(database))
        const read = jest.spyOn(database, 'transaction').mockRejectedValueOnce(new Error('Database unavailable'))
        const body = jest.fn(async () => 'unexpected')
        const tool = new DynamicTool({ name: 'closed', description: 'controlled test', func: body })
        try {
            await expect(tool.invoke('', { callbacks: [executionToolReceipts(store, executionId)] })).rejects.toThrow(
                'Database unavailable'
            )
            expect(body).not.toHaveBeenCalled()
        } finally {
            read.mockRestore()
        }
    })
}
