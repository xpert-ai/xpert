import { currentRunWriter } from '../../../chat-conversation/thread-run-writer'
import { of } from 'rxjs'
import { readRunOwner, RUN_OWNER_KEY } from '../../../chat-conversation/thread-run-owner'
import i18next from 'i18next'
import en from '../../../i18n/en.json'
import { AgentInvocationFactoryService } from '../../../agent-invocation/invocation-factory.service'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { AgentInvocation, AgentInvocationScope, HandoffMessage } from '@xpert-ai/plugin-sdk'
import { ProjectTaskDispatchInput, XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { TaskControlStore } from '@xpert-ai/server-core'
import { TypeOrmAgentInvocationStore } from '../../../agent-invocation/typeorm-invocation.store'
import { ChatConversationThread } from '../../../chat-conversation/conversation-thread.entity'
import { XpertAgentExecution } from '../../../xpert-agent-execution/agent-execution.entity'
import { ProjectTaskDispatchService } from '../../../xpert-project/runtime/project-task-dispatch.service'
import { ProjectTaskCaller } from '../../../xpert-project/runtime/project-task-dispatch.schema'
import { AgentRuntimeDelivery, AgentRuntimeInbox } from '../runtime-message.entity'
import { RuntimeMessageInboxService } from '../runtime-message-inbox.service'
import { RuntimeMessageContinuationService } from '../runtime-message-continuation.service'
import { RuntimeMessageAccessService } from '../runtime-message-access.service'
import { runtimeExecutionOrigin } from '../runtime-execution-origin'
import { runtimeMessageError } from '../runtime-message.errors'
import { ChatConversation } from '../../../chat-conversation/conversation.entity'
import { DeliverGroupRuntimeEventCommand } from '../../../chat-group/group-project/group-task.commands'

type Fixture = {
    factory: AgentInvocationFactoryService
    conversation: ChatConversation
    database: DataSource
    store: TypeOrmAgentInvocationStore
    service: ProjectTaskDispatchService
    scope: AgentInvocationScope
    caller: ProjectTaskCaller
    input: ProjectTaskDispatchInput
    inbox: RuntimeMessageInboxService
    reconcileRuns: () => Promise<void>
    continuation: RuntimeMessageContinuationService
    access: RuntimeMessageAccessService
    run: jest.Mock
    envelope(delivery: AgentRuntimeDelivery): HandoffMessage
    observe(id: string, status: AgentInvocation['status']): Promise<AgentInvocation>
}

export function runtimeAttentionCases(fixture: () => Fixture) {
    beforeAll(async () => {
        await i18next.init({ lng: 'en', resources: { en: { 'server-ai': en } } })
    })
    async function attention(f: Fixture) {
        await f.database.getRepository(ChatConversationThread).save({
            id: randomUUID(),
            tenantId: f.scope.tenantId,
            organizationId: f.scope.organizationId,
            conversationId: f.scope.conversationId,
            threadId: f.caller.threadId,
            status: 'idle'
        })
        const receipt = await f.service.dispatch(f.scope.projectId, f.input, f.caller)
        const attentionId = randomUUID()
        await signal(f, receipt.invocationId, attentionId)
        const delivery = await f.database
            .getRepository(AgentRuntimeDelivery)
            .findOneByOrFail({ invocationId: receipt.invocationId })
        await f.inbox.receive(f.envelope(delivery))
        const row = await f.database
            .getRepository(AgentRuntimeInbox)
            .findOneByOrFail({ invocationId: receipt.invocationId })
        return { ...receipt, row, delivery, attentionId }
    }
    async function signal(f: Fixture, id: string, attentionId: string) {
        const record = await f.store.read(id, f.scope)
        await f.store.replace(
            {
                ...record,
                invocation: {
                    ...record.invocation,
                    revision: record.invocation.revision + 1,
                    status: 'running',
                    progress: {
                        source: 'executor',
                        observedAt: new Date().toISOString(),
                        phase: 'provider_specific_phase',
                        attention: { id: attentionId, summary: 'Reconnecting... waiting for network' }
                    }
                }
            },
            record.invocation.revision
        )
    }
    async function settling(f: Fixture) {
        await f.database.getRepository(XpertAgentExecution).update(f.scope.parentExecutionId, {
            status: XpertAgentExecutionStatusEnum.SUCCESS
        })
        await f.database.getRepository(ChatConversationThread).update(
            { threadId: f.caller.threadId },
            {
                status: 'busy',
                metadata: {
                    [RUN_OWNER_KEY]: {
                        version: 2,
                        ownerId: randomUUID(),
                        claimId: randomUUID(),
                        executionId: f.scope.parentExecutionId
                    }
                },
                runControl: {
                    executionId: f.scope.parentExecutionId,
                    state: 'settling',
                    pendingFinish: { status: 'idle' }
                }
            }
        )
    }

    it('wakes an ended settling caller once, retains logical lineage and later consumes the real result separately', async () => {
        const f = fixture(),
            tasks = new TaskControlStore(f.database)
        const parent = await tasks.register({
            tenantId: f.scope.tenantId,
            organizationId: f.scope.organizationId,
            kind: 'execution',
            resourceId: f.scope.parentExecutionId,
            executionId: f.scope.parentExecutionId,
            threadId: f.caller.threadId
        })
        await tasks.receipt(parent.id, 'running')
        const a = await attention(f)
        await settling(f)
        await Promise.all(Array.from({ length: 6 }, () => f.continuation.consume(a.row)))
        expect(f.run).toHaveBeenCalledTimes(1)
        const consumed = await f.database.getRepository(AgentRuntimeInbox).findOneByOrFail({ id: a.row.id })
        expect(consumed).toMatchObject({ state: 'processed', claim: { attentionId: a.attentionId } })
        expect(consumed.claim).not.toHaveProperty('resultRevision')
        const execution = await f.database
            .getRepository(XpertAgentExecution)
            .findOneByOrFail({ id: consumed.claim.consumer.executionId })
        expect(await runtimeExecutionOrigin(f.database.manager, execution, f.scope)).toMatchObject({
            sourceExecutionId: f.scope.parentExecutionId
        })
        expect((await tasks.read(parent.id)).currentExecutionId).toBe(execution.id)
        expect((await f.store.read(a.invocationId, f.scope)).invocation.status).toBe('running')
        await signal(f, a.invocationId, a.attentionId)
        await f.inbox.receive(f.envelope(a.delivery))
        await f.continuation.consume(a.row)
        expect(f.run).toHaveBeenCalledTimes(1)
        expect(await f.database.getRepository(AgentRuntimeDelivery).countBy({ invocationId: a.invocationId })).toBe(1)
        await f.observe(a.invocationId, 'succeeded')
        const deliveries = await f.database.getRepository(AgentRuntimeDelivery).findBy({ invocationId: a.invocationId })
        const result = deliveries.find((d) => d.event.kind === 'result')!
        await f.inbox.receive(f.envelope(result))
        const rows = await f.database.getRepository(AgentRuntimeInbox).findBy({ invocationId: a.invocationId })
        const final = rows.find((r) => r.event.kind === 'result')!
        expect(final.consumptionKey).not.toBe(consumed.consumptionKey)
        // The observation fixture updates the invocation only. Mirror the worker's
        // terminal receipt before allowing settlement of its attached parent.
        const child = (await tasks.descendants(parent.id)).find(
            (task) => task.kind === 'invocation' && task.resourceId === a.invocationId
        )
        expect(child).toBeDefined()
        await tasks.receipt(child.id, 'completed', child.claim)
        await f.reconcileRuns()
        await f.continuation.consume(final)
        expect(
            (await f.database.getRepository(AgentRuntimeInbox).findOneByOrFail({ id: final.id })).lastError
        ).toBeNull()
        expect(f.run).toHaveBeenCalledTimes(2)
    })

    it('hands a group diagnostic to the existing group command with the same inbox claim and no second writer', async () => {
        const f = fixture(),
            a = await attention(f)
        f.conversation.purpose = 'group_assistant_runtime'
        await f.database.getRepository(ChatConversation).update(f.conversation.id, { purpose: f.conversation.purpose })
        await settling(f)
        f.run.mockImplementationOnce(async (command: DeliverGroupRuntimeEventCommand) => {
            expect(command).toBeInstanceOf(DeliverGroupRuntimeEventCommand)
            expect(command.inboxId).toBe(a.row.id)
            const inbox = await f.database.getRepository(AgentRuntimeInbox).findOneByOrFail({ id: a.row.id })
            expect(inbox).toMatchObject({
                phase: 'reserved',
                claim: { attentionId: a.attentionId, consumer: { executionId: command.executionId } }
            })
            expect(await f.database.getRepository(XpertAgentExecution).countBy({ id: command.executionId })).toBe(0)
            return { state: 'processed' }
        })
        await Promise.all(Array.from({ length: 4 }, () => f.continuation.consume(a.row)))
        expect(f.run).toHaveBeenCalledTimes(1)
        expect(await f.database.getRepository(AgentRuntimeInbox).findOneByOrFail({ id: a.row.id })).toMatchObject({
            state: 'processed',
            lastError: null
        })
    })

    it('transfers the ended writer claim so real thread admission can start the diagnostic turn', async () => {
        const f = fixture(),
            a = await attention(f)
        await settling(f)
        f.run.mockImplementationOnce(async (command: { options: { execution: { id: string } } }) => {
            expect(currentRunWriter()?.threadId).toBe(f.caller.threadId)
            const thread = await f.database
                .getRepository(ChatConversationThread)
                .findOneByOrFail({ threadId: f.caller.threadId })
            expect(readRunOwner(thread.metadata)?.executionId).toBe(command.options.execution.id)
            expect(readRunOwner(thread.metadata)).toEqual(currentRunWriter()?.binding)
            await f.database
                .getRepository(XpertAgentExecution)
                .update(command.options.execution.id, { status: XpertAgentExecutionStatusEnum.SUCCESS })
            return of(undefined)
        })
        await f.continuation.consume(a.row)
        expect(f.run).toHaveBeenCalledTimes(1)
        expect(await f.database.getRepository(AgentRuntimeInbox).findOneByOrFail({ id: a.row.id })).toMatchObject({
            state: 'processed',
            lastError: null
        })
    })

    it('defers while the caller model is active and wakes after the same caller finishes its turn', async () => {
        const f = fixture(),
            a = await attention(f)
        await f.database.getRepository(ChatConversationThread).update(
            { threadId: f.caller.threadId },
            {
                status: 'busy',
                runControl: { executionId: f.scope.parentExecutionId, state: 'running' }
            }
        )
        await f.continuation.consume(a.row)
        expect(f.run).not.toHaveBeenCalled()
        await settling(f)
        await f.continuation.consume(a.row)
        expect(f.run).toHaveBeenCalledTimes(1)
    })

    it.each(['working', 'succeeded', 'cancelled'] as const)(
        'suppresses attention superseded by %s before admission',
        async (state) => {
            const f = fixture(),
                a = await attention(f)
            if (state === 'cancelled') await f.factory.createCapturedApi(f.scope).cancel(a.invocationId)
            else await f.observe(a.invocationId, state === 'working' ? 'running' : state)
            await settling(f)
            await f.continuation.consume(a.row)
            expect(f.run).not.toHaveBeenCalled()
            expect(await f.database.getRepository(AgentRuntimeInbox).findOneByOrFail({ id: a.row.id })).toMatchObject({
                state: 'processed',
                lastError: 'superseded',
                claim: null
            })
        }
    )

    it.each(['paused', 'stopped', 'terminated'] as const)('cannot reopen a %s caller', async (state) => {
        const f = fixture(),
            a = await attention(f)
        await settling(f)
        if (state === 'terminated') {
            const tasks = new TaskControlStore(f.database)
            const parent = await tasks.register({
                tenantId: f.scope.tenantId,
                organizationId: f.scope.organizationId,
                kind: 'execution',
                resourceId: f.scope.parentExecutionId,
                executionId: f.scope.parentExecutionId,
                threadId: f.caller.threadId
            })
            await tasks.change(parent.id, 'terminated')
        } else
            await f.database
                .getRepository(ChatConversationThread)
                .update(
                    { threadId: f.caller.threadId },
                    state === 'paused'
                        ? { status: 'paused' }
                        : { runtimeContinuationBlockedAt: new Date(Date.now() + 1000) }
                )
        await f.continuation.consume(a.row)
        expect(f.run).not.toHaveBeenCalled()
        expect(await f.database.getRepository(AgentRuntimeInbox).findOneByOrFail({ id: a.row.id })).toMatchObject({
            state: 'blocked'
        })
    })

    it('reauthorizes a queued diagnostic before reserving a model turn', async () => {
        const f = fixture(),
            a = await attention(f)
        jest.spyOn(f.access, 'withReply').mockRejectedValueOnce(runtimeMessageError('Access'))
        await f.continuation.consume(a.row)
        expect(f.run).not.toHaveBeenCalled()
        expect(await f.database.getRepository(AgentRuntimeInbox).findOneByOrFail({ id: a.row.id })).toMatchObject({
            state: 'blocked',
            lastError: expect.stringContaining('access_or_target_changed')
        })
    })
}
