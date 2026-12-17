import { In, type EntityManager } from 'typeorm'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { AgentInvocationEntity } from '../../../agent-invocation/invocation.entity'
import { ChatConversationThread } from '../../../chat-conversation/conversation-thread.entity'
import { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'

/** Lock every branch in the conversation before a retry or recovery. A fork may be
 * running even after the original execution has been interrupted and settled. */
export async function recoveryConversationSettled(
    manager: EntityManager,
    c: ProjectPipelineContext,
    conversationId: string,
    originalThreadId?: string
): Promise<boolean> {
    const { projectId: _projectId, ...scope } = projectionScope(c)
    const threads = await manager.find(ChatConversationThread, {
        where: { ...scope, conversationId },
        select: { threadId: true, status: true, runControl: true },
        order: { threadId: 'ASC' },
        ...(manager.queryRunner?.isTransactionActive ? { lock: { mode: 'pessimistic_read' as const } } : {})
    })
    if (
        !threads.length ||
        (originalThreadId !== undefined && !threads.some((thread) => thread.threadId === originalThreadId)) ||
        threads.some((thread) => thread.runControl || !['idle', 'error', 'interrupted'].includes(thread.status))
    )
        return false
    const attempts = await manager.find(XpertProjectTaskExecution, {
        where: { ...projectionScope(c), conversationId },
        select: { dispatchState: true, invocationId: true }
    })
    if (attempts.some((item) => item.dispatchState === 'pending')) return false
    const ids = new Set(attempts.flatMap((item) => (item.invocationId ? [item.invocationId] : [])))
    if (!ids.size) return true
    const invocations = await manager.find(AgentInvocationEntity, { where: { ...scope, id: In([...ids]) } })
    return (
        invocations.length === ids.size &&
        invocations.every(
            (item) =>
                ['succeeded', 'failed', 'cancelled'].includes(item.invocation.status) &&
                item.invocation.controlEvidence?.state === 'settled'
        )
    )
}
