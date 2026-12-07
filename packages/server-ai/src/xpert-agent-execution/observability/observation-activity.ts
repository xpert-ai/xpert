// Read only scoped receipt timestamps. Tool payloads and control identities never leave this boundary.
// An unsettled receipt is not a heartbeat and does not exempt a run from inactivity assessment.
import { z } from 'zod/v3'
import type { SelectQueryBuilder } from 'typeorm'
import type { ExecutionObservationActivity } from '@xpert-ai/contracts'
import { ExecutionControl } from '../../execution-control/execution-control.entity'
import { XpertAgentExecution } from '../agent-execution.entity'
import { RUN_LEASE_KEY } from '../../chat-conversation/thread-run-lease'

export function joinObservationActivity(qb: SelectQueryBuilder<XpertAgentExecution>) {
    return qb
        .leftJoin(
            ExecutionControl,
            'activityOwner',
            'activityOwner.executionId = e.id AND activityOwner.tenantId = e.tenantId AND activityOwner.organizationId = e.organizationId'
        )
        .leftJoin(
            ExecutionControl,
            'receiptRoot',
            'receiptRoot.executionId = activityOwner.rootExecutionId AND receiptRoot.tenantId = e.tenantId AND receiptRoot.organizationId = e.organizationId'
        )
}

export function selectObservationActivity(qb: SelectQueryBuilder<XpertAgentExecution>) {
    const members = qb
        .subQuery()
        .select('member."executionId"::text')
        .from(ExecutionControl, 'member')
        .where('member."tenantId" = e."tenantId" AND member."organizationId" = e."organizationId"')
        .andWhere('member."rootExecutionId" = "activityOwner"."rootExecutionId"')
        .andWhere('member.ancestors @> jsonb_build_array(e.id::text)')
        .getQuery()
    return qb.addSelect(
        `jsonb_build_object(
        'startedAt', CASE WHEN "activityOwner"."createdAt" IS NOT NULL THEN GREATEST("activityOwner"."createdAt", e."createdAt") ELSE NULL END,
        'ownerLeaseRenewedAt', CASE WHEN thread.metadata->'${RUN_LEASE_KEY}'->>'executionId' = e.id::text
            AND thread."runControl"->>'executionId' = e.id::text THEN thread.metadata->'${RUN_LEASE_KEY}'->>'renewedAt' ELSE NULL END,
        'ownerLeaseExpiresAt', CASE WHEN thread.metadata->'${RUN_LEASE_KEY}'->>'executionId' = e.id::text
            AND thread."runControl"->>'executionId' = e.id::text THEN thread.metadata->'${RUN_LEASE_KEY}'->>'expiresAt' ELSE NULL END,
        'waitState', CASE WHEN thread."runControl"->>'executionId' = e.id::text
            AND thread."runControl"->>'state' IN ('paused', 'input_wait') THEN thread."runControl"->>'state' ELSE NULL END,
        'receipts', (SELECT jsonb_build_object(
            'lastToolStartedAt', MAX(receipt->>'startedAt'),
            'lastToolCompletedAt', MAX(receipt->>'settledAt') FILTER (WHERE receipt->>'settled' = 'true'),
            'openToolCalls', COUNT(*) FILTER (WHERE receipt->>'settled' = 'false'))
            FROM jsonb_array_elements(CASE WHEN jsonb_typeof("receiptRoot".work) = 'array'
                THEN "receiptRoot".work ELSE '[]'::jsonb END) receipt
            WHERE receipt->>'executionId' IN ${members})
    )`,
        'activity'
    )
}

const rawActivitySchema = z.object({
    startedAt: z.coerce.date().nullable(),
    waitState: z.enum(['paused', 'input_wait']).nullable(),
    ownerLeaseRenewedAt: z.string().nullable().optional(),
    ownerLeaseExpiresAt: z.string().nullable().optional(),
    receipts: z.object({
        lastToolStartedAt: z.string().nullable(),
        lastToolCompletedAt: z.string().nullable(),
        openToolCalls: z.number().int().nonnegative()
    })
})

export function observationActivity(value: unknown): ExecutionObservationActivity {
    const empty: ExecutionObservationActivity = {
        lastToolStartedAt: null,
        lastToolCompletedAt: null,
        lastActivityAt: null,
        coverage: 'unavailable',
        waitState: null,
        openToolCalls: null
    }
    const parsed = rawActivitySchema.safeParse(value)
    if (!parsed.success) return empty
    const { startedAt, waitState, receipts } = parsed.data
    const time = (value: string | null) => {
        const parsed = z.string().datetime({ offset: true }).safeParse(value)
        return parsed.success && Number.isFinite(Date.parse(parsed.data)) ? new Date(parsed.data).toISOString() : null
    }
    const lastToolStartedAt = time(receipts.lastToolStartedAt)
    const lastToolCompletedAt = time(receipts.lastToolCompletedAt)
    const ownerLeaseRenewedAt = time(parsed.data.ownerLeaseRenewedAt ?? null)
    const ownerLeaseExpiresAt = time(parsed.data.ownerLeaseExpiresAt ?? null)
    const times = [startedAt?.toISOString(), lastToolStartedAt, lastToolCompletedAt, ownerLeaseRenewedAt].filter(
        (v): v is string => !!v
    )
    return {
        lastToolStartedAt,
        lastToolCompletedAt,
        ownerLeaseRenewedAt,
        ownerLeaseExpiresAt,
        lastActivityAt: times.length ? new Date(Math.max(...times.map(Date.parse))).toISOString() : null,
        coverage: times.length ? 'partial' : 'unavailable',
        waitState,
        openToolCalls: startedAt ? receipts.openToolCalls : null
    }
}
