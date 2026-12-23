import { revokeOwner, testRegistry } from './testing/process-owner.fixture'
import { withRunWriter } from './thread-run-writer'
// A replacement owner must converge using durable evidence, with no callback from the vanished graph.
import { randomUUID } from 'node:crypto'
import { lastValueFrom, of } from 'rxjs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ExecutionTaskControl, withTaskControl } from '@xpert-ai/server-core'
import { XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { viewFixture } from './control-view/testing/view.test-fixture'
import { ThreadRunControlService } from './thread-run-control.service'
import { ChatConversationThread } from './conversation-thread.entity'
import { ChatConversation } from './conversation.entity'
import { ChatExecutionAdmissionService } from './chat-execution-admission.service'
import { readRunOwner } from './thread-run-owner'
import { ExecutionControl } from '../execution-control/execution-control.entity'
import { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import { ChatMessage } from '../chat-message/chat-message.entity'
import {
    AgentInvocationWaitEntity,
    AgentInvocationEntity,
    AgentInvocationEventEntity
} from '../agent-invocation/invocation.entity'
import { seedExecutionControlScope } from '../execution-control/testing/scope.fixture'

jest.mock('i18next', () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }))
const url = process.env.XPERT_PAUSE_TEST_DATABASE_URL
const integration = url ? describe : describe.skip

