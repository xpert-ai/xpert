// Read only scoped receipt timestamps. Tool payloads and control identities never leave this boundary.
// An unsettled receipt is not a heartbeat and does not exempt a run from inactivity assessment.
import { z } from 'zod/v3'
import type { SelectQueryBuilder } from 'typeorm'
import type { ExecutionObservationActivity } from '@xpert-ai/contracts'
import { ExecutionControl } from '../../execution-control/execution-control.entity'
import { XpertAgentExecution } from '../agent-execution.entity'
import { RUN_LEASE_KEY } from '../../chat-conversation/thread-run-lease'

export function joinObservationActivity(qb: SelectQueryBuilder<XpertAgentExecution>) {
    return qb.leftJoin(
        ExecutionControl,
        'activityOwner',
        'activityOwner.executionId = e.id AND activityOwner.tenantId = e.tenantId AND activityOwner.organizationId = e.organizationId'
    )
}

/** Apply after filtering and pagination. Materialize receipts and ancestry before joining the selected records,
 * otherwise a lateral join can rescan the selected set for every member of the same control root. */
export function selectObservationActivity(qb: SelectQueryBuilder<XpertAgentExecution>) {
    const controls = qb.connection
        .getMetadata(ExecutionControl)
        .tablePath.split('.')
        .map((part) => qb.escape(part))
        .join('.')
    const orders = Object.entries(qb.expressionMap.orderBys).map(([field, order]) =>
        typeof order === 'string' ? `${field} ${order}` : `${field} ${order.order} ${order.nulls ?? ''}`
    )
    const selected = qb
        .clone()
        .addSelect('e.tenantId', '__tenantId')
        .addSelect('e.organizationId', '__organizationId')
        .addSelect('activityOwner.rootExecutionId', '__rootId')
        .addSelect(
            `jsonb_build_object(
            'startedAt', CASE WHEN "activityOwner"."createdAt" IS NOT NULL THEN GREATEST("activityOwner"."createdAt", e."createdAt") ELSE NULL END,
            'ownerLeaseRenewedAt', CASE WHEN thread.metadata->'${RUN_LEASE_KEY}'->>'executionId' = e.id::text
                AND thread."runControl"->>'executionId' = e.id::text THEN thread.metadata->'${RUN_LEASE_KEY}'->>'renewedAt' ELSE NULL END,
            'ownerLeaseExpiresAt', CASE WHEN thread.metadata->'${RUN_LEASE_KEY}'->>'executionId' = e.id::text
                AND thread."runControl"->>'executionId' = e.id::text THEN thread.metadata->'${RUN_LEASE_KEY}'->>'expiresAt' ELSE NULL END,
            'waitState', CASE WHEN thread."runControl"->>'executionId' = e.id::text
                AND thread."runControl"->>'state' IN ('paused', 'input_wait') THEN thread."runControl"->>'state' ELSE NULL END
        )`,
            '__activity'
        )
    if (orders.length) selected.addSelect(`ROW_NUMBER() OVER (ORDER BY ${orders.join(', ')})`, '__order')

    const result = qb
        .createQueryBuilder()
        .addCommonTableExpression(selected, 'observation_records', { materialized: true })
        .addCommonTableExpression(
            `
            SELECT DISTINCT "__tenantId", "__organizationId", "__rootId"
            FROM observation_records WHERE "__rootId" IS NOT NULL`,
            'observation_roots',
            { materialized: true }
        )
        .addCommonTableExpression(
            `
            SELECT root."tenantId", root."organizationId", root."executionId" AS "rootId",
                receipt->>'executionId' AS "executionId",
                MAX(receipt->>'startedAt') AS "lastToolStartedAt",
                MAX(receipt->>'settledAt') FILTER (WHERE receipt->>'settled' = 'true') AS "lastToolCompletedAt",
                COUNT(*) FILTER (WHERE receipt->>'settled' = 'false') AS "openToolCalls"
            FROM observation_roots selected
            JOIN ${controls} root ON root."executionId" = selected."__rootId"
                AND root."tenantId" = selected."__tenantId" AND root."organizationId" = selected."__organizationId"
            CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(root.work) = 'array'
                THEN root.work ELSE '[]'::jsonb END) receipt
            GROUP BY root."tenantId", root."organizationId", root."executionId", receipt->>'executionId'
        `,
            'observation_receipts',
            { materialized: true }
        )
        .addCommonTableExpression(
            `
            SELECT receipts.*, ancestor.value AS "ancestorId"
            FROM observation_receipts receipts
            JOIN ${controls} member ON member."executionId"::text = receipts."executionId"
                AND member."rootExecutionId" = receipts."rootId"
                AND member."tenantId" = receipts."tenantId" AND member."organizationId" = receipts."organizationId"
            CROSS JOIN LATERAL (SELECT DISTINCT value FROM jsonb_array_elements_text(
                CASE WHEN jsonb_typeof(member.ancestors) = 'array' THEN member.ancestors ELSE '[]'::jsonb END)) ancestor
        `,
            'observation_ancestors',
            { materialized: true }
        )
        .addCommonTableExpression(
            `
            SELECT selected.id, MAX(receipts."lastToolStartedAt") AS "lastToolStartedAt",
                MAX(receipts."lastToolCompletedAt") AS "lastToolCompletedAt",
                SUM(receipts."openToolCalls") AS "openToolCalls"
            FROM observation_ancestors receipts
            JOIN observation_records selected ON selected.id::text = receipts."ancestorId"
                AND selected."__rootId" = receipts."rootId"
                AND selected."__tenantId" = receipts."tenantId" AND selected."__organizationId" = receipts."organizationId"
            GROUP BY selected.id
        `,
            'observation_activity'
        )
        .select('records.*')
        .addSelect(
            `records."__activity" || jsonb_build_object('receipts', jsonb_build_object(
            'lastToolStartedAt', activity."lastToolStartedAt", 'lastToolCompletedAt', activity."lastToolCompletedAt",
            'openToolCalls', COALESCE(activity."openToolCalls", 0)))`,
            'activity'
        )
        .from('observation_records', 'records')
        .leftJoin('observation_activity', 'activity', 'activity.id = records.id')
    if (orders.length) result.orderBy('records."__order"', 'ASC')
    return result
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
