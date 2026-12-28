import { graphControlCases } from './testing/thread-graph-control.cases'
import { installOwnerTables, revokeOwner, testRegistry } from './testing/process-owner.fixture'
import { withRunWriter } from './thread-run-writer'
import { executionControlTestEntities, seedExecutionControlScope } from '../execution-control/testing/scope.fixture'
import { ThreadControlProjection } from './control-view/thread-control-projection.entity'
import { ExecutionTaskControl, TaskControlPublication, TaskControlStore } from '@xpert-ai/server-core'
import { of } from 'rxjs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ChatExecutionAdmissionService } from './chat-execution-admission.service'
import { Global, Module } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { REDIS_CLIENT } from '@xpert-ai/server-core'
import { ExecutionControlModule } from '../execution-control/execution-control.module'
import { XpertAgentExecutionService } from '../xpert-agent-execution/agent-execution.service'
import { ExecutionCancelService } from '../execution-control/execution-cancel.service'
import { ExecutionControlStore } from '../execution-control/execution-control.store'
import { ExecutionControl } from '../execution-control/execution-control.entity'
import { XpertAgentExecutionStatusEnum, type TXpertGraph } from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import { DataSource, EntitySchema } from 'typeorm'
import { AgentInvocationWaitEntity } from '../agent-invocation/invocation.entity'
import { ChatMessage } from '../chat-message/chat-message.entity'
import { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import { ChatConversation } from './conversation.entity'
import { ChatConversationThread } from './conversation-thread.entity'
import { ThreadRunControlService } from './thread-run-control.service'
import { readRunOwner, displayOwner } from './thread-run-owner'
import { CopilotCheckpoint } from '../copilot-checkpoint/copilot-checkpoint.entity'
import { legacyThreadGraphRevision, threadGraphRevision } from './thread-graph-revision'
import { AppPlatformDelivery } from '../plugin-resource/app-platform/app-platform-delivery.entity'

jest.mock('i18next', () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }))
const url = process.env.XPERT_PAUSE_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const uuid = { type: 'uuid' as const }
const text = { type: 'varchar' as const }
const nullableText = { ...text, nullable: true }
const scopeColumns = { id: { ...uuid, primary: true }, tenantId: uuid, organizationId: uuid }

