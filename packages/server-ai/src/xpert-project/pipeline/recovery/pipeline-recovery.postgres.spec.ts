jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { ProjectPipelineProjectionProviderRegistry, ProjectTaskProviderRegistry } from '@xpert-ai/plugin-sdk'
import { AgentInvocationEntity } from '../../../agent-invocation/invocation.entity'
import { projectAuthorization } from '../../../authorization/project-authorization.test-fixture'
import { ExecutionControl } from '../../../execution-control/execution-control.entity'
import { ChatConversation } from '../../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../../chat-conversation/conversation-thread.entity'
import { XpertAgentExecution } from '../../../xpert-agent-execution/agent-execution.entity'
import { pipelineRecoveryAccess } from '../runtime/pipeline-owner-loss'
import { controlLedger } from '../runtime/testing/control-evidence.fixture'
import { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'
import { XpertProjectTask } from '../../entities/project-task.entity'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectTaskGraphService } from '../../services/project-task-graph.service'
import { ProjectTaskProjectionService } from '../../services/task-projection/project-task-projection.service'
import { managedPipelineFixture } from '../runtime/testing/pipeline-managed.fixture'
import { ProjectPipelineRecoveryStore } from './pipeline-recovery.store'
import { recoveryVersion, hasManualRetry } from './pipeline-recovery-record'
import { ProjectPipelineOperationObserverService } from '../runtime/pipeline-operation-observer.service'
import {
    ProjectPipelineEventEntity,
    ProjectPipelineOperationEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineRunEntity
} from '../persistence/pipeline.entity'

