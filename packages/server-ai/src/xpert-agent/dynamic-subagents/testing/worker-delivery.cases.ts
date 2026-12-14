import { randomUUID } from 'node:crypto'
import type { DataSource } from 'typeorm'
import type { AgentInvocationScope, AgentInvocation, HandoffMessage } from '@xpert-ai/plugin-sdk'
import { TaskControlStore, User } from '@xpert-ai/server-core'
import type { AgentInvocationStore } from '../../../agent-invocation/invocation-store'
import type { ChatConversation } from '../../../chat-conversation/conversation.entity'
import type { RuntimeMessageAccessService } from '../../../handoff/runtime-messaging/runtime-message-access.service'
import type { RuntimeMessageContinuationService } from '../../../handoff/runtime-messaging/runtime-message-continuation.service'
import type { RuntimeMessageInboxService } from '../../../handoff/runtime-messaging/runtime-message-inbox.service'
import { AgentRuntimeInbox, AgentRuntimeDelivery } from '../../../handoff/runtime-messaging/runtime-message.entity'
import { BACKGROUND_PROVIDER } from '../background-strategy'
import { WorkerReplyHandler } from '../queries/handlers/worker-reply.handler'
import { WorkerReplyQuery } from '../queries/index'

type Context = {
    database: DataSource
    store: AgentInvocationStore
    scope: AgentInvocationScope
    conversation: ChatConversation
    access: RuntimeMessageAccessService
    run: jest.Mock
    inbox: RuntimeMessageInboxService
    continuation: RuntimeMessageContinuationService
    envelope: (delivery: AgentRuntimeDelivery) => HandoffMessage
}

export function workerDeliveryCases(fixture: () => Context) {
    it('delivers a background result to one scoped follow-up despite concurrent receipt and consumption', async () => {
        const { database, store, scope, conversation, access, run, inbox, continuation, envelope } = fixture()
        const id = randomUUID(),
            now = new Date().toISOString()
        const replyTo = {
            type: 'xpert' as const,
            threadId: conversation.threadId,
            conversationId: conversation.id,
            agentKey: scope.callerAgentKey,
            xpertId: scope.callerXpertId
        }
        const invocation: AgentInvocation = {
            id,
            scope,
            status: 'running',
            revision: 0,
            createdAt: now,
            updatedAt: now,
            request: {
                callId: 'spawn_agent:dispatch',
                input: { prompt: 'check' },
                target: {
                    bindingId: 'spawn_agent',
                    provider: BACKGROUND_PROVIDER,
                    revision: 'rev',
                    configuration: {},
                    reference: scope.callerXpertId
                },
                dispatch: { version: 1, requestId: id, sourceMessageId: 'source', replyTo }
            }
        }
        const providerSource = { kind: 'builtin' as const, scopeKey: 'builtin:global' }
        expect(await store.insert({ invocation, providerSource })).toBe(true)
        expect(
            await store.replace(
                {
                    providerSource,
                    invocation: {
                        ...invocation,
                        revision: 1,
                        status: 'succeeded',
                        result: { text: 'private worker final' }
                    }
                },
                0
            )
        ).toBe(true)
        jest.spyOn(access, 'withReply').mockImplementation(async (key, owner, work) => {
            expect(key).toBe(id)
            expect(owner.ownerId).toBe(scope.userId)
            return work({
                conversation,
                invocation: (await store.read(id, scope)).invocation,
                dispatch: invocation.request.dispatch,
                user: new User({ id: scope.userId }),
                parentCreatedAt: now
            })
        })
        const delivery = await database.getRepository(AgentRuntimeDelivery).findOneByOrFail({ invocationId: id })
        await Promise.all([inbox.receive(envelope(delivery)), inbox.receive(envelope(delivery))])
        const row = await database.getRepository(AgentRuntimeInbox).findOneByOrFail({ invocationId: id })
        await Promise.all([continuation.consume(row), continuation.consume(row)])
        expect(run).toHaveBeenCalledTimes(1)
        const command = run.mock.calls[0][0]
        expect(command.request.message.input.input).toContain('background sub-agent')
        expect(JSON.stringify(command.request)).not.toContain('private worker final')
        const reader = new WorkerReplyHandler(database, access, store, new TaskControlStore(database))
        const actor = {
            ...replyTo,
            userId: scope.userId,
            tenantId: scope.tenantId,
            organizationId: scope.organizationId
        }
        const pair = await reader.execute(new WorkerReplyQuery(command.options.execution.id, actor, 'rev'))
        expect(pair).toMatchObject([{ content: '' }, { content: 'private worker final' }])
        expect(
            await reader.execute(
                new WorkerReplyQuery(command.options.execution.id, { ...actor, userId: randomUUID() }, 'rev')
            )
        ).toEqual([])
        expect(await database.getRepository(AgentRuntimeInbox).findOneByOrFail({ invocationId: id })).toMatchObject({
            state: 'processed'
        })
    })
}