integration('durable pause control / PostgreSQL', () => {
    const schema = `pause_${randomUUID().replace(/-/g, '')}`
    let database: DataSource
    let controlModule: TestingModule
    let service: XpertAgentExecutionService
    let first: ThreadRunControlService
    let second: ThreadRunControlService
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() }
    const userId = randomUUID()
    let threadId: string
    let executionId: string
    let conversationId: string

    beforeAll(async () => {
        if (!new URL(url!).pathname.endsWith('_test')) throw new Error('Use a disposable _test database')
        database = new DataSource({
            type: 'postgres',
            uuidExtension: 'pgcrypto',
            url,
            schema,
            extra: { options: `-c search_path=${schema}` },
            entities: [
                new EntitySchema<AppPlatformDelivery>({
                    name: 'AppPlatformDelivery',
                    target: AppPlatformDelivery,
                    columns: {
                        ...scopeColumns,
                        userId: uuid,
                        configuration: { type: 'jsonb' }
                    }
                }),
                ThreadControlProjection,
                ExecutionTaskControl,
                TaskControlPublication,
                ...executionControlTestEntities,
                new EntitySchema<CopilotCheckpoint>({
                    name: 'CopilotCheckpoint',
                    target: CopilotCheckpoint,
                    tableName: 'copilot_checkpoint',
                    columns: { ...scopeColumns, thread_id: text, checkpoint_ns: text, checkpoint_id: text }
                }),
                new EntitySchema<ChatConversationThread>({
                    name: 'ChatConversationThread',
                    target: ChatConversationThread,
                    tableName: 'chat_conversation_thread',
                    columns: {
                        ...scopeColumns,
                        id: { ...uuid, primary: true, generated: 'uuid' },
                        threadId: { ...text, unique: true },
                        conversationId: uuid,
                        status: text,
                        error: nullableText,
                        metadata: { type: 'jsonb', nullable: true },
                        runtimeContinuationBlockedAt: { type: 'timestamptz', nullable: true },
                        runControl: { type: 'jsonb', nullable: true },
                        encryptedRunContext: { ...nullableText, select: false },
                        operation: { type: 'jsonb', nullable: true }
                    }
                }),
                new EntitySchema<ChatConversation>({
                    name: 'ChatConversation',
                    target: ChatConversation,
                    tableName: 'chat_conversation',
                    columns: {
                        ...scopeColumns,
                        threadId: text,
                        createdById: { ...uuid, nullable: true },
                        status: text,
                        error: nullableText,
                        operation: { type: 'jsonb', nullable: true }
                    }
                }),
                new EntitySchema<XpertAgentExecution>({
                    name: 'XpertAgentExecution',
                    target: XpertAgentExecution,
                    tableName: 'xpert_agent_execution',
                    columns: {
                        ...scopeColumns,
                        id: { ...uuid, primary: true, generated: 'uuid' },
                        category: { ...text, default: 'agent' },
                        parentId: { ...uuid, nullable: true },
                        outputs: { type: 'json', nullable: true },
                        threadId: nullableText,
                        metadata: { type: 'jsonb', nullable: true },
                        checkpointId: nullableText,
                        checkpointNs: nullableText,
                        status: text,
                        error: nullableText,
                        completedAt: { type: 'timestamptz', nullable: true }
                    }
                }),
                new EntitySchema<ChatMessage>({
                    name: 'ChatMessage',
                    target: ChatMessage,
                    tableName: 'chat_message',
                    columns: { ...scopeColumns, executionId: uuid, status: text, error: nullableText }
                }),
                new EntitySchema<AgentInvocationWaitEntity>({
                    name: 'AgentInvocationWaitEntity',
                    target: AgentInvocationWaitEntity,
                    tableName: 'agent_invocation_wait',
                    columns: {
                        ...scopeColumns,
                        threadId: text,
                        state: text,
                        leaseToken: { ...uuid, nullable: true },
                        leaseUntil: { type: 'timestamptz', nullable: true },
                        lastError: nullableText
                    }
                })
            ]
        })
        await database.initialize()
        await database.query(`CREATE SCHEMA "${schema}"`)
        await database.synchronize()
        await installOwnerTables(database)
        await seedExecutionControlScope(database, scope)
        @Global()
        @Module({ providers: [{ provide: DataSource, useValue: database }], exports: [DataSource] })
        class TestDatabaseModule {}
        controlModule = await Test.createTestingModule({
            imports: [TestDatabaseModule, ExecutionControlModule],
            providers: [
                XpertAgentExecutionService,
                {
                    provide: getRepositoryToken(XpertAgentExecution),
                    useValue: database.getRepository(XpertAgentExecution)
                }
            ]
        })
            .overrideProvider(REDIS_CLIENT)
            .useValue({ publish: jest.fn() })
            .compile()
        service = controlModule.get(XpertAgentExecutionService)
    })
    afterAll(async () => {
        await controlModule?.close()
        if (database?.isInitialized) {
            await database.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
            await database.destroy()
        }
    })
    afterEach(async () => {
        await first?.onModuleDestroy()
        await second?.onModuleDestroy()
    })
    beforeEach(async () => {
        first = new ThreadRunControlService(
            database.getRepository(ChatConversationThread),
            database,
            new ExecutionControlStore(database, new TaskControlStore(database)),
            undefined,
            testRegistry()
        )
        second = new ThreadRunControlService(
            database.getRepository(ChatConversationThread),
            database,
            new ExecutionControlStore(database, new TaskControlStore(database)),
            undefined,
            testRegistry()
        )

        threadId = randomUUID()
        executionId = randomUUID()
        conversationId = randomUUID()
        await database
            .getRepository(ChatConversationThread)
            .save({ ...scope, id: randomUUID(), threadId, conversationId, status: 'busy' })
        await database.getRepository(ChatConversation).save({
            ...scope,
            id: conversationId,
            createdById: userId,
            threadId,
            status: 'busy'
        })
        await database
            .getRepository(XpertAgentExecution)
            .save({ ...scope, id: executionId, threadId, status: XpertAgentExecutionStatusEnum.RUNNING })
        await database.getRepository(ChatMessage).save({ ...scope, id: randomUUID(), executionId, status: 'answering' })
        await database
            .getRepository(AgentInvocationWaitEntity)
            .save({ ...scope, id: randomUUID(), threadId, state: 'ready' })
        await first.start(threadId, executionId)
    })

    it('claims a pre-reserved automatic reply before graph entry and recovers its lost process', async () => {
        const threads = database.getRepository(ChatConversationThread)
        await threads.update({ threadId }, { metadata: {} })
        const owner = new ThreadRunControlService(
            threads,
            database,
            new ExecutionControlStore(database, new TaskControlStore(database)),
            undefined,
            testRegistry()
        )
        const spies = [
            jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId),
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId),
            jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(userId)
        ]
        try {
            const admission = new ChatExecutionAdmissionService(database, owner)
            const graph = jest.fn(async () => {
                const binding = readRunOwner((await threads.findOneByOrFail({ threadId })).metadata)
                expect(binding?.executionId).toBe(executionId)
                expect(displayOwner(binding)).toBe(owner.displaySnapshotOwner(threadId, executionId))
                expect(binding).not.toHaveProperty('expiresAt')
                return of(undefined)
            })
            // Do not subscribe/finalize: simulate process loss after graph admission.
            await admission.run(
                { action: 'send', conversationId, message: { input: { input: 'result ready' } } },
                { automatic: true, execution: { id: executionId } },
                graph
            )
            expect(graph).toHaveBeenCalledTimes(1)
            const thread = await threads.findOneByOrFail({ threadId })
            const binding = readRunOwner(thread.metadata)!
            const duplicateGraph = jest.fn(async () => of(undefined))
            await expect(
                new ChatExecutionAdmissionService(database, second).run(
                    { action: 'send', conversationId, message: { input: { input: 'duplicate' } } },
                    { automatic: true, execution: { id: executionId } },
                    duplicateGraph
                )
            ).rejects.toThrow()
            expect(duplicateGraph).not.toHaveBeenCalled()
            expect(
                (await database.getRepository(XpertAgentExecution).findOneByOrFail({ id: executionId })).status
            ).toBe(XpertAgentExecutionStatusEnum.RUNNING)
            expect((await database.getRepository(ExecutionControl).findOneByOrFail({ executionId })).graphEnded).toBe(
                false
            )
            await revokeOwner(database, binding.ownerId)
            expect(await second.recoverOrphanRun(threadId)).toBe(true)
            expect((await threads.findOneByOrFail({ threadId })).status).toBe('error')
            expect(
                (await database.getRepository(XpertAgentExecution).findOneByOrFail({ id: executionId })).status
            ).toBe(XpertAgentExecutionStatusEnum.INTERRUPTED)
            expect((await database.getRepository(ExecutionControl).findOneByOrFail({ executionId })).graphEnded).toBe(
                true
            )
        } finally {
            spies.forEach((spy) => spy.mockRestore())
            owner.onModuleDestroy()
        }
    })

    it('does not let another process take over an existing live execution claim', async () => {
        const before = readRunOwner(
            (await database.getRepository(ChatConversationThread).findOneByOrFail({ threadId })).metadata
        )
        await expect(second.start(threadId, executionId)).rejects.toThrow()
        expect(
            readRunOwner((await database.getRepository(ChatConversationThread).findOneByOrFail({ threadId })).metadata)
        ).toEqual(before)
    })

    it.each([false, true])('admits only one competing resume after publication (legacy=%s)', async (legacy) => {
        const graph: TXpertGraph = {
            nodes: [
                { key: 'agent', type: 'agent', position: { x: 0, y: 0 }, entity: { key: 'agent', prompt: 'same task' } }
            ],
            connections: []
        }
        const stored = legacy ? legacyThreadGraphRevision(graph) : threadGraphRevision(graph)
        await first.recordGraph(threadId, executionId, stored, undefined, first.captureWriter(threadId, executionId))
        const pause = await first.requestPause(threadId, executionId)
        const reference = { threadId, checkpointNs: '', checkpointId: 'saved' }
        await database
            .getRepository(CopilotCheckpoint)
            .save({ ...scope, id: randomUUID(), thread_id: threadId, checkpoint_ns: '', checkpoint_id: 'saved' })
        await first.stageCheckpoint(threadId, executionId, reference, first.captureWriter(threadId, executionId))
        await first.finish(
            threadId,
            executionId,
            'interrupted',
            undefined,
            undefined,
            first.captureWriter(threadId, executionId)
        )
        if (!legacy) graph.nodes[0].position.x = 400
        const current = threadGraphRevision(graph)
        const exact = legacyThreadGraphRevision(graph)
        const claims = await Promise.allSettled([
            first.claimResume(threadId, executionId, pause.pauseId, current, exact),
            second.claimResume(threadId, executionId, pause.pauseId, current, exact)
        ])
        expect(claims.filter((claim) => claim.status === 'fulfilled')).toEqual([
            { status: 'fulfilled', value: reference }
        ])
        expect(claims.filter((claim) => claim.status === 'rejected')).toHaveLength(1)
        const winner = claims[0].status === 'fulfilled' ? first : second
        expect(
            await winner.recordGraph(threadId, executionId, current, exact, winner.captureWriter(threadId, executionId))
        ).toBe(stored)
        const admitted = await database.getRepository(ChatConversationThread).findOneByOrFail({ threadId })
        expect(admitted.runControl.graphRevision).toBe(stored)
        expect(admitted.status).toBe('busy')
        await expect(second.claimResume(threadId, executionId, pause.pauseId, current, exact)).rejects.toThrow()
    })

    it('rejects registration without a tenant before writing inherited nullable scope fields', async () => {
        const id = randomUUID()
        const store = new ExecutionControlStore(database, new TaskControlStore(database))
        await expect(database.transaction((manager) => store.root(manager, { threadId }, id))).rejects.toThrow()
        expect(await database.getRepository(ExecutionControl).existsBy({ executionId: id })).toBe(false)
    })

    it('serializes competing pause clicks and keeps the same durable token', async () => {
        const [a, b] = await Promise.all([
            first.requestPause(threadId, executionId),
            second.requestPause(threadId, executionId)
        ])
        expect(a.pauseId).toBe(b.pauseId)
        expect(a.state).toBe('pausing')
        expect(JSON.stringify(a).length).toBeLessThan(512)
        const renewed = await database.getRepository(ChatConversationThread).findOneByOrFail({ threadId })
        expect(renewed.status).toBe('pausing')
        await expect(
            second.shouldPause(threadId, executionId, undefined, second.captureWriter(threadId, executionId))
        ).rejects.toThrow('Execution ownership ended')
        expect(
            await first.shouldPause(threadId, executionId, undefined, first.captureWriter(threadId, executionId))
        ).toBe(true)
        await expect(second.requestPause(threadId, randomUUID())).rejects.toThrow('no longer active')
    })

    it('preserves a live process and reconciles a dead owner once, invalidating delayed continuations', async () => {
        const threads = database.getRepository(ChatConversationThread)
        const recovery = {
            version: 1 as const,
            graphRevision: 'graph',
            input: { threadId, checkpointNs: '', checkpointId: 'input' },
            latest: { threadId, checkpointNs: '', checkpointId: 'latest' }
        }
        await database.getRepository(XpertAgentExecution).update(executionId, {
            checkpointId: 'latest',
            checkpointNs: '',
            metadata: { recovery }
        })
        const before = await threads.findOneByOrFail({ threadId })
        await first.reconcileRuns()
        const renewed = await threads.findOneByOrFail({ threadId })
        expect(renewed.metadata).toEqual(before.metadata)
        await first.requestPause(threadId, executionId)
        await revokeOwner(database, readRunOwner(before.metadata).ownerId)
        await second.reconcileRuns()
        const recovered = await threads.findOneByOrFail({ threadId })
        const stoppedExecution = await database.getRepository(XpertAgentExecution).findOneByOrFail({ id: executionId })
        expect(stoppedExecution).toMatchObject({ checkpointId: 'latest', metadata: { recovery } })
        expect(stoppedExecution.status).toBe(XpertAgentExecutionStatusEnum.INTERRUPTED)
        expect(stoppedExecution.completedAt).toBeInstanceOf(Date)
        expect(recovered.status).toBe('error')
        expect(recovered.runControl).toBeNull()
        // Recovery needs no finish callback from the vanished owner; a late callback is harmless.
        expect(
            await first.finish(
                threadId,
                executionId,
                'idle',
                undefined,
                undefined,
                first.captureWriter(threadId, executionId)
            )
        ).toBe('error')
        expect(await second.recoverOrphanRun(threadId)).toBe(false)
    })

    it('does not interpret confirmed pauses or unbound reservations as dead owners', async () => {
        await first.requestPause(threadId, executionId)
        await first.stageCheckpoint(
            threadId,
            executionId,
            { threadId, checkpointNs: '', checkpointId: 'saved' },
            first.captureWriter(threadId, executionId)
        )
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
        await second.reconcileRuns()
        expect((await database.getRepository(ChatConversationThread).findOneByOrFail({ threadId })).status).toBe(
            'paused'
        )
        expect(await second.recoverOrphanRun(threadId)).toBe(false)
    })
    it.each([true, false])(
        'updates cancellation status only for the selected working branch (selected: %s)',
        async (selected) => {
            if (!selected)
                await database.getRepository(ChatConversation).update(conversationId, { threadId: 'other-branch' })
            expect(await first.cancel(threadId, [executionId])).toBe(true)
            expect(
                await first.finish(
                    threadId,
                    executionId,
                    'idle',
                    undefined,
                    undefined,
                    first.captureWriter(threadId, executionId)
                )
            ).toBe('interrupted')
            const conversation = await database.getRepository(ChatConversation).findOneByOrFail({ id: conversationId })
            expect(conversation.status).toBe(selected ? 'interrupted' : 'busy')
            expect(
                (await database.getRepository(ChatConversation).findOneByOrFail({ id: conversationId })).status
            ).toBe(selected ? 'interrupted' : 'busy')
        }
    )
    graphControlCases(() => ({ database, first, second, threadId, executionId, scope, service }))

    it('does not revive an old pause through a delayed finalizer, rollback or execution ID', async () => {
        await first.recordGraph(
            threadId,
            executionId,
            'revision',
            undefined,
            first.captureWriter(threadId, executionId)
        )
        const pause = await first.requestPause(threadId, executionId)
        const checkpoint = { threadId, checkpointNs: '', checkpointId: 'saved' }
        await database.getRepository(CopilotCheckpoint).save({
            ...scope,
            id: randomUUID(),
            thread_id: threadId,
            checkpoint_ns: '',
            checkpoint_id: checkpoint.checkpointId
        })
        await first.stageCheckpoint(threadId, executionId, checkpoint, first.captureWriter(threadId, executionId))
        await first.finish(
            threadId,
            executionId,
            'interrupted',
            undefined,
            undefined,
            first.captureWriter(threadId, executionId)
        )
        expect(
            await first.finish(
                threadId,
                executionId,
                'idle',
                undefined,
                undefined,
                first.captureWriter(threadId, executionId)
            )
        ).toBe('paused')
        await second.claimResume(threadId, executionId, pause.pauseId, 'revision')
        expect(
            await first.finish(
                threadId,
                executionId,
                'error',
                undefined,
                undefined,
                first.captureWriter(threadId, executionId)
            )
        ).toBe('busy')
        const resumed = randomUUID()
        await second.bindResumedExecution(threadId, pause.pauseId, resumed)
        await first.cancel(threadId, [resumed])
        await first.releaseResume(threadId, executionId, pause.pauseId)
        expect((await first.get(threadId)).executionId).toBe(resumed)
        expect((await first.get(threadId)).state).toBe('terminating')
        await second.finish(threadId, resumed, 'idle', undefined, undefined, second.captureWriter(threadId, resumed))
        await expect(first.start(threadId, resumed)).rejects.toThrow()
        await expect(first.start(threadId, executionId)).rejects.toThrow()
        const fresh = randomUUID()
        await first.start(threadId, fresh)
        await first.finish(threadId, fresh, 'idle', undefined, undefined, first.captureWriter(threadId, fresh))
        expect(
            await first.finish(threadId, resumed, 'error', undefined, undefined, first.captureWriter(threadId, resumed))
        ).toBe('idle')
    })

    it('allows rollback of an unstarted resume, then prepares a fresh execution exactly once', async () => {
        await first.recordGraph(
            threadId,
            executionId,
            'revision',
            undefined,
            first.captureWriter(threadId, executionId)
        )
        const pause = await first.requestPause(threadId, executionId)
        const checkpoint = { threadId, checkpointNs: '', checkpointId: 'saved' }
        await database.getRepository(CopilotCheckpoint).save({
            ...scope,
            id: randomUUID(),
            thread_id: threadId,
            checkpoint_ns: '',
            checkpoint_id: checkpoint.checkpointId
        })
        await first.stageCheckpoint(threadId, executionId, checkpoint, first.captureWriter(threadId, executionId))
        await first.finish(
            threadId,
            executionId,
            'interrupted',
            undefined,
            undefined,
            first.captureWriter(threadId, executionId)
        )
        await second.claimResume(threadId, executionId, pause.pauseId, 'revision', undefined, 'claim-1')
        const discarded = randomUUID()
        await second.bindResumedExecution(threadId, pause.pauseId, discarded, 'claim-1')
        await expect(first.releaseResume(threadId, executionId, pause.pauseId, 'claim-1')).rejects.toThrow(
            'Execution ownership ended'
        )
        await second.releaseResume(threadId, executionId, pause.pauseId, 'claim-1')
        await second.claimResume(threadId, executionId, pause.pauseId, 'revision', undefined, 'claim-2')
        const resumed = randomUUID()
        await second.bindResumedExecution(threadId, pause.pauseId, resumed, 'claim-2')
        await first.releaseResume(threadId, executionId, pause.pauseId, 'claim-1')
        expect((await first.get(threadId)).executionId).toBe(resumed)
        await expect(first.bindResumedExecution(threadId, pause.pauseId, randomUUID())).rejects.toThrow()
        expect(await new ExecutionControlStore(database, new TaskControlStore(database)).isTerminated(discarded)).toBe(
            true
        )
    })
    it('wires the shared control store through the real Nest module', () => {
        expect(controlModule.get(ExecutionControlStore)).toBeInstanceOf(ExecutionControlStore)
        expect(controlModule.get(ExecutionCancelService)).toBeInstanceOf(ExecutionCancelService)
        expect(service).toBeInstanceOf(XpertAgentExecutionService)
    })

    it('preserves a completed business result when cancellation arrives late', async () => {
        const executions = database.getRepository(XpertAgentExecution)
        await executions.update(executionId, { status: XpertAgentExecutionStatusEnum.SUCCESS })
        await service.interruptRunning([executionId], threadId, 'Canceled by user')
        expect((await executions.findOneByOrFail({ id: executionId })).status).toBe(
            XpertAgentExecutionStatusEnum.SUCCESS
        )
        await executions.update(executionId, { status: XpertAgentExecutionStatusEnum.PENDING })
        await service.interruptRunning([executionId], threadId, 'Canceled by user')
        expect((await executions.findOneByOrFail({ id: executionId })).status).toBe(
            XpertAgentExecutionStatusEnum.INTERRUPTED
        )
    })
    it('finishes a group-style resume that binds the same execution identity', async () => {
        await first.recordGraph(
            threadId,
            executionId,
            'revision',
            undefined,
            first.captureWriter(threadId, executionId)
        )
        const pause = await first.requestPause(threadId, executionId)
        const checkpoint = { threadId, checkpointNs: '', checkpointId: 'saved' }
        await database.getRepository(CopilotCheckpoint).save({
            ...scope,
            id: randomUUID(),
            thread_id: threadId,
            checkpoint_ns: '',
            checkpoint_id: checkpoint.checkpointId
        })
        await first.stageCheckpoint(threadId, executionId, checkpoint, first.captureWriter(threadId, executionId))
        await first.finish(
            threadId,
            executionId,
            'interrupted',
            undefined,
            undefined,
            first.captureWriter(threadId, executionId)
        )
        await second.claimResume(threadId, executionId, pause.pauseId, 'revision', undefined, 'group-claim')
        await second.bindResumedExecution(threadId, pause.pauseId, executionId, 'group-claim')
        await withRunWriter(second.captureWriter(threadId, executionId), () =>
            second.ensureExecution(threadId, executionId)
        )
        const store = new ExecutionControlStore(database, new TaskControlStore(database))
        await withRunWriter(second.captureWriter(threadId, executionId), () =>
            store.admit(executionId, 'remaining-tool')
        )
        await store.settle(executionId, 'remaining-tool')
        expect(
            await second.finish(
                threadId,
                executionId,
                'idle',
                undefined,
                undefined,
                second.captureWriter(threadId, executionId)
            )
        ).toBe('idle')
    })
    async function ownedBackground() {
        const tasks = new TaskControlStore(database)
        const parent = await tasks.execution(executionId)
        const childId = randomUUID(),
            childThread = randomUUID(),
            childConversation = randomUUID()
        await database.getRepository(ChatConversationThread).save({
            ...scope,
            id: randomUUID(),
            threadId: childThread,
            conversationId: childConversation,
            status: 'busy'
        })
        await database
            .getRepository(ChatConversation)
            .save({ ...scope, id: childConversation, threadId: childThread, status: 'busy' })
        await database
            .getRepository(XpertAgentExecution)
            .save({ ...scope, id: childId, threadId: childThread, status: XpertAgentExecutionStatusEnum.RUNNING })
        const target = await tasks.register({
            ...scope,
            kind: 'execution',
            resourceId: childId,
            executionId: childId,
            threadId: childThread,
            parent: { version: 2, targetId: parent.id }
        })
        await second.start(childThread, childId)
        return { tasks, parent, target, childId, childThread }
    }

    async function savedPause(service: ThreadRunControlService, targetThread: string, targetExecution: string) {
        await service.recordGraph(
            targetThread,
            targetExecution,
            'same-graph',
            undefined,
            service.captureWriter(targetThread, targetExecution)
        )
        const pause = await service.requestPause(targetThread, targetExecution)
        const checkpointId = randomUUID()
        await database.getRepository(CopilotCheckpoint).save({
            ...scope,
            id: randomUUID(),
            thread_id: targetThread,
            checkpoint_ns: '',
            checkpoint_id: checkpointId
        })
        await service.stageCheckpoint(
            targetThread,
            targetExecution,
            {
                threadId: targetThread,
                checkpointNs: '',
                checkpointId
            },
            service.captureWriter(targetThread, targetExecution)
        )
        return pause
    }

    it('pauses a real cross-thread child before confirming the parent, then resumes only the original child checkpoint', async () => {
        const child = await ownedBackground()
        const pause = await savedPause(first, threadId, executionId)
        expect(
            await second.shouldPause(
                child.childThread,
                child.childId,
                undefined,
                second.captureWriter(child.childThread, child.childId)
            )
        ).toBe(true)
        const childPause = await savedPause(second, child.childThread, child.childId)
        const parentWriter = first.captureWriter(threadId, executionId)
        expect(await first.finish(threadId, executionId, 'interrupted', undefined, undefined, parentWriter)).toBe(
            'pausing'
        )
        expect(
            await second.finish(
                child.childThread,
                child.childId,
                'interrupted',
                undefined,
                undefined,
                second.captureWriter(child.childThread, child.childId)
            )
        ).toBe('paused')
        await expect(
            second.claimResume(child.childThread, child.childId, childPause.pauseId, 'same-graph')
        ).rejects.toMatchObject({ reason: 'paused' })
        await first.reconcileRuns()
        expect((await first.get(threadId)).state).toBe('paused')
        await first.claimResume(threadId, executionId, pause.pauseId, 'same-graph', undefined, 'parent-claim')
        const nextParent = randomUUID()
        await first.bindResumedExecution(threadId, pause.pauseId, nextParent, 'parent-claim')
        const resumed = await second.claimResume(
            child.childThread,
            child.childId,
            childPause.pauseId,
            'same-graph',
            undefined,
            'child-claim'
        )
        expect(resumed.checkpointId).toBe(
            childPause.checkpoint?.checkpointId ??
                (await database.getRepository(ChatConversationThread).findOneByOrFail({ threadId: child.childThread }))
                    .runControl.checkpoint.checkpointId
        )
        const nextChild = randomUUID()
        await second.bindResumedExecution(child.childThread, childPause.pauseId, nextChild, 'child-claim')
        expect((await child.tasks.execution(nextChild)).id).toBe(child.target.id)
        expect(await child.tasks.desired(child.target.id)).toBe('running')
        await expect(
            second.shouldPause(
                child.childThread,
                child.childId,
                undefined,
                second.captureWriter(child.childThread, child.childId)
            )
        ).rejects.toThrow()
    })

    it('terminates a cross-thread paused child and cannot restore its old checkpoint', async () => {
        const child = await ownedBackground()
        const pause = await savedPause(first, threadId, executionId)
        await second.shouldPause(
            child.childThread,
            child.childId,
            undefined,
            second.captureWriter(child.childThread, child.childId)
        )
        const childPause = await savedPause(second, child.childThread, child.childId)
        await second.finish(
            child.childThread,
            child.childId,
            'interrupted',
            undefined,
            undefined,
            second.captureWriter(child.childThread, child.childId)
        )
        await first.finish(
            threadId,
            executionId,
            'interrupted',
            undefined,
            undefined,
            first.captureWriter(threadId, executionId)
        )
        await first.cancel(threadId, [executionId])
        await second.cancel(child.childThread, [child.childId])
        expect(
            await second.finish(
                child.childThread,
                child.childId,
                'interrupted',
                undefined,
                undefined,
                second.captureWriter(child.childThread, child.childId)
            )
        ).toBe('interrupted')
        expect(
            await first.finish(
                threadId,
                executionId,
                'interrupted',
                undefined,
                undefined,
                first.captureWriter(threadId, executionId)
            )
        ).toBe('interrupted')
        await expect(first.claimResume(threadId, executionId, pause.pauseId, 'same-graph')).rejects.toThrow()
        await expect(
            second.claimResume(child.childThread, child.childId, childPause.pauseId, 'same-graph')
        ).rejects.toThrow()
    })

    it('rolls a failed resume back to the saved task identity without resurrecting the failed attempt', async () => {
        const pause = await savedPause(first, threadId, executionId)
        await first.finish(
            threadId,
            executionId,
            'interrupted',
            undefined,
            undefined,
            first.captureWriter(threadId, executionId)
        )
        await first.claimResume(threadId, executionId, pause.pauseId, 'same-graph', undefined, 'claim')
        const next = randomUUID()
        await first.bindResumedExecution(threadId, pause.pauseId, next, 'claim')
        await first.releaseResume(threadId, executionId, pause.pauseId, 'claim')
        const tasks = new TaskControlStore(database)
        expect((await tasks.execution(next)).currentExecutionId).toBe(executionId)
        expect(await new ExecutionControlStore(database, new TaskControlStore(database)).shouldAbort(next)).toBe(true)
        await expect(first.claimResume(threadId, executionId, pause.pauseId, 'same-graph')).resolves.toBeDefined()
    })
})
