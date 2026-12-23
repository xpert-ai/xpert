import { Logger } from '@nestjs/common'
import { EntityManager, IsNull } from 'typeorm'
import { ChatConversation } from '../../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../../chat-conversation/conversation-thread.entity'
import { XpertAgentExecution } from '../../../xpert-agent-execution/agent-execution.entity'
import type { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'
import type { ProjectPipelineOperationEntity } from '../persistence/pipeline.entity'

const logger = new Logger('PipelineAssistantIdentity')

// The control plane can follow a continuation. The dispatch still belongs to the
// original execution pinned by the operation, even if the Assistant is republished.
async function originalIdentity(manager: EntityManager, operation: ProjectPipelineOperationEntity) {
    const intent = operation.assistantIntent
    if (!intent) return
    const { actor, projectId } = operation.context
    return manager
        .createQueryBuilder(XpertAgentExecution, 'run')
        .select(['run.id', 'run.threadId', 'run.agentKey'])
        .innerJoin(
            ChatConversation,
            'chat',
            `chat.id = :conversationId AND chat."projectId" = :projectId AND chat."xpertId" = run."xpertId"
             AND chat."tenantId" = run."tenantId" AND chat."organizationId" IS NOT DISTINCT FROM run."organizationId"
             AND chat."createdById" = run."createdById"`,
            { conversationId: intent.conversationId, projectId }
        )
        .leftJoin(
            ChatConversationThread,
            'branch',
            `branch."conversationId" = chat.id AND branch."threadId" = run."threadId"
             AND branch."tenantId" = run."tenantId" AND branch."organizationId" IS NOT DISTINCT FROM run."organizationId"`
        )
        .where({
            id: intent.executionId,
            tenantId: actor.tenantId,
            organizationId: actor.organizationId ?? IsNull(),
            createdById: intent.userId ?? actor.userId,
            xpertId: intent.xpertId
        })
        .andWhere('(run."threadId" = chat."threadId" OR branch.id IS NOT NULL)')
        .getOne()
}

/** The store has already matched the receipt to the immutable dispatch intent. */
export async function bindPipelineAssistantIdentity(
    manager: EntityManager,
    operation: ProjectPipelineOperationEntity,
    attempts: XpertProjectTaskExecution[]
) {
    const execution = operation.receipt?.execution
    if (execution?.kind !== 'assistant_task') return
    // The launch receipt can precede the chat handler assigning the default Agent.
    // Try once at attachment and once at settlement, never on intervening polls.
    const pending = attempts.filter(
        (item) =>
            (!item.agentExecutionId || (operation.terminalObservedAt && !item.completedAt)) &&
            (!item.agentKey || !item.threadId)
    )
    if (!pending.length) return
    const original = await originalIdentity(manager, operation)
    if (!original?.agentKey || !original.threadId) {
        if (operation.terminalObservedAt) logger.warn('Original Assistant execution identity unavailable at settlement')
        return
    }
    for (const item of pending) {
        if (
            (item.agentKey && item.agentKey !== original.agentKey) ||
            (item.threadId && item.threadId !== original.threadId)
        ) {
            logger.warn('Preserving conflicting task execution identity')
            continue
        }
        item.agentKey = original.agentKey
        item.threadId = original.threadId
    }
}
