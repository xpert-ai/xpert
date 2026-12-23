import { installOwnerTables, testRegistry } from '../../../chat-conversation/testing/process-owner.fixture'
import { TaskControlStore } from '@xpert-ai/server-core'
import { ExecutionControlStore } from '../../../execution-control/execution-control.store'
import { ThreadRunControlService } from '../../../chat-conversation/thread-run-control.service'
import { ChatConversationThread } from '../../../chat-conversation/conversation-thread.entity'
import { RUN_OWNER_KEY, readRunOwner } from '../../../chat-conversation/thread-run-owner'
import { runtimeExecutionOrigin } from '../../../handoff/runtime-messaging/runtime-execution-origin'
import { randomUUID } from 'node:crypto'
import { CommandBus } from '@nestjs/cqrs'
import { DataSource, EntitySchema } from 'typeorm'
import {
    agentRuntimeEventSchema,
    AgentInvocation,
    AgentRuntimeResultClaim,
    AgentChatDispatchPayload,
    HandoffMessage
} from '@xpert-ai/plugin-sdk'
import { XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { AgentInvocationEntity } from '../../../agent-invocation/invocation.entity'
import { AgentRuntimeInbox } from '../../../handoff/runtime-messaging/runtime-message.entity'
import { ChatConversation } from '../../../chat-conversation/conversation.entity'
import { ChatMessage } from '../../../chat-message/chat-message.entity'
import { XpertAgentExecution } from '../../../xpert-agent-execution/agent-execution.entity'
import { GroupMessageRecipient, GroupParticipant } from '../../group.entity'
import { GroupMessagesService } from '../../group-messages.service'
import { GroupRuntimeService } from '../../group-runtime.service'
import { GroupAccessService } from '../../group-access.service'
import { GroupOutboxService } from '../../group-outbox.service'
import { GroupTaskTargetService } from '../group-task-target.service'
import { DeliverGroupRuntimeEventHandler } from '../group-task-result.handler'
import { DeliverGroupRuntimeEventCommand } from '../group-task.commands'
import { groupSendSchema } from '../../group.schema'

const uuid = { type: 'uuid' as const }
export const groupResultSchemas = [
    new EntitySchema({
        name: 'AgentInvocationEntity',
        target: AgentInvocationEntity,
        tableName: 'agent_invocation',
        columns: {
            id: { ...uuid, primary: true },
            tenantId: uuid,
            organizationId: uuid,
            ownerId: uuid,
            invocation: { type: 'jsonb' }
        }
    }),
    new EntitySchema({
        name: 'AgentRuntimeInbox',
        target: AgentRuntimeInbox,
        tableName: 'agent_runtime_inbox',
        columns: {
            id: { ...uuid, primary: true },
            tenantId: uuid,
            organizationId: uuid,
            ownerId: uuid,
            invocationId: uuid,
            state: { type: 'varchar' },
            claim: { type: 'jsonb' },
            event: { type: 'jsonb' },
            phase: { type: 'varchar', nullable: true },
            lastError: { type: 'varchar', nullable: true }
        }
    })
]

type Fixture = {
    db: DataSource
    messages: GroupMessagesService
    runtime: GroupRuntimeService
    group: ChatConversation
    c: GroupParticipant
    e: GroupParticipant
    a: GroupParticipant
    access: GroupAccessService
    control: { start: jest.Mock }
}

export function groupTaskResultCases(fixture: () => Fixture) {
    describe('native Assistant task results through the common inbox', () => {
        async function setup(withReply = true, notification?: 'attention' | 'result') {
            const f = fixture(),
                { db, messages, group, c, e, a } = f
            group.projectId = randomUUID()
            await db.getRepository(ChatConversation).update({ id: group.id }, { projectId: group.projectId })
            for (const member of [c, e])
                await db
                    .getRepository(ChatConversation)
                    .update({ id: member.runtimeConversationId }, { projectId: group.projectId })
            const root = await messages.send(group.id, {
                intent: 'request',
                recipientIds: [c.id],
                text: 'Research then report',
                clientMessageId: randomUUID()
            })
            const invocationId = randomUUID(),
                taskExecutionId = randomUUID(),
                projectTaskId = randomUUID()
            const task = { invocationId, projectId: group.projectId, projectTaskId, taskExecutionId }
            const source = notification
                ? root
                : await messages.publish(
                      group,
                      c,
                      {
                          intent: 'request',
                          recipientIds: [e.id],
                          text: 'Research',
                          clientMessageId: invocationId
                      },
                      root.communication,
                      `project-task:${invocationId}`,
                      false,
                      root.id,
                      { projectTask: task }
                  )
            const reply =
                withReply && !notification
                    ? await messages.publish(group, e, {
                          intent: 'reply',
                          replyToMessageId: source.id,
                          text: 'Research evidence: 42',
                          clientMessageId: randomUUID()
                      })
                    : null
            const invocation: AgentInvocation = {
                id: invocationId,
                revision: 4,
                status:
                    notification === 'attention'
                        ? 'running'
                        : notification === 'result'
                          ? 'cancelled'
                          : withReply
                            ? 'succeeded'
                            : 'failed',
                ...(notification === 'attention'
                    ? {
                          progress: {
                              source: 'executor' as const,
                              observedAt: new Date().toISOString(),
                              attention: { id: 'network-episode', summary: 'connection failed' }
                          }
                      }
                    : {}),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                scope: {
                    tenantId: group.tenantId,
                    organizationId: group.organizationId,
                    userId: a.subjectId,
                    projectId: group.projectId,
                    parentExecutionId: randomUUID(),
                    callerAgentKey: 'general_agent',
                    callerXpertId: c.subjectId,
                    conversationId: c.runtimeConversationId
                },
                request: {
                    callId: randomUUID(),
                    input: { prompt: 'Research' },
                    target: {
                        provider: 'xpert-task',
                        bindingId: e.id,
                        reference: e.subjectId,
                        revision: '1',
                        configuration: {
                            executionContext: {
                                type: 'group_member',
                                groupId: group.id,
                                participantId: e.id,
                                sourceParticipantId: c.id,
                                projectId: group.projectId
                            }
                        }
                    },
                    dispatch: {
                        version: 1,
                        requestId: randomUUID(),
                        sourceMessageId: randomUUID(),
                        replyTo: {
                            xpertId: c.subjectId,
                            agentKey: 'general_agent',
                            conversationId: c.runtimeConversationId,
                            threadId: c.runtimeThreadId
                        },
                        projectTask: {
                            projectId: group.projectId,
                            projectTaskId,
                            taskExecutionId,
                            purpose: { type: 'implementation' },
                            specification: {
                                digest: `sha256:${'a'.repeat(64)}`,
                                specification: {
                                    version: 1,
                                    title: 'Research',
                                    requirements: ['Find evidence'],
                                    steps: []
                                }
                            }
                        }
                    }
                }
            }
            if (notification)
                invocation.request.target = {
                    provider: 'codex-computer',
                    bindingId: randomUUID(),
                    reference: 'codex',
                    revision: '1',
                    configuration: {}
                }
            const tasks = new TaskControlStore(db)
            let parentId: string | undefined
            if (notification) {
                const parent = await tasks.register({
                    tenantId: group.tenantId,
                    organizationId: group.organizationId,
                    kind: 'execution',
                    resourceId: invocation.scope.parentExecutionId,
                    executionId: invocation.scope.parentExecutionId,
                    threadId: c.runtimeThreadId
                })
                parentId = parent.id
                await tasks.receipt(parent.id, 'running')
                await db.getRepository(XpertAgentExecution).save({
                    id: invocation.scope.parentExecutionId,
                    tenantId: group.tenantId,
                    organizationId: group.organizationId,
                    createdById: a.subjectId,
                    threadId: c.runtimeThreadId,
                    xpertId: c.subjectId,
                    agentKey: 'general_agent',
                    status: XpertAgentExecutionStatusEnum.SUCCESS
                })
                await db
                    .getRepository(GroupMessageRecipient)
                    .update(
                        { messageId: root.id, participantId: c.id },
                        { executionId: invocation.scope.parentExecutionId, status: 'consumed', phase: 'finalized' }
                    )
                await db.getRepository(ChatConversationThread).update(
                    { threadId: c.runtimeThreadId },
                    {
                        status: 'busy',
                        runControl: {
                            executionId: invocation.scope.parentExecutionId,
                            state: 'settling',
                            pendingFinish: { status: 'idle' }
                        },
                        metadata: {
                            [RUN_OWNER_KEY]: {
                                version: 2,
                                ownerId: randomUUID(),
                                claimId: randomUUID(),
                                executionId: invocation.scope.parentExecutionId
                            }
                        }
                    }
                )
            }
            await db.getRepository(AgentInvocationEntity).save({
                id: invocationId,
                tenantId: group.tenantId,
                organizationId: group.organizationId,
                ownerId: a.subjectId,
                invocation
            })
            const executionId = randomUUID()
            const resultClaim: AgentRuntimeResultClaim = {
                invocationId,
                resultRevision: invocation.revision,
                recipient: invocation.request.dispatch.replyTo,
                consumer: { type: 'follow_up', executionId }
            }
            const claim =
                notification === 'attention'
                    ? {
                          invocationId,
                          recipient: invocation.request.dispatch.replyTo,
                          consumer: { type: 'follow_up' as const, executionId },
                          attentionId: 'network-episode',
                          observationRevision: invocation.revision
                      }
                    : resultClaim
            const inbox = await db.getRepository(AgentRuntimeInbox).save({
                id: randomUUID(),
                invocationId,
                tenantId: group.tenantId,
                organizationId: group.organizationId,
                ownerId: a.subjectId,
                state: 'processing',
                phase: 'reserved',
                event: agentRuntimeEventSchema.parse({
                    version: 1,
                    revision: invocation.revision,
                    invocationId,
                    ...(notification === 'attention'
                        ? { kind: 'attention', attention: invocation.progress.attention }
                        : { kind: 'result', status: invocation.status })
                }),
                claim
            })
            const targets = { resolve: jest.fn(), authorizeCaller: jest.fn() },
                commands = { execute: jest.fn() },
                outbox = { flush: jest.fn() }
            const handler = new DeliverGroupRuntimeEventHandler(
                db,
                targets as unknown as GroupTaskTargetService,
                f.access,
                messages,
                outbox as unknown as GroupOutboxService,
                commands as unknown as CommandBus
            )
            const command = new DeliverGroupRuntimeEventCommand(invocationId, executionId, inbox.id)
            return { ...f, handler, command, reply, invocation, inbox, targets, tasks, parentId, outbox }
        }
        async function observationReceipt(f: Awaited<ReturnType<typeof setup>>) {
            await f.handler.execute(f.command)
            const message = await f.db
                .getRepository(ChatMessage)
                .findOneByOrFail({ groupPublicationId: `project-runtime:${f.inbox.id}` })
            return f.db
                .getRepository(GroupMessageRecipient)
                .findOneByOrFail({ messageId: message.id, participantId: f.c.id })
        }
        function observationJob(
            f: Awaited<ReturnType<typeof setup>>,
            receipt: GroupMessageRecipient
        ): HandoffMessage<AgentChatDispatchPayload> {
            return {
                id: receipt.id,
                type: 'agent_chat_dispatch',
                version: 1,
                tenantId: f.group.tenantId,
                sessionKey: f.c.runtimeThreadId,
                businessKey: receipt.id,
                traceId: receipt.id,
                enqueuedAt: Date.now(),
                attempt: 1,
                maxAttempts: 3,
                headers: { organizationId: f.group.organizationId, handoffQueue: 'realtime' },
                payload: {
                    request: { action: 'send', message: { input: {} } },
                    options: { groupDeliveryId: receipt.id },
                    callback: { messageType: 'noop' }
                }
            }
        }
        it.each(['attention', 'result'] as const)(
            'continues an external CLI %s once through the real group admission and writer lease',
            async (kind) => {
                const f = await setup(false, kind)
                const receipt = await observationReceipt(f)
                await Promise.all(Array.from({ length: 4 }, () => f.handler.execute(f.command)))
                expect(
                    await f.db
                        .getRepository(ChatMessage)
                        .countBy({ groupPublicationId: `project-runtime:${f.inbox.id}` })
                ).toBe(1)
                await installOwnerTables(f.db, false)
                const control = new ThreadRunControlService(
                    f.db.getRepository(ChatConversationThread),
                    f.db,
                    new ExecutionControlStore(f.db, f.tasks),
                    undefined,
                    testRegistry()
                )
                f.control.start.mockImplementationOnce((threadId: string, executionId: string) =>
                    control.start(threadId, executionId)
                )
                try {
                    const job = observationJob(f, receipt)
                    const prepared = await Promise.all(Array.from({ length: 4 }, () => f.runtime.prepare(job)))
                    expect(prepared.filter(Boolean)).toHaveLength(1)
                    expect(prepared.find(Boolean).options.execution.id).toBe(f.command.executionId)
                    const thread = await f.db
                        .getRepository(ChatConversationThread)
                        .findOneByOrFail({ threadId: f.c.runtimeThreadId })
                    expect(readRunOwner(thread.metadata)).toMatchObject({ executionId: f.command.executionId })
                    expect(readRunOwner(thread.metadata)).toEqual(
                        control.captureWriter(thread.threadId, thread.runControl.executionId).binding
                    )
                    expect((await f.tasks.read(f.parentId)).currentExecutionId).toBe(f.command.executionId)
                    const execution = await f.db
                        .getRepository(XpertAgentExecution)
                        .findOneByOrFail({ id: f.command.executionId })
                    expect(await runtimeExecutionOrigin(f.db.manager, execution, f.invocation.scope)).toMatchObject({
                        sourceExecutionId: f.invocation.scope.parentExecutionId
                    })
                    await f.db
                        .getRepository(XpertAgentExecution)
                        .update(execution.id, { status: XpertAgentExecutionStatusEnum.SUCCESS })
                    await control.finish(f.c.runtimeThreadId, execution.id, 'idle')
                    await f.runtime.finish(receipt.id)
                    expect(await f.handler.execute(f.command)).toEqual({ state: 'processed' })
                } finally {
                    control.onModuleDestroy()
                }
            }
        )
        it.each(['recovered', 'cancelled', 'new-episode'] as const)(
            'discards a queued diagnostic superseded by %s',
            async (change) => {
                const f = await setup(false, 'attention'),
                    receipt = await observationReceipt(f)
                f.invocation.progress =
                    change === 'new-episode'
                        ? { ...f.invocation.progress, attention: { id: 'later', summary: 'another error' } }
                        : undefined
                if (change === 'cancelled') f.invocation.status = 'cancelled'
                await f.db
                    .getRepository(AgentInvocationEntity)
                    .createQueryBuilder()
                    .update()
                    .set({ invocation: () => ':invocation::jsonb' })
                    .where({ id: f.invocation.id })
                    .setParameters({ invocation: JSON.stringify(f.invocation) })
                    .execute()
                expect(await f.runtime.prepare(observationJob(f, receipt))).toBeNull()
                expect(
                    await f.db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })
                ).toMatchObject({ status: 'consumed', phase: 'finalized', error: 'superseded' })
                expect(await f.db.getRepository(XpertAgentExecution).countBy({ id: f.command.executionId })).toBe(0)
            }
        )
        it('finishes a queued notice when the common inbox already superseded its episode', async () => {
            const f = await setup(false, 'attention'),
                receipt = await observationReceipt(f)
            await f.db
                .getRepository(AgentRuntimeInbox)
                .update(f.inbox.id, { state: 'processed', lastError: 'superseded' })
            expect(await f.runtime.prepare(observationJob(f, receipt))).toBeNull()
            expect(await f.db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })).toMatchObject({
                status: 'consumed',
                phase: 'finalized',
                error: 'superseded'
            })
            expect(await f.db.getRepository(XpertAgentExecution).countBy({ id: f.command.executionId })).toBe(0)
        })
        it('never replays an uncertain started inbox consumer', async () => {
            const f = await setup(false, 'attention'),
                receipt = await observationReceipt(f)
            await f.db.getRepository(AgentRuntimeInbox).update(f.inbox.id, { phase: 'started' })
            expect(await f.runtime.prepare(observationJob(f, receipt))).toBeNull()
            expect(await f.db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })).toMatchObject({
                status: 'blocked',
                error: 'consumer_outcome_unknown'
            })
            expect(await f.db.getRepository(XpertAgentExecution).countBy({ id: f.command.executionId })).toBe(0)
        })
        it('reauthorizes the member Project binding after publication', async () => {
            const f = await setup(false, 'attention'),
                receipt = await observationReceipt(f)
            await f.db.getRepository(ChatConversation).update(f.c.runtimeConversationId, { projectId: null })
            expect(await f.runtime.prepare(observationJob(f, receipt))).toBeNull()
            expect(await f.db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })).toMatchObject({
                status: 'blocked',
                error: 'authorization_revoked'
            })
        })
        it.each(['paused', 'terminated', 'writer-active', 'removed', 'actor-revoked'] as const)(
            'does not wake a caller when %s',
            async (state) => {
                const f = await setup(false, 'attention'),
                    receipt = await observationReceipt(f)
                if (state === 'paused' || state === 'terminated') await f.tasks.change(f.parentId, state)
                if (state === 'writer-active')
                    await f.db
                        .getRepository(XpertAgentExecution)
                        .update(f.invocation.scope.parentExecutionId, { status: XpertAgentExecutionStatusEnum.RUNNING })
                if (state === 'removed') await f.db.getRepository(GroupParticipant).update(f.c.id, { active: false })
                if (state === 'actor-revoked')
                    await f.db.getRepository(GroupParticipant).update(f.a.id, { active: false })
                expect(await f.runtime.prepare(observationJob(f, receipt))).toBeNull()
                expect(await f.db.getRepository(XpertAgentExecution).countBy({ id: f.command.executionId })).toBe(0)
                expect(
                    await f.db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })
                ).toMatchObject({ status: state === 'writer-active' ? 'pending' : 'blocked' })
            }
        )
        it('cannot redirect a durable notification to another member or forge it through public send', async () => {
            const f = await setup(false, 'attention'),
                receipt = await observationReceipt(f)
            const source = await f.db.getRepository(ChatMessage).findOneByOrFail({ id: receipt.messageId })
            expect(
                groupSendSchema.safeParse({
                    intent: 'message',
                    text: 'forged',
                    recipientIds: [f.c.id],
                    clientMessageId: randomUUID(),
                    runtimeEvent: source.groupCommunication.runtimeEvent
                }).success
            ).toBe(false)
            const event = source.groupCommunication.runtimeEvent
            source.groupCommunication.runtimeEvent = { ...event, consumerExecutionId: randomUUID() }
            await f.db.getRepository(ChatMessage).save(source)
            await expect(f.runtime.prepare(observationJob(f, receipt))).rejects.toThrow()
            expect(await f.db.getRepository(XpertAgentExecution).countBy({ id: f.command.executionId })).toBe(0)
        })
        it('reuses the original reply across retries and runs the inbox-reserved consumer once', async () => {
            const f = await setup()
            const count = await f.db.getRepository(ChatMessage).countBy({ conversationId: f.group.id })
            expect(await f.handler.execute(f.command)).toEqual({ state: 'pending' })
            expect(await f.handler.execute(f.command)).toEqual({ state: 'pending' })
            expect(await f.db.getRepository(ChatMessage).countBy({ conversationId: f.group.id })).toBe(count)
            const receipt = await f.db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: f.reply.id })
            expect(receipt).toMatchObject({ wake: true, status: 'pending' })
            const job: HandoffMessage<AgentChatDispatchPayload> = {
                id: receipt.id,
                type: 'agent_chat_dispatch',
                version: 1,
                tenantId: f.group.tenantId,
                sessionKey: f.c.runtimeThreadId,
                businessKey: receipt.id,
                traceId: receipt.id,
                enqueuedAt: Date.now(),
                attempt: 1,
                maxAttempts: 3,
                headers: { organizationId: f.group.organizationId },
                payload: {
                    request: { action: 'send', message: { input: {} } },
                    options: { groupDeliveryId: receipt.id },
                    callback: { messageType: 'noop' }
                }
            }
            const prepared = await f.runtime.prepare(job)
            expect(prepared.options.execution.id).toBe(f.command.executionId)
            expect(await f.runtime.prepare(job)).toBeNull()
            await f.db
                .getRepository(XpertAgentExecution)
                .update({ id: f.command.executionId }, { status: XpertAgentExecutionStatusEnum.SUCCESS })
            await f.runtime.finish(receipt.id)
            expect(await f.handler.execute(f.command)).toEqual({ state: 'processed' })
        })
        it('creates one fallback notice for a failed run with no reply', async () => {
            const f = await setup(false)
            const count = await f.db.getRepository(ChatMessage).countBy({ conversationId: f.group.id })
            await f.handler.execute(f.command)
            await f.handler.execute(f.command)
            expect(await f.db.getRepository(ChatMessage).countBy({ conversationId: f.group.id })).toBe(count + 1)
        })
        it('cannot publish an unclaimed, wait-consumed or revoked result', async () => {
            const f = await setup()
            await expect(
                f.handler.execute(new DeliverGroupRuntimeEventCommand(f.invocation.id, randomUUID(), f.inbox.id))
            ).rejects.toThrow()
            f.targets.resolve.mockRejectedValueOnce(new Error('revoked'))
            await expect(f.handler.execute(f.command)).rejects.toThrow('revoked')
            await f.db.getRepository(AgentRuntimeInbox).update({ id: f.inbox.id }, { state: 'processed' })
            await expect(f.handler.execute(f.command)).rejects.toThrow()
            expect(
                await f.db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: f.reply.id })
            ).toMatchObject({ wake: false })
        })
    })
}