const integration = process.env.XPERT_PIPELINE_TEST_DATABASE_URL ? describe : describe.skip
integration('manual pipeline recovery transactions', () => {
    const f = managedPipelineFixture()
    let store: ProjectPipelineRecoveryStore
    beforeEach(() => {
        store = new ProjectPipelineRecoveryStore(
            f.db,
            f.coordinator,
            new ProjectPipelineOperationObserverService(f.coordinator)
        )
    })
    async function failed(config = f.configuration) {
        const started = await f.launch(config)
        const [op] = await f.operations()
        f.execute.mockResolvedValueOnce({ status: 'failed', receiptKey: op.id, code: 'original_failure' })
        await f.request(() => f.runner.run(f.context, op.id))
        return { started, row: await store.operation(f.context, op.id) }
    }
    const action = (row: ProjectPipelineOperationEntity, key = 'reconcile-result') => ({
        operationId: row.id,
        version: recoveryVersion(row),
        key
    })
    const authorize = async () => undefined
    async function interruptAssistant(mode: 'clean' | 'tool' | 'stop' | 'dispatch' | 'legacy') {
        const started = await f.launchAssistant()
        const [op] = await f.operations()
        await f.request(() => f.runner.run(f.context, op.id))
        const row = await store.operation(f.context, op.id)
        const ledger = await controlLedger(f.db)
        const task = await ledger.seed(op.id, f.context.actor)
        const conversationId = row.assistantIntent.conversationId
        if (mode === 'tool') {
            const { actor, projectId } = f.context
            const scope = {
                tenantId: actor.tenantId,
                organizationId: actor.organizationId,
                createdById: actor.userId,
                xpertId: row.assistantIntent.xpertId,
                threadId: task.threadId
            }
            await f.db.manager.save(ChatConversation, { ...scope, id: conversationId, projectId, from: 'job' })
            await f.db.manager.save(XpertAgentExecution, { ...scope, id: op.id, agentKey: 'original' })
        }
        await f.db.manager.save(ChatConversationThread, {
            ...f.context.actor,
            conversationId,
            threadId: task.threadId,
            status: 'error',
            metadata: {}
        })
        if (mode === 'stop') await ledger.controls.terminate([op.id])
        if (mode === 'tool' || mode === 'clean') {
            await ledger.controls.admit(op.id, 'read')
            if (mode === 'clean') await ledger.controls.settle(op.id, 'read')
        }
        if (mode === 'dispatch')
            await f.db.manager.update(
                XpertProjectTaskExecution,
                { sourceKey: op.id },
                { conversationId, dispatchState: 'pending' }
            )
        await f.db.transaction(async (manager) => {
            expect(
                await ledger.controls.settleOrphan(manager, { ...f.context.actor, threadId: task.threadId }, op.id)
            ).toBe(true)
        })
        if (mode === 'legacy')
            await f.db.manager.update(ExecutionControl, { executionId: op.id }, { terminationCause: null })
        f.nativeStatus.mockImplementation(async () => ({
            status: 'interrupted',
            executionId: op.id,
            conversationId,
            control: await ledger.evidence.read(op.id, f.context.actor)
        }))
        await f.readyAgain(op.id)
        await f.request(() => f.runner.run(f.context, op.id))
        const current = await store.operation(f.context, op.id)
        const retry = async () =>
            f.lifecycle.retry(f.context, {
                ...(await f.commandInput(started.instanceId)),
                operationId: op.id,
                inputDigest: row.context.work.inputDigest,
                generation: row.context.work.generation
            })
        return { current, retry, ledger, threadId: task.threadId }
    }

    it('opens exactly one same-round retry after confirmed owner loss and preserves the failed attempt', async () => {
        const { current, retry } = await interruptAssistant('clean')
        expect(current).toMatchObject({ state: 'failed', receipt: { status: 'failed', code: 'ASSISTANT_OWNER_LOST' } })
        const results = await Promise.allSettled([retry(), retry()])
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
        const attempts = (await f.operations()).filter((r) => r.nodeInstanceId === current.nodeInstanceId)
        expect(attempts).toHaveLength(2)
        expect(attempts.find((r) => r.attempt === 2)).toMatchObject({
            instanceId: current.instanceId,
            runId: current.runId,
            roundId: current.roundId,
            context: { work: { inputDigest: current.context.work.inputDigest } }
        })
        expect((await store.operation(f.context, current.id)).receipt).toEqual(current.receipt)
        expect(f.nativeStart).toHaveBeenCalledTimes(1)
    })

    it('blocks every recovery path while another thread in the operation conversation is active', async () => {
        const { current, retry } = await interruptAssistant('clean')
        // Ordinary queries and retry commands do not select the private assistant intent.
        const visible = await f.db.manager.findOneByOrFail(ProjectPipelineOperationEntity, { id: current.id })
        expect(visible.assistantIntent).toBeUndefined()
        const access = () => pipelineRecoveryAccess(f.db.manager, f.context, visible)
        expect(await access()).toBe('ready')
        const branch = await f.db.manager.save(ChatConversationThread, {
            ...f.context.actor,
            conversationId: current.assistantIntent.conversationId,
            threadId: randomUUID(),
            status: 'busy',
            runControl: { executionId: randomUUID(), state: 'running' },
            metadata: {}
        })
        const blocked = { response: { code: 'RECOVERY_EXECUTION_NOT_SETTLED' } }
        await expect(
            store.request(f.context, action(current, 'retry-once'), 'retry-once', authorize, authorize)
        ).rejects.toMatchObject(blocked)
        await expect(
            store.request(f.context, action(current), 'reconcile-result', authorize, authorize)
        ).rejects.toMatchObject(blocked)
        await expect(retry()).rejects.toMatchObject({ response: { code: 'OPERATION_RETRY_UNSAFE' } })
        expect(await access()).toBe('unavailable')
        await f.db.manager.update(ChatConversationThread, branch.id, { status: 'idle' })
        expect(await access()).toBe('unavailable')
        await f.db.manager.update(ChatConversationThread, branch.id, { status: 'busy', runControl: null })
        expect(await access()).toBe('unavailable')
        const attempts = async () =>
            (await f.operations()).filter((row) => row.nodeInstanceId === current.nodeInstanceId)
        expect(await attempts()).toHaveLength(1)
        await f.db.manager.update(ChatConversationThread, branch.id, { status: 'idle' })
        expect(await access()).toBe('ready')
        expect((await store.current(f.context, current)).canReplay).toBe(true)
        await retry()
        expect(await attempts()).toHaveLength(2)
    })

    it('holds the other idle branch stable through the recovery transaction', async () => {
        const { current } = await interruptAssistant('clean')
        const branch = await f.db.manager.save(ChatConversationThread, {
            ...f.context.actor,
            conversationId: current.assistantIntent.conversationId,
            threadId: randomUUID(),
            status: 'idle',
            metadata: {}
        })
        const lockBranch = () =>
            f.db.transaction((tx) =>
                tx.findOneOrFail(ChatConversationThread, {
                    where: { id: branch.id },
                    lock: { mode: 'pessimistic_write', onLocked: 'nowait' }
                })
            )
        await f.db.transaction(async (tx) => {
            expect(await pipelineRecoveryAccess(tx, f.context, current)).toBe('ready')
            await expect(lockBranch()).rejects.toMatchObject({ driverError: { code: '55P03' } })
        })
        await expect(lockBranch()).resolves.toMatchObject({ id: branch.id })
    })

    it('does not accept an idle replacement thread as proof for the original interrupted thread', async () => {
        const { current, retry } = await interruptAssistant('clean')
        await f.db.manager.update(
            ChatConversationThread,
            { conversationId: current.assistantIntent.conversationId },
            {
                threadId: randomUUID(),
                status: 'idle'
            }
        )
        expect(await pipelineRecoveryAccess(f.db.manager, f.context, current)).toBe('unavailable')
        await expect(retry()).rejects.toMatchObject({ response: { code: 'OPERATION_RETRY_UNSAFE' } })
        await expect(store.current(f.context, current)).rejects.toMatchObject({
            response: { code: 'RECOVERY_EXECUTION_NOT_SETTLED' }
        })
    })

    it('blocks both replay paths when an external invocation appears after the initial observation', async () => {
        const { current, retry } = await interruptAssistant('clean')
        const calls = f.db.getRepository(AgentInvocationEntity)
        const id = randomUUID()
        const row: AgentInvocationEntity = await calls.save({
            id,
            ...f.context.actor,
            ownerId: f.context.actor.userId,
            providerSource: { kind: 'builtin' },
            invocation: {
                id,
                status: 'unknown',
                scope: {
                    ...f.context.actor,
                    parentExecutionId: current.id,
                    conversationId: current.assistantIntent.conversationId
                }
            }
        })
        await expect(retry()).rejects.toThrow()
        await expect(
            store.request(f.context, action(current, 'retry-once'), 'retry-once', authorize, authorize)
        ).rejects.toThrow()
        await expect(
            store.request(f.context, action(current), 'reconcile-result', authorize, authorize)
        ).rejects.toThrow()
        row.invocation.status = 'failed'
        await calls.save(row)
        expect((await store.current(f.context, current)).canReplay).toBe(false)
        await expect(retry()).rejects.toThrow()
        expect(f.nativeStart).toHaveBeenCalledTimes(1)
    })

    it('blocks stale regular and manual retries if a stop wins after observation', async () => {
        const { current, retry, ledger } = await interruptAssistant('clean')
        await ledger.controls.terminate([current.id])
        await expect(retry()).rejects.toThrow()
        await expect(
            store.request(f.context, action(current, 'retry-once'), 'retry-once', authorize, authorize)
        ).rejects.toThrow()
        await expect(
            store.request(f.context, action(current), 'reconcile-result', authorize, authorize)
        ).rejects.toThrow()
    })

    it.each(['stop', 'legacy'] as const)(
        'keeps %s cancellation terminal without retry or result recovery',
        async (mode) => {
            const { current, retry } = await interruptAssistant(mode)
            expect(current.state).toBe('cancelled')
            await expect(retry()).rejects.toThrow()
            await expect(
                store.request(f.context, action(current), 'reconcile-result', authorize, authorize)
            ).rejects.toThrow()
        }
    )

    it('requires a fresh fenced review before one isolated same-round successor, even on concurrent confirmation', async () => {
        const { current, retry } = await interruptAssistant('tool')
        const mode = 'retry-isolated-once'
        const input = action(current, mode)
        const request = (checked?: ProjectPipelineOperationEntity) =>
            store.request(f.context, input, mode, authorize, authorize, checked)
        expect(await store.current(f.context, current)).toMatchObject({ canReplay: false, canReviewIsolation: true })
        const claim = await request()
        if (!claim) throw new Error('Expected an isolation review lease')
        await expect(retry()).rejects.toThrow()
        await expect(request()).rejects.toMatchObject({ response: { code: 'RECOVERY_IN_PROGRESS' } })
        expect(await hasManualRetry(f.db.manager, f.context, current.nodeInstanceId, current.attempt)).toBe(false)
        await store.release(f.context, claim)
        const next = await request()
        if (!next) throw new Error('Expected a replacement isolation review lease')
        await expect(request(claim)).rejects.toMatchObject({ response: { code: 'OPERATION_LEASE_EXPIRED' } })
        await Promise.all([request(next), request(next)])
        const attempts = (await f.operations()).filter((row) => row.nodeInstanceId === current.nodeInstanceId)
        expect(attempts).toHaveLength(2)
        expect(attempts.find((row) => row.attempt === 2)).toMatchObject({
            instanceId: current.instanceId,
            runId: current.runId,
            roundId: current.roundId,
            context: { work: { inputDigest: current.context.work.inputDigest } }
        })
        expect(await hasManualRetry(f.db.manager, f.context, current.nodeInstanceId, current.attempt)).toBe(true)
        expect((await store.operation(f.context, current.id)).receipt).toEqual(current.receipt)
        expect(f.nativeStart).toHaveBeenCalledTimes(1)
    })

    it('rejects a late dispatch while an isolated review is reading evidence', async () => {
        const { current } = await interruptAssistant('tool')
        const mode = 'retry-isolated-once'
        const input = action(current, mode)
        const claim = await store.request(f.context, input, mode, authorize, authorize)
        if (!claim) throw new Error('Expected an isolation review lease')
        await f.db.manager.update(
            XpertProjectTaskExecution,
            { sourceKey: current.id },
            {
                conversationId: current.assistantIntent.conversationId,
                dispatchState: 'pending'
            }
        )
        await expect(store.request(f.context, input, mode, authorize, authorize, claim)).rejects.toThrow()
        expect(await hasManualRetry(f.db.manager, f.context, current.nodeInstanceId, current.attempt)).toBe(false)
    })

    it('does not infer a lost tool from an ordinary settled termination', async () => {
        const { current } = await interruptAssistant('clean')
        const mode = 'retry-isolated-once'
        await expect(store.request(f.context, action(current, mode), mode, authorize, authorize)).rejects.toMatchObject(
            {
                response: { code: 'OPERATION_RETRY_UNSAFE' }
            }
        )
    })

    it('allows passive evidence recovery but no regular replay for a lost tool callback', async () => {
        const { current, retry, threadId } = await interruptAssistant('tool')
        const attempt = () => f.db.manager.findOneByOrFail(XpertProjectTaskExecution, { sourceKey: current.id })
        const identity = { agentExecutionId: current.id, agentKey: 'original', threadId }
        expect(await attempt()).toMatchObject(identity)
        // Recovery adapters locate the failed parent through the project task graph.
        const discovery = f.module.get(DiscoveryService)
        const reflector = f.module.get(Reflector)
        const tasks = new ProjectTaskGraphService(
            f.db.getRepository(XpertProjectTask),
            f.module.get(ProjectAccessRuntimeService),
            new ProjectTaskProviderRegistry(discovery, reflector),
            Object.assign(Object.create(ProjectTaskProjectionService.prototype), { diagnostics: async () => [] }),
            new ProjectPipelineProjectionProviderRegistry(discovery, reflector),
            projectAuthorization
        )
        const member = { projectId: f.context.projectId, role: 'manager', archived: false, canManage: true }
        f.access.listReadable.mockResolvedValueOnce([member]).mockResolvedValueOnce([member])
        const graph = await tasks.graph(f.context)
        expect(graph.executions.filter((item) => item.sourceKey === current.id)).toEqual([
            expect.objectContaining({ ...identity, status: 'failed', createdById: f.context.actor.userId })
        ])
        const other = await tasks.graph({ ...f.context, actor: { ...f.context.actor, userId: randomUUID() } })
        const hidden = other.executions.find((item) => item.sourceKey === current.id)
        expect(hidden).toBeDefined()
        expect(hidden).not.toHaveProperty('agentKey')
        expect(hidden).not.toHaveProperty('threadId')
        expect(current.receipt).toMatchObject({ status: 'failed', code: 'ASSISTANT_OWNER_LOST_UNCONFIRMED' })
        await expect(retry()).rejects.toThrow()
        await expect(
            store.request(f.context, action(current, 'retry-once'), 'retry-once', authorize, authorize)
        ).rejects.toThrow()
        const claim = await store.request(f.context, action(current), 'reconcile-result', authorize, authorize)
        expect(claim).toBeTruthy()
        await store.complete(
            f.context,
            claim,
            {
                status: 'succeeded',
                receiptKey: current.id,
                outputs: {},
                execution: current.receipt.execution,
                control: current.receipt.control
            },
            { status: 'accepted', evidence: [] },
            authorize
        )
        const recovered = await store.operation(f.context, current.id)
        expect(recovered.state).toBe('accepted')
        expect(await attempt()).toMatchObject(identity)
        expect(await store.recoveredInterruption(f.context, recovered)).toBe(true)
        recovered.attempt += 1
        expect(await store.recoveredInterruption(f.context, recovered)).toBe(false)
        expect(f.nativeStart).toHaveBeenCalledTimes(1)
    })

    it('observes an unregistered project dispatch without treating termination as failure', async () => {
        const { current, retry } = await interruptAssistant('dispatch')
        expect(current).toMatchObject({ state: 'pending', receipt: { code: 'ASSISTANT_OWNER_LOST_PENDING' } })
        await expect(retry()).rejects.toThrow()
        expect(f.nativeStart).toHaveBeenCalledTimes(1)
    })

    it('fences concurrent checks, preserves immutable failure history and replays completion', async () => {
        const { row } = await failed()
        const claims = await Promise.allSettled(
            [1, 2].map(() => store.request(f.context, action(row), 'reconcile-result', authorize, authorize))
        )
        expect(claims.filter((item) => item.status === 'fulfilled')).toHaveLength(1)
        const claim = claims.find((item) => item.status === 'fulfilled')
        if (claim?.status !== 'fulfilled' || !claim.value) throw Error('Expected a recovery lease')
        await store.complete(
            f.context,
            claim.value,
            { status: 'succeeded', receiptKey: row.id, outputs: {} },
            { status: 'accepted', evidence: [] },
            authorize
        )
        const updated = await store.operation(f.context, row.id)
        expect(updated.state).toBe('accepted')
        expect(await store.recoveredInterruption(f.context, updated)).toBe(false)
        expect(updated.terminalObservedAt).toEqual(row.terminalObservedAt)
        expect(
            (await f.db.manager.findOneByOrFail(ProjectPipelineNodeEntity, { id: row.nodeInstanceId })).projection.state
                .lifecycle
        ).toBe('completed')
        const audit = await f.db.manager.findBy(ProjectPipelineEventEntity, {
            instanceId: row.instanceId,
            type: 'operation.recovery_requested'
        })
        expect(audit).toHaveLength(1)
        expect(audit[0].payload.recovery?.previousReceipt).toEqual(row.receipt)
        process.env.XPERT_PIPELINE_DISPATCH_ENABLED = 'false'
        await expect(
            store.request(f.context, action(row), 'reconcile-result', authorize, authorize)
        ).resolves.toBeNull()
        expect(f.execute).toHaveBeenCalledTimes(1)
    })
    it('permits retries without a deadline but grants only one successor beyond the attempt limit', async () => {
        const config = structuredClone(f.configuration)
        delete config.binding.limits!.runTimeoutMinutes
        const { row, started } = await failed(config)
        await f.db.manager.update(ProjectPipelineRunEntity, row.runId, { createdAt: new Date(0) })
        let exhausted = row
        for (let i = 2; i <= 3; i++) {
            await f.lifecycle.retry(f.context, {
                ...(await f.commandInput(started.instanceId)),
                operationId: exhausted.id,
                inputDigest: exhausted.context.work.inputDigest,
                generation: exhausted.context.work.generation
            })
            const next = (await f.operations()).find(
                (item) => item.nodeInstanceId === row.nodeInstanceId && item.attempt === i
            )!
            f.execute.mockResolvedValueOnce({ status: 'failed', receiptKey: next.id, code: 'TRANSIENT_FAILURE' })
            await f.request(() => f.runner.run(f.context, next.id))
            exhausted = await store.operation(f.context, next.id)
        }
        await store.request(f.context, action(exhausted, 'retry-once'), 'retry-once', authorize, authorize)
        const next = await f.db.manager.findBy(ProjectPipelineOperationEntity, { nodeInstanceId: row.nodeInstanceId })
        expect(next.map((item) => item.attempt).sort()).toEqual([1, 2, 3, 4])
        const retry = next.find((item) => item.attempt === 4)!
        f.execute.mockResolvedValueOnce({ status: 'failed', receiptKey: retry.id, code: 'TRANSIENT_FAILURE' })
        await f.request(() => f.runner.run(f.context, retry.id))
        expect(await hasManualRetry(f.db.manager, f.context, row.nodeInstanceId, 4)).toBe(false)
        await store.request(f.context, action(exhausted, 'retry-once'), 'retry-once', authorize, authorize)
        expect(await f.db.manager.countBy(ProjectPipelineOperationEntity, { nodeInstanceId: row.nodeInstanceId })).toBe(
            4
        )
    })
    it.each(['version', 'cancelled', 'timeout', 'unknown'])(
        'rejects %s recovery before auditing intent',
        async (kind) => {
            const { row } = await failed()
            const input = action(row)
            if (kind === 'version') input.version = '0'.repeat(64)
            if (kind === 'cancelled')
                await f.db.manager.update(ProjectPipelineRunEntity, row.runId, { state: 'cancelled' })
            if (kind === 'timeout')
                await f.db.manager.update(ProjectPipelineRunEntity, row.runId, { createdAt: new Date(0) })
            if (kind === 'unknown')
                await f.db.manager.update(ProjectPipelineOperationEntity, row.id, { state: 'unknown' })
            await expect(store.request(f.context, input, 'reconcile-result', authorize, authorize)).rejects.toThrow()
            expect(
                await f.db.manager.countBy(ProjectPipelineEventEntity, {
                    type: 'operation.recovery_requested',
                    instanceId: row.instanceId
                })
            ).toBe(0)
        }
    )
    it('cannot commit after cancellation or a replaced lease', async () => {
        const { row } = await failed()
        const claim = await store.request(f.context, action(row), 'reconcile-result', authorize, authorize)
        if (!claim) throw Error('Expected claim')
        await store.release(f.context, claim)
        const replacement = await store.request(f.context, action(row), 'reconcile-result', authorize, authorize)
        await expect(
            store.complete(
                f.context,
                claim,
                { status: 'succeeded', receiptKey: row.id },
                { status: 'accepted', evidence: [] },
                authorize
            )
        ).rejects.toThrow()
        expect(replacement?.leaseFence).toBeGreaterThan(claim.leaseFence)
        await f.db.manager.update(ProjectPipelineRunEntity, row.runId, { state: 'cancelled' })
        await expect(
            store.complete(
                f.context,
                replacement!,
                { status: 'succeeded', receiptKey: row.id },
                { status: 'accepted', evidence: [] },
                authorize
            )
        ).rejects.toThrow()
        expect((await store.operation(f.context, row.id)).state).toBe('failed')
    })
    it('requires settled conversation turns before recovering terminal native work', async () => {
        const { row } = await failed()
        row.assistantIntent = {
            xpertId: f.assistantId,
            workspaceId: f.workspaceId,
            publishedVersion: '1',
            executionId: randomUUID(),
            conversationId: randomUUID(),
            input: { prompt: 'Work', context: {} }
        }
        await expect(store.current(f.context, row)).rejects.toMatchObject({
            response: { code: 'RECOVERY_EXECUTION_NOT_SETTLED' }
        })
        const thread = await f.db.manager.save(ChatConversationThread, {
            ...f.context.actor,
            threadId: randomUUID(),
            conversationId: row.assistantIntent.conversationId,
            status: 'busy',
            metadata: {}
        })
        await expect(store.current(f.context, row)).rejects.toMatchObject({
            response: { code: 'RECOVERY_EXECUTION_NOT_SETTLED' }
        })
        await f.db.manager.update(ChatConversationThread, thread.id, { status: 'idle' })
        await expect(store.current(f.context, row)).resolves.toMatchObject({ canReplay: true })
    })
})
