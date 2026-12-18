// An invocation is a separate control task between the two execution tasks.
// Only a synchronous built-in call with a matching child ledger can share the lost owner's fence.
import type { EntityManager } from 'typeorm'
import type { ExecutionTaskControl } from '@xpert-ai/server-core'
import type { ExecutionControl } from '../execution-control/execution-control.entity'
import { AgentInvocationEntity } from './invocation.entity'
import { invocationCanRelease, isBuiltinInlineGraph, nativeGraphCancellation } from './invocation-control-evidence'
import { parseInvocationControlRecord } from './invocation-control-record'
import { TypeOrmAgentInvocationStore } from './typeorm-invocation.store'

export async function prepareInlineRecovery(
    manager: EntityManager,
    task: ExecutionTaskControl,
    family: ExecutionTaskControl[],
    controls: Map<string, ExecutionControl>,
    local: Set<string>,
    force: boolean
) {
    if (task.policy !== 'attached' || !task.drainOnPause || task.state !== 'running' || !task.claim) return null
    const parent = family.find((entry) => entry.id === task.parentId)
    const children = family.filter((entry) => entry.parentId === task.id)
    const child = children[0]
    if (
        parent?.kind !== 'execution' ||
        !parent.currentExecutionId ||
        !local.has(parent.currentExecutionId) ||
        children.length !== 1 ||
        child?.kind !== 'execution' ||
        child.currentExecutionId !== task.resourceId ||
        !local.has(task.resourceId) ||
        controls.get(task.resourceId)?.ownership.parentExecutionId !== parent.currentExecutionId
    )
        return null

    const row = await manager.findOne(AgentInvocationEntity, {
        where: { id: task.resourceId, tenantId: task.tenantId, organizationId: task.organizationId },
        lock: { mode: 'pessimistic_write' }
    })
    if (!row) return null
    const invocation = parseInvocationControlRecord(row.invocation)
    const { id, scope, revision } = invocation
    if (
        id !== task.resourceId ||
        revision !== row.revision ||
        scope.tenantId !== task.tenantId ||
        scope.organizationId !== task.organizationId ||
        scope.userId !== row.ownerId ||
        scope.parentExecutionId !== parent.currentExecutionId ||
        !isBuiltinInlineGraph(row, id) ||
        invocation.handle ||
        invocation.request.dispatch ||
        invocation.control ||
        invocation.interaction ||
        invocation.runnerTermination ||
        invocation.reportedOutcome ||
        !['running', 'cancelling'].includes(invocation.status) ||
        (!force && !(Date.parse(invocation.startPendingUntil ?? '') <= Date.now()))
    )
        return null

    // Stage all candidates before writing any of them. A missing receipt elsewhere must defer the entire family.
    return async () => {
        const now = new Date().toISOString()
        const next = {
            ...invocation,
            ...nativeGraphCancellation(id, id, invocation.error),
            status: 'cancelled' as const,
            reportedOutcome: 'cancelled' as const,
            startPendingId: undefined,
            startPendingUntil: undefined,
            completedAt: now,
            updatedAt: now,
            revision: revision + 1
        }
        if (!invocationCanRelease(next)) throw new Error('Invalid inline cancellation evidence')
        return TypeOrmAgentInvocationStore.replaceInTransaction(
            manager,
            { invocation: next, providerSource: row.providerSource },
            revision
        )
    }
}
