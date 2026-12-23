import { installOwnerTables, testRegistry, testWriter } from '../chat-conversation/testing/process-owner.fixture'
import { withRunWriter, type RunWriter } from '../chat-conversation/thread-run-writer'
import { RUN_OWNER_KEY } from '../chat-conversation/thread-run-owner'
import { executionControlTestEntities, seedExecutionControlScope } from '../execution-control/testing/scope.fixture'
import { ExecutionTaskControl, TaskControlPublication, TaskControlStore } from '@xpert-ai/server-core'
import { ExecutionControlStore } from '../execution-control/execution-control.store'
import { TXpertGraph, XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import { DataSource, EntitySchema } from 'typeorm'
import { Annotation, Command, END, START, StateGraph, interrupt } from '@langchain/langgraph'
import { getDefaultTenantId, setDefaultTenantId } from '@xpert-ai/plugin-sdk'
import { COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING } from '@xpert-ai/contracts'
import { CopilotCheckpointRetentionService } from './retention.service'
import { emptyCheckpoint } from '@langchain/langgraph-checkpoint'
import { CopilotCheckpoint } from './copilot-checkpoint.entity'
import { CopilotCheckpointWrites } from './writes/writes.entity'
import { CopilotCheckpointSaver } from './checkpoint-saver'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../chat-conversation/conversation-thread.entity'
import { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import { ThreadRunControlService } from '../chat-conversation/thread-run-control.service'
import { legacyThreadGraphRevision, threadGraphRevision } from '../chat-conversation/thread-graph-revision'

const url = process.env.XPERT_RECOVERY_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const text = { type: 'varchar' as const }
const nullable = { ...text, nullable: true }
const json = { type: 'jsonb' as const, nullable: true }
const scope = { tenantId: randomUUID(), organizationId: randomUUID() }
const base = {
    id: { type: 'uuid' as const, primary: true, generated: 'uuid' as const },
    tenantId: text,
    organizationId: text
}
const checkpointColumns = {
    ...base,
    createdAt: { type: 'timestamptz' as const, createDate: true },
    createdById: nullable,
    thread_id: text,
    checkpoint_ns: text,
    checkpoint_id: text,
    type: nullable
}

integration('issue 1217 recovery boundaries / PostgreSQL and real LangGraph', () => {
    const schema = `recovery_${randomUUID().replace(/-/g, '')}`
    let database: DataSource
    let saver: CopilotCheckpointSaver
    const writers = new Map<string, RunWriter>()
    const produce = <T>(config: { configurable: { thread_id: string } }, work: () => T) =>
        withRunWriter(writers.get(config.configurable.thread_id), work)

    let conversationId: string
    let parentThreadId: string
    beforeAll(async () => {
        if (!new URL(url!).pathname.endsWith('_test')) throw new Error('Use a disposable _test database')
        database = new DataSource({
            type: 'postgres',
            uuidExtension: 'pgcrypto',
            url,
            schema,
            extra: { options: `-c search_path=${schema}` },
            entities: [
                ExecutionTaskControl,
                TaskControlPublication,
                ...executionControlTestEntities,
                new EntitySchema<ChatConversation>({
                    name: 'ChatConversation',
                    target: ChatConversation,
                    tableName: 'chat_conversation',
                    columns: {
                        ...base,
                        threadId: text,
                        workingThreadRevision: { type: 'int', default: 0 },
                        status: text,
                        error: nullable,
                        operation: json,
                        projectId: text,
                        xpertId: text,
                        options: json
                    }
                }),
                new EntitySchema<ChatConversationThread>({
                    name: 'ChatConversationThread',
                    target: ChatConversationThread,
                    tableName: 'chat_conversation_thread',
                    columns: {
                        ...base,
                        threadId: text,
                        conversationId: text,
                        parentThreadId: nullable,
                        status: text,
                        error: nullable,
                        metadata: json,
                        runControl: json
                    }
                }),
                new EntitySchema<XpertAgentExecution>({
                    name: 'XpertAgentExecution',
                    target: XpertAgentExecution,
                    tableName: 'xpert_agent_execution',
                    columns: {
                        ...base,
                        threadId: text,
                        status: text,
                        error: nullable,
                        checkpointId: nullable,
                        checkpointNs: nullable,
                        metadata: json
                    }
                }),
                new EntitySchema<CopilotCheckpoint>({
                    name: 'CopilotCheckpoint',
                    target: CopilotCheckpoint,
                    tableName: 'copilot_checkpoint',
                    columns: {
                        ...checkpointColumns,
                        parent_id: nullable,
                        checkpoint: { type: 'bytea' },
                        metadata: { type: 'bytea' }
                    },
                    uniques: [{ columns: ['organizationId', 'thread_id', 'checkpoint_ns', 'checkpoint_id'] }]
                }),
                new EntitySchema<CopilotCheckpointWrites>({
                    name: 'CopilotCheckpointWrites',
                    target: CopilotCheckpointWrites,
                    tableName: 'copilot_checkpoint_writes',
                    columns: {
                        ...checkpointColumns,
                        task_id: text,
                        idx: { type: 'int' },
                        channel: text,
                        value: { type: 'bytea' }
                    },
                    uniques: [
                        { columns: ['organizationId', 'thread_id', 'checkpoint_ns', 'checkpoint_id', 'task_id', 'idx'] }
                    ]
                })
            ]
        })
        await database.initialize()
        await database.query(`CREATE SCHEMA "${schema}"`)
        await database.synchronize()
        await installOwnerTables(database, false)
        await seedExecutionControlScope(database, scope)
        saver = new CopilotCheckpointSaver(
            database.getRepository(CopilotCheckpoint),
            database.getRepository(CopilotCheckpointWrites)
        )
    })
    afterAll(async () => {
        if (database?.isInitialized) {
            await database.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
            await database.destroy()
        }
    })
    beforeEach(async () => {
        conversationId = randomUUID()
        parentThreadId = randomUUID()
        await database.getRepository(ChatConversation).save({
            ...scope,
            id: conversationId,
            threadId: parentThreadId,
            status: 'idle',
            projectId: 'unchanged-project',
            xpertId: 'unchanged-assistant',
            options: { parameters: { input: 'history' } }
        })
    })
    async function candidate(graphRevision = 'graph') {
        const threadId = randomUUID(),
            executionId = randomUUID()
        const writer = testWriter(threadId, executionId)
        await database.query('INSERT INTO chat_run_owner_session(id,"instanceId","bootId") VALUES ($1,$2,$3)', [
            writer.binding.ownerId,
            randomUUID(),
            randomUUID()
        ])
        writers.set(threadId, writer)
        await database.getRepository(ChatConversationThread).save({
            ...scope,
            threadId,
            conversationId,
            parentThreadId,
            status: 'busy',
            runControl: { state: 'running', executionId, graphRevision },
            metadata: {
                [RUN_OWNER_KEY]: writer.binding,
                purpose: 'message-edit',
                forkGraphRevision: 'graph',
                editAdmission: {
                    version: 1,
                    state: 'pending',
                    workingThreadId: parentThreadId,
                    workingThreadRevision: 0
                }
            }
        })
        await database
            .getRepository(XpertAgentExecution)
            .save({ ...scope, id: executionId, threadId, status: XpertAgentExecutionStatusEnum.RUNNING })
        return {
            configurable: {
                ...scope,
                userId: randomUUID(),
                thread_id: threadId,
                checkpoint_ns: '',
                executionId,
                rootExecutionId: executionId,
                xpertGraphRevision: graphRevision
            }
        }
    }
    const input = () => ({ ...emptyCheckpoint(), id: randomUUID() })
    const metadata = { source: 'input' as const, step: -1, parents: {} }

    it.each([false, true])(
        'keeps graph admission and checkpoint recovery writes on the same revision (legacy=%s)',
        async (legacy) => {
            const graph: TXpertGraph = {
                nodes: [
                    {
                        key: 'agent',
                        type: 'agent',
                        position: { x: 0, y: 0 },
                        entity: { key: 'agent', prompt: 'same task' }
                    }
                ],
                connections: []
            }
            const stored = legacy ? legacyThreadGraphRevision(graph) : threadGraphRevision(graph)
            const config = await candidate(stored)
            const repository = database.getRepository(ChatConversationThread)
            const row = await repository.findOneByOrFail({ threadId: config.configurable.thread_id })
            await repository.update(row.id, { metadata: { ...row.metadata, forkGraphRevision: stored } })
            const checkpoint = input()
            await produce(config, () => saver.put(config, checkpoint, metadata))
            if (!legacy) graph.nodes[0].position.x = 500
            const control = new ThreadRunControlService(
                repository,
                database,
                new ExecutionControlStore(database, new TaskControlStore(database)),
                undefined,
                testRegistry()
            )
            const selected = await control.recordGraph(
                config.configurable.thread_id,
                config.configurable.executionId,
                threadGraphRevision(graph),
                legacyThreadGraphRevision(graph),
                writers.get(config.configurable.thread_id)
            )
            expect(selected).toBe(stored)
            const next = input()
            await produce(config, () =>
                saver.put(
                    {
                        configurable: {
                            ...config.configurable,
                            xpertGraphRevision: selected,
                            checkpoint_id: checkpoint.id
                        }
                    },
                    next,
                    { source: 'loop', step: 0, parents: {} }
                )
            )
            const execution = await database
                .getRepository(XpertAgentExecution)
                .findOneByOrFail({ id: config.configurable.executionId })
            expect(execution.metadata.recovery).toMatchObject({
                graphRevision: stored,
                input: { checkpointId: checkpoint.id },
                latest: { checkpointId: next.id }
            })
        }
    )

    it('commits checkpoint, execution recovery and branch selection together, without changing workspace identity', async () => {
        const config = await candidate(),
            checkpoint = input()
        await produce(config, () => saver.put(config, checkpoint, metadata))
        // Re-read persisted rows; no execution finalizer has run.
        const execution = await database
            .getRepository(XpertAgentExecution)
            .findOneByOrFail({ id: config.configurable.executionId })
        expect(execution.checkpointId).toBe(checkpoint.id)
        expect(execution.metadata.recovery.input.checkpointId).toBe(checkpoint.id)
        expect(await database.getRepository(ChatConversation).findOneByOrFail({ id: conversationId })).toMatchObject({
            threadId: config.configurable.thread_id,
            workingThreadRevision: 1,
            projectId: 'unchanged-project',
            xpertId: 'unchanged-assistant',
            options: { parameters: { input: 'history' } }
        })
    })

    it('admits only one of two competing edits and rolls the losing checkpoint and execution update back', async () => {
        const configs = await Promise.all([candidate(), candidate()])
        const results = await Promise.allSettled(
            configs.map((config) => produce(config, () => saver.put(config, input(), metadata)))
        )
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
        const loser = configs[results.findIndex((result) => result.status === 'rejected')]
        expect(
            await database.getRepository(CopilotCheckpoint).countBy({ thread_id: loser.configurable.thread_id })
        ).toBe(0)
        expect(
            (await database.getRepository(XpertAgentExecution).findOneByOrFail({ id: loser.configurable.executionId }))
                .checkpointId
        ).toBeNull()
    })

    it('rejects a workflow changed after copy without selecting the branch or saving a false recovery point', async () => {
        const config = await candidate('changed')
        await expect(produce(config, () => saver.put(config, input(), metadata))).rejects.toMatchObject({
            response: { code: 'conversation_graph_changed' }
        })
        expect((await database.getRepository(ChatConversation).findOneByOrFail({ id: conversationId })).threadId).toBe(
            parentThreadId
        )
        expect(
            await database.getRepository(CopilotCheckpoint).countBy({ thread_id: config.configurable.thread_id })
        ).toBe(0)
    })

    it('prepares real graph input before tools and continues it exactly once after admission', async () => {
        const config = await candidate()
        const tool = jest.fn(() => ({ result: 'done' }))
        const graph = new StateGraph(Annotation.Root({ input: Annotation<string>(), result: Annotation<string>() }))
            .addNode('businessTool', tool)
            .addEdge(START, 'businessTool')
            .addEdge('businessTool', END)
            .compile({ checkpointer: saver })
        await produce(config, () =>
            graph.invoke({ input: 'approved input' }, { ...config, interruptBefore: '*', durability: 'sync' })
        )
        expect(tool).not.toHaveBeenCalled()
        const execution = await database
            .getRepository(XpertAgentExecution)
            .findOneByOrFail({ id: config.configurable.executionId })
        expect(execution.metadata.recovery.input.checkpointId).toBeTruthy()
        expect((await database.getRepository(ChatConversation).findOneByOrFail({ id: conversationId })).threadId).toBe(
            config.configurable.thread_id
        )
        const result = await produce(config, () => graph.invoke(null, config))
        expect(result).toMatchObject({ input: 'approved input', result: 'done' })
        expect(tool).toHaveBeenCalledTimes(1)
    })

    it('retains the entire expired paused thread and resumes its persisted interrupt exactly once after cleanup', async () => {
        const { configurable } = await candidate()
        const threadId = configurable.thread_id
        const config = { configurable: { ...scope, thread_id: threadId } }
        const prepare = jest.fn(() => ({ result: 'prepared' }))
        const approve = jest.fn()
        const graph = () =>
            new StateGraph(Annotation.Root({ result: Annotation<string>() }))
                .addNode('prepare', prepare)
                .addNode('review', () => {
                    const result = interrupt('approval')
                    approve(result)
                    return { result }
                })
                .addEdge(START, 'prepare')
                .addEdge('prepare', 'review')
                .addEdge('review', END)
                .compile({ checkpointer: saver })
        await produce(config, () => graph().invoke({ result: '' }, config))
        const paused = await graph().getState(config)
        expect(paused.tasks[0].interrupts[0].value).toBe('approval')
        await database.getRepository(ChatConversationThread).update(
            { threadId },
            {
                status: 'paused',
                metadata: {},
                runControl: {
                    state: 'paused',
                    executionId: configurable.executionId,
                    pauseId: randomUUID(),
                    checkpoint: { threadId, checkpointNs: '', checkpointId: paused.config.configurable.checkpoint_id }
                }
            }
        )
        // The other thread has an expired intermediate step so the test exercises an actual deletion.
        const other = { configurable: { ...scope, thread_id: randomUUID() } }
        await saver.put(other, emptyCheckpoint(), metadata)
        await saver.put(other, emptyCheckpoint(), metadata)
        const checkpoints = database.getRepository(CopilotCheckpoint)
        const writes = database.getRepository(CopilotCheckpointWrites)
        const history = () =>
            Promise.all(
                [checkpoints, writes].map((repo) =>
                    repo.manager.query(`SELECT id FROM ${repo.metadata.tableName} WHERE thread_id=$1 ORDER BY id`, [
                        threadId
                    ])
                )
            )
        const before = await history()
        expect(before[0].length).toBeGreaterThan(1)
        expect(before[1].length).toBeGreaterThan(0)
        for (const repo of [checkpoints, writes]) {
            await database.query(
                `UPDATE ${repo.metadata.tableName} SET "createdAt"=now()-interval '60 days'
                WHERE thread_id=ANY($1::text[])`,
                [[threadId, other.configurable.thread_id]]
            )
        }
        // The test owns this isolated schema, including the policy and message-anchor tables.
        await database.query(`CREATE TABLE chat_message ("tenantId" text, "organizationId" text, "deletedAt" timestamptz,
            "createdInThreadId" text, "inputCheckpoint" jsonb, "outputCheckpoint" jsonb);
            CREATE TABLE tenant_setting ("tenantId" uuid, name text, value text)`)
        await database.query('INSERT INTO tenant_setting VALUES ($1,$2,$3)', [
            scope.tenantId,
            COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING,
            'true'
        ])
        const previous = getDefaultTenantId()
        try {
            setDefaultTenantId(scope.tenantId)
            expect(
                await new CopilotCheckpointRetentionService(checkpoints).execute({ retentionDays: 5 })
            ).toMatchObject({
                deletedCheckpointCount: 1,
                deletedWriteCount: 0
            })
        } finally {
            setDefaultTenantId(previous)
        }
        expect(await history()).toEqual(before)
        expect((await graph().getState(config)).tasks[0].interrupts[0].value).toBe('approval')
        const previousWriter = writers.get(threadId)!
        const resumed = { ...previousWriter, binding: { ...previousWriter.binding, claimId: randomUUID() } }
        writers.set(threadId, resumed)
        await database.getRepository(ChatConversationThread).update(
            { threadId },
            {
                status: 'busy',
                metadata: { [RUN_OWNER_KEY]: resumed.binding },
                runControl: { state: 'running', executionId: configurable.executionId }
            }
        )
        expect(await produce(config, () => graph().invoke(new Command({ resume: 'approved' }), config))).toMatchObject({
            result: 'approved'
        })
        expect(prepare).toHaveBeenCalledTimes(1)
        expect(approve).toHaveBeenCalledTimes(1)
    })

    it('never calls business tools if branch admission loses a race', async () => {
        const config = await candidate()
        await database.getRepository(ChatConversation).update(conversationId, { workingThreadRevision: 1 })
        const tool = jest.fn(() => ({}))
        const graph = new StateGraph(Annotation.Root({ input: Annotation<string>() }))
            .addNode('businessTool', tool)
            .addEdge(START, 'businessTool')
            .addEdge('businessTool', END)
            .compile({ checkpointer: saver })
        await expect(
            produce(config, () =>
                graph.invoke({ input: 'should not execute' }, { ...config, interruptBefore: '*', durability: 'sync' })
            )
        ).rejects.toMatchObject({ response: { code: 'conversation_branch_selection_changed' } })
        expect(tool).not.toHaveBeenCalled()
        expect((await database.getRepository(ChatConversation).findOneByOrFail({ id: conversationId })).threadId).toBe(
            parentThreadId
        )
    })
})