integration('orphan finalization / PostgreSQL (#1337)', () => {
    let f: Awaited<ReturnType<typeof viewFixture>>
    let replacement: ThreadRunControlService
    const content = 'Saved work and artifact references must survive recovery.'

    beforeEach(async () => {
        f = await viewFixture(url, [AgentInvocationEntity, AgentInvocationEventEntity])
        replacement = new ThreadRunControlService(
            f.db.getRepository(ChatConversationThread),
            f.db,
            f.execution,
            undefined,
            testRegistry()
        )
        await f.db.manager.insert(ChatMessage, {
            ...f.tenant,
            executionId: f.executionId,
            status: 'thinking',
            content
        })
        await f.db.manager.insert(AgentInvocationWaitEntity, {
            ...f.tenant,
            threadId: f.threadId,
            state: 'ready',
            leaseToken: randomUUID(),
            leaseUntil: new Date()
        })
    })

    afterEach(async () => {
        jest.restoreAllMocks()
        replacement?.onModuleDestroy()
        await f?.close()
    })

    const revoke = () => revokeOwner(f.db, f.writer.binding.ownerId)

    async function expectWaiting() {
        const thread = await f.db.manager.findOneByOrFail(ChatConversationThread, { threadId: f.threadId })
        expect(thread).toMatchObject({ status: 'busy', runControl: { state: 'terminating' } })
        expect((await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })).graphEnded).toBe(
            false
        )
        expect((await f.tasks.execution(f.executionId)).state).toBe('running')
        expect((await f.makeView().read(f.threadId)).controlView).toMatchObject({
            state: 'stopping',
            actions: { canSend: false }
        })
    }

    async function expectFinalized(
        expectedContent: ChatMessage['content'] = content,
        cause: 'owner_lost' | 'stopped' = 'owner_lost',
        status = cause === 'stopped' ? 'interrupted' : 'error'
    ) {
        const thread = await f.db.manager.findOneByOrFail(ChatConversationThread, { threadId: f.threadId })
        expect(thread).toMatchObject({ status, runControl: null, operation: null })
        expect(thread.runtimeContinuationBlockedAt).toBeInstanceOf(Date)
        expect(readRunOwner(thread.metadata)).toBeNull()
        expect(await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })).toMatchObject({
            desired: 'terminated',
            terminationCause: cause,
            graphEnded: true
        })
        expect(await f.tasks.execution(f.executionId)).toMatchObject({ desired: 'terminated', state: 'completed' })
        expect(await f.db.manager.findOneByOrFail(XpertAgentExecution, { id: f.executionId })).toMatchObject({
            status: XpertAgentExecutionStatusEnum.INTERRUPTED,
            completedAt: expect.any(Date)
        })
        expect(await f.db.manager.findOneByOrFail(ChatMessage, { executionId: f.executionId })).toMatchObject({
            status: 'aborted',
            content: expectedContent
        })
        expect(await f.db.manager.findOneByOrFail(AgentInvocationWaitEntity, { threadId: f.threadId })).toMatchObject({
            state: 'stale',
            leaseToken: null,
            leaseUntil: null,
            lastError: 'parent_owner_lost'
        })
        expect(await f.db.manager.findOneByOrFail(ChatConversation, { id: f.conversation.id })).toMatchObject({
            status,
            operation: null
        })
        expect((await f.makeView().read(f.threadId)).controlView).toMatchObject({
            state: 'stopped',
            actions: { canSend: true, canResume: false, canRetry: false }
        })
    }

    it.each(['running', 'terminating', 'pausing'] as const)(
        'finalizes a revoked %s run with settled work without the original owner',
        async (state) => {
            for (let i = 0; i < 8; i++) {
                await withRunWriter(f.writer, () => f.execution.admit(f.executionId, `tool-${i}`))
                await f.execution.settle(f.executionId, `tool-${i}`)
            }
            if (state === 'terminating') await f.control.cancel(f.threadId, [f.executionId])
            if (state === 'pausing') await f.control.requestPause(f.threadId, f.executionId)
            await revoke()
            f.control.onModuleDestroy()
            await replacement.reconcileRuns()
            await expectFinalized(
                content,
                state === 'running' ? 'owner_lost' : 'stopped',
                state === 'terminating' ? 'interrupted' : 'error'
            )
            const ended = await f.db.manager.findOneByOrFail(XpertAgentExecution, { id: f.executionId })
            await replacement.reconcileRuns()
            expect(await replacement.recoverOrphanRun(f.threadId)).toBe(false)
            expect(
                (await f.db.manager.findOneByOrFail(XpertAgentExecution, { id: f.executionId })).completedAt
            ).toEqual(ended.completedAt)
            expect(
                (await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })).work
            ).toHaveLength(8)
        }
    )

    it('finalizes a revoked root run with unsettled in-process root work as owner_lost without fabricating settledAt', async () => {
        await withRunWriter(f.writer, () => f.execution.admit(f.executionId, 'unfinished-tool'))
        const runningContent: ChatMessage['content'] = [
            {
                id: 'call-1',
                type: 'component',
                executionId: f.executionId,
                runId: 'unfinished-tool',
                data: { category: 'Tool', status: 'running', output: 'partial' }
            }
        ]
        const initialMessage = await f.db.manager.findOneByOrFail(ChatMessage, { executionId: f.executionId })
        initialMessage.content = runningContent
        await f.db.manager.save(initialMessage)
        await revoke()
        await replacement.reconcileRuns()
        await expectFinalized([
            expect.objectContaining({
                runId: 'unfinished-tool',
                data: expect.objectContaining({ status: 'fail', output: 'partial' })
            })
        ])
        const savedMessage = await f.db.manager.findOneByOrFail(ChatMessage, { executionId: f.executionId })
        expect(savedMessage.content[0]).not.toHaveProperty('data.end_date')
        const control = await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })
        expect(control.work).toEqual([
            expect.objectContaining({
                id: 'unfinished-tool',
                executionId: f.executionId,
                settled: true,
                resolution: 'owner_lost'
            })
        ])
        expect(control.work[0].settledAt).toBeUndefined()
    })

    async function delegate(provider = 'xpert') {
        const root = await f.tasks.execution(f.executionId)
        const id = randomUUID()
        const userId = randomUUID()
        const task = await f.tasks.register({
            ...f.tenant,
            kind: 'invocation',
            resourceId: id,
            parent: { version: 2, targetId: root.id },
            policy: 'attached',
            drainOnPause: true
        })
        await f.tasks.claim(task.id)
        await withTaskControl({ version: 2, targetId: task.id }, () =>
            withRunWriter(f.writer, () => f.execution.attach(id, f.executionId, 'attached'))
        )
        const child = await f.tasks.execution(id)
        if (!child.claim) await f.tasks.claim(child.id)
        await f.db.manager.insert(XpertAgentExecution, {
            ...f.tenant,
            id,
            parentId: f.executionId,
            threadId: f.threadId,
            status: XpertAgentExecutionStatusEnum.RUNNING
        })
        const invocation = {
            id,
            scope: { ...f.tenant, userId, parentExecutionId: f.executionId },
            status: 'running',
            revision: 1,
            request: { target: { provider } },
            controlAdapter: 'native-graph',
            startPendingId: randomUUID(),
            startPendingUntil: new Date(0).toISOString()
        }
        await f.db.query(
            `INSERT INTO agent_invocation(id, "tenantId", "organizationId", "ownerId", revision, invocation, "providerSource")
            VALUES ($1, $2, $3, $4, 1, $5, $6)`,
            [id, f.tenant.tenantId, f.tenant.organizationId, userId, invocation, { kind: 'builtin' }]
        )
        return { id, task }
    }

    it('closes a lost inline delegate, preserving output and recording one cancellation', async () => {
        await withRunWriter(f.writer, () => f.execution.admit(f.executionId, 'delegate'))
        const { id, task } = await delegate()
        await f.control.cancel(f.threadId, [f.executionId])
        await revoke()
        await replacement.reconcileRuns()
        await expectFinalized(content, 'stopped')
        expect((await f.tasks.read(task.id)).state).toBe('completed')
        expect((await f.tasks.execution(id)).state).toBe('completed')
        expect((await f.db.manager.findOneByOrFail(XpertAgentExecution, { id })).status).toBe('interrupted')
        expect(await f.db.manager.findOneByOrFail(AgentInvocationEntity, { id })).toMatchObject({
            revision: 2,
            invocation: { status: 'cancelled', controlEvidence: { source: 'native_graph', state: 'settled' } }
        })
        await replacement.reconcileRuns()
        expect(await f.db.manager.countBy(AgentInvocationEventEntity, { invocationId: id })).toBe(1)
    })

    it('retains owner loss across scans until a real cancellation supersedes it', async () => {
        await delegate('remote')
        await revoke()
        const cause = async () =>
            (await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })).terminationCause
        await replacement.reconcileRuns()
        await expectWaiting()
        expect(await cause()).toBe('owner_lost')
        await replacement.reconcileRuns()
        expect(await cause()).toBe('owner_lost')
        await f.control.cancel(f.threadId, [f.executionId])
        await replacement.reconcileRuns()
        expect(await cause()).toBe('stopped')
    })

    it('never claims that an external provider stopped, even when forced', async () => {
        const { id } = await delegate('remote')
        await f.control.cancel(f.threadId, [f.executionId])
        await revoke()
        await replacement.reconcileRuns()
        await expectWaiting()
        expect((await f.makeView().read(f.threadId)).runControl.recovery).toBe('recover')
        await expect(replacement.forceStop(f.threadId, f.executionId)).rejects.toMatchObject({ status: 409 })
        expect((await f.db.manager.findOneByOrFail(AgentInvocationEntity, { id })).revision).toBe(1)
        await expectWaiting()
    })

    it('requires the same stopping run and a grace period before forcing, and rejects late writes', async () => {
        await expect(f.control.forceStop(f.threadId, f.executionId)).rejects.toMatchObject({ status: 409 })
        await f.control.cancel(f.threadId, [f.executionId])
        await expect(f.control.forceStop(f.threadId, f.executionId)).rejects.toMatchObject({ status: 409 })
        await f.db.manager.update(
            ChatConversationThread,
            { threadId: f.threadId },
            { runtimeContinuationBlockedAt: new Date(Date.now() - 11000) }
        )
        expect(await f.makeView().read(f.threadId)).toMatchObject({
            runControl: { recovery: 'force' },
            controlView: { state: 'stopping', actions: { canTerminate: true } }
        })
        await expect(f.control.forceStop(f.threadId, randomUUID())).rejects.toMatchObject({ status: 409 })
        await f.control.forceStop(f.threadId, f.executionId)
        expect(await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })).toMatchObject({
            terminationCause: 'stopped'
        })
        expect((await f.makeView().read(f.threadId)).controlView).toMatchObject({
            state: 'stopped',
            actions: { canSend: true }
        })
        const next = randomUUID()
        await replacement.start(f.threadId, next)
        await f.control.finish(f.threadId, f.executionId, 'idle', undefined, undefined, f.writer)
        await expect(f.control.forceStop(f.threadId, f.executionId)).rejects.toMatchObject({ status: 409 })
        expect((await f.makeView().read(f.threadId)).controlView.runId).toBe(next)
    })

    it.each(['queued', 'running', 'paused', 'unknown'] as const)('preserves a %s attached child', async (state) => {
        const parent = await f.tasks.execution(f.executionId)
        const child = await f.tasks.register({
            ...f.tenant,
            kind: 'mcp-operation',
            resourceId: randomUUID(),
            parent: { version: 2, targetId: parent.id }
        })
        await f.tasks.receipt(child.id, state)
        await revoke()
        await replacement.reconcileRuns()
        await expectWaiting()
        const firstBlockedAt = (await f.db.manager.findOneByOrFail(ChatConversationThread, { threadId: f.threadId }))
            .runtimeContinuationBlockedAt
        await replacement.reconcileRuns()
        await expectWaiting()
        expect(
            (await f.db.manager.findOneByOrFail(ChatConversationThread, { threadId: f.threadId }))
                .runtimeContinuationBlockedAt
        ).toEqual(firstBlockedAt)
        expect((await f.tasks.read(child.id)).state).toBe(state)
        await f.tasks.receipt(child.id, 'completed')
        await replacement.reconcileRuns()
        await expectFinalized()
    })

    it('finalizes a revoked attached in-process child execution and its unsettled work once fenced', async () => {
        const childId = randomUUID()
        await withRunWriter(f.writer, () => f.execution.attach(childId, f.executionId, 'attached'))
        await withRunWriter(f.writer, () => f.execution.admit(childId, 'child-unfinished-tool', f.executionId))
        await revoke()
        await replacement.reconcileRuns()
        await expectFinalized()
        expect((await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: childId })).graphEnded).toBe(true)
        expect((await f.tasks.execution(childId)).state).toBe('completed')
        const root = await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })
        expect(root.work).toEqual([
            expect.objectContaining({
                id: 'child-unfinished-tool',
                executionId: childId,
                settled: true,
                resolution: 'owner_lost'
            })
        ])
        expect(root.work[0].settledAt).toBeUndefined()
    })

    it.each(['missing-task', 'missing-control'] as const)(
        'retains uncertainty for a child with %s',
        async (missing) => {
            const childId = randomUUID()
            await withRunWriter(f.writer, () => f.execution.attach(childId, f.executionId, 'attached'))
            const child = await f.tasks.execution(childId)
            await f.tasks.receipt(child.id, 'completed')
            await f.db.transaction((manager) => f.execution.end(manager, childId))
            if (missing === 'missing-task') await f.db.manager.delete(ExecutionTaskControl, { id: child.id })
            else await f.db.manager.delete(ExecutionControl, { executionId: childId })
            await revoke()
            await replacement.reconcileRuns()
            await expectWaiting()
        }
    )

    it('leaves independent and shared work running outside the orphan subtree', async () => {
        const ids = [randomUUID(), randomUUID()]
        await withRunWriter(f.writer, () => f.execution.attach(ids[0], f.executionId, 'detached'))
        await withRunWriter(f.writer, () => f.execution.attach(ids[1], f.executionId, 'shared'))
        await revoke()
        await replacement.reconcileRuns()
        await expectFinalized()
        for (const id of ids) {
            expect(await f.tasks.desired((await f.tasks.execution(id)).id)).toBe('running')
            expect((await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: id })).graphEnded).toBe(false)
        }
    })

    it('serializes competing reconcilers and fences a late former owner after a new run starts', async () => {
        await revoke()
        await Promise.all([
            replacement.recoverOrphanRun(f.threadId),
            f.control.finish(f.threadId, f.executionId, 'idle', undefined, undefined, f.writer)
        ])
        await expectFinalized()
        const next = randomUUID()
        await replacement.start(f.threadId, next)
        await f.control.finish(f.threadId, f.executionId, 'idle', undefined, undefined, f.writer)
        await expect(withRunWriter(f.writer, () => f.execution.admit(f.executionId, 'late-tool'))).rejects.toThrow()
        await expect(f.execution.attach(randomUUID(), f.executionId, 'attached')).rejects.toThrow()
        await expect(f.control.start(f.threadId, f.executionId)).rejects.toThrow()
        expect(await f.db.manager.findOneByOrFail(ChatConversationThread, { threadId: f.threadId })).toMatchObject({
            status: 'busy',
            runControl: { executionId: next, state: 'running' }
        })
        expect(await replacement.recoverOrphanRun(f.threadId)).toBe(false)
    })

    it('preserves a live owner and confirmed pause', async () => {
        expect(await replacement.recoverOrphanRun(f.threadId)).toBe(false)
        await f.pause()
        await replacement.reconcileRuns()
        expect((await f.db.manager.findOneByOrFail(ChatConversationThread, { threadId: f.threadId })).status).toBe(
            'paused'
        )
    })

    it.each(['tenant', 'organization', 'thread', 'attempt', 'binding'] as const)(
        'rejects mismatched %s identity',
        async (field) => {
            await revoke()
            const parent = await f.tasks.execution(f.executionId)
            if (field === 'tenant' || field === 'organization') {
                const foreign = { tenantId: randomUUID(), organizationId: randomUUID() }
                await seedExecutionControlScope(f.db, foreign)
                await f.db.manager.update(
                    ExecutionControl,
                    { executionId: f.executionId },
                    field === 'tenant' ? { tenantId: foreign.tenantId } : { organizationId: foreign.organizationId }
                )
            } else if (field === 'thread') {
                await f.db.manager.update(ExecutionTaskControl, { id: parent.id }, { threadId: randomUUID() })
            } else if (field === 'attempt') {
                await f.db.manager.update(ExecutionTaskControl, { id: parent.id }, { currentExecutionId: randomUUID() })
            } else {
                await f.db.manager.update(
                    ChatConversationThread,
                    { threadId: f.threadId },
                    {
                        runControl: { state: 'running', executionId: randomUUID() }
                    }
                )
            }
            if (field === 'binding') expect(await replacement.recoverOrphanRun(f.threadId)).toBe(false)
            else await expect(replacement.recoverOrphanRun(f.threadId)).rejects.toThrow()
            expect((await f.tasks.read(parent.id)).desired).toBe('running')
            expect(
                (await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })).graphEnded
            ).toBe(false)
        }
    )

    it('rolls back all terminal writes if message persistence fails, then succeeds on retry', async () => {
        await revoke()
        await f.db.query(`CREATE FUNCTION reject_message_update() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'injected message persistence failure'; END $$`)
        await f.db.query(`CREATE TRIGGER reject_message_update BEFORE UPDATE ON chat_message
            FOR EACH ROW EXECUTE FUNCTION reject_message_update()`)
        await expect(replacement.recoverOrphanRun(f.threadId)).rejects.toThrow('injected message persistence failure')
        expect((await f.tasks.execution(f.executionId)).state).toBe('running')
        expect((await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })).graphEnded).toBe(
            false
        )
        expect((await f.db.manager.findOneByOrFail(XpertAgentExecution, { id: f.executionId })).status).toBe('running')
        await f.db.query('DROP TRIGGER reject_message_update ON chat_message')
        await replacement.reconcileRuns()
        await expectFinalized()
    })

    it('permits the next user message through real admission after publishing a sendable control view', async () => {
        const userId = randomUUID()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(userId)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(f.tenant.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(f.tenant.organizationId)
        await f.db.manager.update(ChatConversation, { id: f.conversation.id }, { createdById: userId })
        const admission = new ChatExecutionAdmissionService(f.db, replacement)
        const request = {
            action: 'send' as const,
            conversationId: f.conversation.id,
            message: { input: { input: 'continue' } }
        }
        const execute = jest.fn(async () => of('next reply'))
        await expect(admission.run(request, {}, execute)).rejects.toThrow('running or paused')
        expect(execute).not.toHaveBeenCalled()
        await revoke()
        await replacement.reconcileRuns()
        await expectFinalized()
        expect(await lastValueFrom(await admission.run(request, {}, execute))).toBe('next reply')
        expect(execute).toHaveBeenCalledTimes(1)
    })
})
