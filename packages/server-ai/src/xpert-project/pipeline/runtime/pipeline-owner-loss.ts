import type { ExecutionControlEvidence } from '@xpert-ai/contracts'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { ExecutionTaskControl } from '@xpert-ai/server-core'
import { In, IsNull, Not, type EntityManager } from 'typeorm'
import { invocationCanRelease } from '../../../agent-invocation/invocation-control-evidence'
import { AgentInvocationEntity } from '../../../agent-invocation/invocation.entity'
import { recoveryConversationSettled } from '../recovery/pipeline-recovery-runtime'
import type { ProjectPipelineOperationEntity } from '../persistence/pipeline.entity'
import { ExecutionControl } from '../../../execution-control/execution-control.entity'
import { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'

type PlatformControl = Extract<ExecutionControlEvidence, { source?: 'platform' }>
type Interruption = 'stopped' | 'observing' | 'reconcile_only' | 'tool_interrupted' | 'failed'

/** Inspect only host-owned records for the interrupted attempt. The public cancellation
 * receipt alone neither proves owner loss nor authorizes a second execution. */
export async function inspectPipelineInterruption(
    manager: EntityManager,
    context: ProjectPipelineContext,
    control: PlatformControl,
    conversationId: string
): Promise<Interruption> {
    const { executionId, threadId, taskId, rootId } = control
    const scope = { tenantId: context.actor.tenantId, organizationId: context.actor.organizationId ?? IsNull() }
    const inspect = async (tx: EntityManager): Promise<Interruption> => {
        const record = await tx.findOne(ExecutionControl, {
            where: {
                ...scope,
                executionId,
                threadId,
                rootExecutionId: executionId,
                graphEnded: true,
                desired: 'terminated'
            },
            lock: { mode: 'pessimistic_read' }
        })
        if (record?.terminationCause !== 'owner_lost') return 'stopped'
        const task = await tx.findOneBy(ExecutionTaskControl, {
            ...scope,
            id: taskId,
            rootId,
            kind: 'execution',
            threadId,
            currentExecutionId: executionId,
            revision: control.revision,
            state: 'completed',
            desired: 'terminated'
        })
        if (!task || !task.attempts.includes(control.subject.id) || !task.attempts.includes(executionId))
            return 'stopped'
        const parents = task.ancestors.filter((id) => id !== taskId)
        if (
            parents.length &&
            (await tx.countBy(ExecutionTaskControl, {
                ...scope,
                rootId,
                id: In(parents),
                desired: 'running'
            })) !== parents.length
        )
            return 'stopped'

        // Project dispatch can commit before the Invocation is attached to the task tree.
        // The Pipeline mints a private conversation for each operation, including resumed attempts.
        const dispatches = await tx.find(XpertProjectTaskExecution, {
            where: { ...scope, projectId: context.projectId, conversationId, dispatchState: Not(IsNull()) },
            select: { invocationId: true, dispatchState: true },
            withDeleted: true
        })
        if (dispatches.some((row) => row.dispatchState !== 'submitted' || !row.invocationId)) return 'observing'
        const children = await tx
            .createQueryBuilder(ExecutionTaskControl, 'child')
            .where({ ...scope, rootId, id: Not(taskId) })
            .andWhere('child.ancestors @> :ancestor::jsonb', { ancestor: JSON.stringify([taskId]) })
            .getMany()
        if (children.some((child) => child.state !== 'completed')) return 'observing'
        const ids = new Set([
            ...dispatches.map((row) => row.invocationId),
            ...children.filter((child) => child.kind === 'invocation').map((child) => child.resourceId)
        ])
        const calls = await tx
            .createQueryBuilder(AgentInvocationEntity, 'call')
            .where(scope)
            .andWhere(
                `(call.invocation->'scope'->>'parentExecutionId' IN (:...attempts)
                OR call.invocation->'scope'->>'conversationId' = :conversationId
                ${ids.size ? 'OR call.id IN (:...ids)' : ''})`,
                { attempts: task.attempts, conversationId, ids: [...ids] }
            )
            .getMany()
        for (const call of calls) {
            if (call.id !== call.invocation.id || !invocationCanRelease(call.invocation)) return 'observing'
            ids.delete(call.id)
        }
        if (ids.size) return 'observing'
        // Never extend a human decision about a local tool to delegated work or other executions.
        if (calls.length || children.length || dispatches.length || task.attempts.length !== 1) return 'reconcile_only'
        const missing = record.work.filter((work) => !work.settled || work.resolution !== 'callback' || !work.settledAt)
        if (missing.length) {
            // A fenced tool has no completion receipt. Only explicit review of an isolated
            // operation may permit a new attempt. Historical or ambiguous evidence stays blocked.
            if (
                missing.length === 1 &&
                missing[0].resolution === 'owner_lost' &&
                !missing[0].settledAt &&
                record.work.every((work) => work.executionId === executionId && work.startedAt && work.settled)
            )
                return 'tool_interrupted'
            return 'reconcile_only'
        }
        return 'failed'
    }
    return manager.queryRunner?.isTransactionActive ? inspect(manager) : manager.transaction('REPEATABLE READ', inspect)
}

/** Revalidate at query time and under the project lock at command time. A stale action cannot
 * override a new stop, a new thread owner, or newly discovered work. */
export async function pipelineRecoveryAccess(
    manager: EntityManager,
    c: ProjectPipelineContext,
    row: ProjectPipelineOperationEntity
): Promise<'ready' | 'review_isolated' | 'reconcile_only' | 'unavailable'> {
    const receipt = row.receipt
    if (
        receipt?.status !== 'failed' ||
        !['ASSISTANT_OWNER_LOST', 'ASSISTANT_OWNER_LOST_UNCONFIRMED'].includes(receipt.code)
    ) {
        // Other failures still require a quiescent conversation for administrative recovery.
        if (row.assistantIntent && !(await recoveryConversationSettled(manager, c, row.assistantIntent.conversationId)))
            return 'unavailable'
        return 'ready'
    }
    if (
        row.cancelRequestedAt ||
        receipt.control?.source !== 'platform' ||
        receipt.control.state !== 'settled' ||
        receipt.control.desired !== 'terminated' ||
        receipt.execution?.kind !== 'assistant_task' ||
        receipt.control.subject.id !== row.id ||
        receipt.execution.executionId !== row.id
    )
        return 'unavailable'
    const { conversationId } = receipt.execution
    // The intent is private and is not selected for graph queries or ordinary retries.
    // Both still have the host-validated conversation and original thread on the receipt.
    if (
        (row.assistantIntent && row.assistantIntent.conversationId !== conversationId) ||
        !(await recoveryConversationSettled(manager, c, conversationId, receipt.control.threadId))
    )
        return 'unavailable'
    const result = await inspectPipelineInterruption(manager, c, receipt.control, conversationId)
    if (result === 'stopped' || result === 'observing') return 'unavailable'
    if (
        result === 'tool_interrupted' &&
        receipt.code === 'ASSISTANT_OWNER_LOST_UNCONFIRMED' &&
        receipt.execution.status === 'failed' &&
        receipt.control.executionId === row.id &&
        row.assistantIntent?.executionId === row.id &&
        row.assistantIntent.xpertId === receipt.execution.xpertId &&
        row.assistantIntent.publishedVersion === receipt.execution.publishedVersion
    )
        return 'review_isolated'
    return result === 'failed' && receipt.code === 'ASSISTANT_OWNER_LOST' ? 'ready' : 'reconcile_only'
}
