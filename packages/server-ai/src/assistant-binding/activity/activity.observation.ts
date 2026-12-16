import type { DataSource } from 'typeorm'
import type { ExecutionObservationRecord } from '@xpert-ai/contracts'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { observationBase, readObservationFacts } from '../../xpert-agent-execution/observability/observation-query'
import type { ActivityRow } from './activity.sources'
import type { ActivityQuery } from './activity.schema'
import type { ActivityAccess } from './activity.projection'

export type NativeObservation = Pick<ExecutionObservationRecord, 'id' | 'status' | 'activity' | 'assessment'>

// Only exact, owned execution links qualify. Never follow a parent execution from a
// provider call or service, and never send an organization-wide observation to the user.
export async function observeActivity(
    db: Pick<DataSource, 'getRepository'>,
    scope: { tenantId: string; organizationId: string; userId: string },
    rows: ActivityRow[],
    access: ActivityAccess,
    query: ActivityQuery,
    observedAt: number
) {
    const targets = rows.filter((r) => {
        if (!r.nativeId || r.nativeId !== r.execution || (r.project && !access.projects.has(r.project))) return false
        if (
            query.mode === 'history' &&
            query.selected !== 'execution/' + r.nativeId &&
            query.selected !== r.kind + '/' + r.id
        )
            return false
        // An explicit pause or interruption already determines the badge. Lists
        // still need its timestamps for sorting and the native run detail.
        if (query.mode === 'badges' && !usesAssessment(r)) return false
        if (r.kind === 'thread') return !!r.assistant && access.assistants.has(r.assistant)
        return r.kind === 'task' && !!r.project && r.own && !r.invocation
    })
    if (!targets.length) return
    const ids = [...new Set(targets.map((r) => r.nativeId))]
    const qb = observationBase(db.getRepository(XpertAgentExecution), scope)
        .andWhere('e.createdById = :userId', { userId: scope.userId })
        .andWhere('e.id = ANY(:activityExecutionIds::uuid[])', { activityExecutionIds: ids })
    const facts = await readObservationFacts(qb, observedAt)
    const byId = new Map(facts.map((f) => [f.id, f]))
    for (const row of targets) {
        const fact = byId.get(row.nativeId!)
        if (!fact) continue
        const { id, status, activity, assessment } = fact
        row.observation = { id, status, activity, assessment }
        row.progress = activity.lastActivityAt ? new Date(activity.lastActivityAt) : null
    }
}

function usesAssessment(row: ActivityRow) {
    if (row.kind === 'thread') return row.status === 'busy'
    return row.kind === 'task' && !!row.nativeId && row.own && ['queued', 'running'].includes(row.status)
}

export function activityStatus(row: ActivityRow) {
    return usesAssessment(row) ? (row.observation?.assessment.state ?? 'unverified') : row.status
}
