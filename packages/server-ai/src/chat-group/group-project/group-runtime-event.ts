// Invariants: public metadata is only a locator. Admission requires the exact scoped
// inbox claim, original caller and current observation; an active writer is never stolen.
import type { EntityManager } from 'typeorm'
import type { ChatGroupRuntimeEvent } from '@xpert-ai/contracts'
import {
    agentInvocationDispatchContextSchema,
    agentRuntimeContinuationClaimSchema,
    agentRuntimeEventSchema
} from '@xpert-ai/plugin-sdk'
import { TaskControlStore } from '@xpert-ai/server-core'
import { AgentInvocationEntity } from '../../agent-invocation/invocation.entity'
import { sameInvocationData } from '../../agent-invocation/invocation-runtime'
import { AgentRuntimeInbox } from '../../handoff/runtime-messaging/runtime-message.entity'
import {
    canContinueSettlingAttention,
    runtimeClaimMatchesEvent
} from '../../handoff/runtime-messaging/runtime-attention'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { clearRunLease } from '../../chat-conversation/thread-run-lease'
import { GroupParticipant } from '../group.entity'
import { groupDenied } from '../group.errors'

export async function readGroupRuntimeEvent(
    manager: EntityManager,
    input: {
        inboxId: string
        invocationId: string
        executionId: string
    },
    lock = false
) {
    const inbox = await manager.findOne(AgentRuntimeInbox, {
        where: { id: input.inboxId, invocationId: input.invocationId },
        ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {})
    })
    if (
        !inbox ||
        (inbox.state !== 'processing' &&
            !(inbox.state === 'processed' && inbox.lastError === 'superseded' && inbox.phase !== 'started'))
    )
        throw groupDenied()
    const claim = agentRuntimeContinuationClaimSchema.parse(inbox.claim)
    const event = agentRuntimeEventSchema.parse(inbox.event)
    if (
        claim.invocationId !== input.invocationId ||
        claim.consumer.type !== 'follow_up' ||
        claim.consumer.executionId !== input.executionId ||
        !runtimeClaimMatchesEvent(claim, event) ||
        (event.kind !== 'attention' && event.kind !== 'result')
    )
        throw groupDenied()
    const record = await manager.findOne(AgentInvocationEntity, {
        where: {
            id: inbox.invocationId,
            tenantId: inbox.tenantId,
            organizationId: inbox.organizationId,
            ownerId: inbox.ownerId
        },
        ...(lock ? { lock: { mode: 'pessimistic_read' as const } } : {})
    })
    if (!record) throw groupDenied()
    const invocation = record.invocation
    const dispatch = agentInvocationDispatchContextSchema.parse(invocation.request.dispatch)
    const task = dispatch.projectTask
    if (
        !task ||
        task.projectId !== invocation.scope.projectId ||
        dispatch.replyTo.type === 'project_agent' ||
        dispatch.replyTo.xpertId !== invocation.scope.callerXpertId ||
        dispatch.replyTo.agentKey !== invocation.scope.callerAgentKey ||
        dispatch.replyTo.conversationId !== invocation.scope.conversationId ||
        invocation.id !== inbox.invocationId ||
        invocation.scope.userId !== inbox.ownerId ||
        invocation.scope.tenantId !== inbox.tenantId ||
        invocation.scope.organizationId !== inbox.organizationId ||
        !sameInvocationData(claim.recipient, dispatch.replyTo) ||
        event.invocationId !== invocation.id ||
        event.revision > invocation.revision
    )
        throw groupDenied()
    const notification: ChatGroupRuntimeEvent = {
        inboxId: inbox.id,
        invocationId: invocation.id,
        consumerExecutionId: input.executionId,
        revision: event.revision,
        projectId: task.projectId,
        projectTaskId: task.projectTaskId,
        taskExecutionId: task.taskExecutionId,
        ...(event.kind === 'attention' ? { kind: 'attention', attentionId: event.attention.id } : { kind: 'result' })
    }
    return { inbox, claim, event, invocation, dispatch, task, notification }
}

export async function admitGroupRuntimeEvent(
    manager: EntityManager,
    tasks: TaskControlStore,
    notice: ChatGroupRuntimeEvent,
    member: GroupParticipant,
    thread: ChatConversationThread,
    userId: string
) {
    const origin = await readGroupRuntimeEvent(
        manager,
        {
            inboxId: notice.inboxId,
            invocationId: notice.invocationId,
            executionId: notice.consumerExecutionId
        },
        true
    )
    const { invocation, dispatch, inbox } = origin
    const target = dispatch.replyTo
    if (
        !sameInvocationData(origin.notification, notice) ||
        target.type === 'project_agent' ||
        target.xpertId !== member.subjectId ||
        target.conversationId !== member.runtimeConversationId ||
        target.threadId !== member.runtimeThreadId ||
        thread.threadId !== target.threadId ||
        invocation.scope.userId !== userId ||
        invocation.scope.tenantId !== member.tenantId ||
        invocation.scope.organizationId !== member.organizationId
    )
        throw groupDenied()
    if (inbox.phase === 'started') return { state: 'blocked' as const, error: 'consumer_outcome_unknown' }
    if (inbox.state === 'processed') return { state: 'superseded' as const }
    if (
        notice.kind === 'attention' &&
        (invocation.status !== 'running' ||
            invocation.control ||
            invocation.progress?.attention?.id !== notice.attentionId)
    )
        return { state: 'superseded' as const }
    if (origin.event.kind === 'result' && origin.event.status !== invocation.status) throw groupDenied()
    const parent = await tasks.execution(invocation.scope.parentExecutionId, manager)
    const intent = parent ? await tasks.desired(parent.id, manager) : 'running'
    if (intent !== 'running')
        return { state: 'blocked' as const, error: intent === 'terminated' ? 'user_stopped' : 'awaiting_user' }
    if (thread.status === 'busy') {
        if (
            !(await canContinueSettlingAttention(
                manager,
                thread,
                origin,
                parent?.currentExecutionId ?? invocation.scope.parentExecutionId
            ))
        )
            return { state: 'pending' as const }
        clearRunLease(thread)
        thread.encryptedRunContext = null
    }
    if (parent) await tasks.bind(parent.currentExecutionId, notice.consumerExecutionId, manager)
    await manager.update(AgentRuntimeInbox, { id: inbox.id, phase: 'reserved' }, { phase: 'started' })
    return { state: 'admitted' as const, agentKey: target.agentKey }
}
