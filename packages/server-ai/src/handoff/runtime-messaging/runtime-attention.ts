// Attention and result claims never share a consumption key. Only an ended model
// turn that still owns the thread may yield its settling slot for a diagnostic.
import type { AgentRuntimeContinuationClaim, AgentRuntimeEvent } from '@xpert-ai/plugin-sdk'
import { XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import type { EntityManager } from 'typeorm'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import type { AuthorizedRuntimeReply } from './runtime-message-access.service'

export function runtimeClaimMatchesEvent(claim: AgentRuntimeContinuationClaim, event: AgentRuntimeEvent) {
    return event.kind === 'attention'
        ? 'attentionId' in claim &&
              claim.attentionId === event.attention.id &&
              claim.observationRevision === event.revision
        : (event.kind === 'result' || event.kind === 'input_request') &&
              'resultRevision' in claim &&
              claim.resultRevision === event.revision
}

export async function canContinueSettlingAttention(
    manager: EntityManager,
    thread: ChatConversationThread,
    reply: Pick<AuthorizedRuntimeReply, 'invocation' | 'dispatch'>,
    ownerExecutionId: string
) {
    const control = thread.runControl
    if (control?.state !== 'settling' || !control.pendingFinish || control.executionId !== ownerExecutionId)
        return false
    const execution = await manager.findOneBy(XpertAgentExecution, {
        id: ownerExecutionId,
        tenantId: reply.invocation.scope.tenantId,
        organizationId: reply.invocation.scope.organizationId,
        createdById: reply.invocation.scope.userId,
        threadId: reply.dispatch.replyTo.threadId
    })
    return (
        execution &&
        [
            XpertAgentExecutionStatusEnum.SUCCESS,
            XpertAgentExecutionStatusEnum.ERROR,
            XpertAgentExecutionStatusEnum.TIMEOUT
        ].includes(execution.status)
    )
}
