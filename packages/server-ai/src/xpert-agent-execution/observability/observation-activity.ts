// Read only scoped receipt timestamps. Tool payloads and control identities never leave this boundary.
// Attributed graph writes may extend lastActivityAt, never exact callback fields or lease renewal times.
import { z } from 'zod/v3'
import type { SelectQueryBuilder } from 'typeorm'
import type { ExecutionObservationActivity } from '@xpert-ai/contracts'
import { ExecutionControl } from '../../execution-control/execution-control.entity'
import { XpertAgentExecution } from '../agent-execution.entity'
import { withStoredObservationActivity } from './observation-stored-activity'

export function joinObservationActivity(qb: SelectQueryBuilder<XpertAgentExecution>) {
    return qb
        .leftJoin(
            ExecutionControl,
            'activityOwner',
            'activityOwner.executionId = e.id AND activityOwner.tenantId = e.tenantId AND activityOwner.organizationId = e.organizationId'
        )
        .leftJoin(
            'chat_run_display_snapshot',
            'activityEvents',
            '"activityEvents"."runId" = e.id AND "activityEvents"."threadId" = e.threadId AND "activityEvents"."tenantId" = e.tenantId AND "activityEvents"."organizationId" = e.organizationId'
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
            'lastEventAt', "activityEvents".snapshot->>'lastEventAt',
            'waitState', CASE WHEN thread."runControl"->>'executionId' = e.id::text
                AND thread."runControl"->>'state' IN ('paused', 'input_wait') THEN thread."runControl"->>'state' ELSE NULL END
        )`,
            '__activity'
        )
    if (orders.length) selected.addSelect(`ROW_NUMBER() OVER (ORDER BY ${orders.join(', ')})`, '__order')

    const result = qb
        .createQueryBuilder()
        .addCommonTableExpression(selected, 'observation_records', { recursive: true, materialized: true })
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
                MAX(receipt->>'settledAt') FILTER (WHERE receipt->>'settled' = 'true' AND receipt->>'resolution' IS DISTINCT FROM 'owner_lost') AS "lastToolCompletedAt"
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
                MAX(receipts."lastToolCompletedAt") AS "lastToolCompletedAt"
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
            'lastToolStartedAt', activity."lastToolStartedAt", 'lastToolCompletedAt', activity."lastToolCompletedAt"),
            'notBefore', records."createdAt", 'stored', jsonb_build_object(
                'lastChildAt', stored."lastChildAt", 'lastToolStartedAt', stored."lastToolStartedAt",
                'lastToolCompletedAt', stored."lastToolCompletedAt", 'lastCheckpointAt', checkpoint_activity."lastCheckpointAt",
                'points', COALESCE(events.points, '[]'::jsonb)))`,
            'activity'
        )
        .from('observation_records', 'records')
        .leftJoin('observation_activity', 'activity', 'activity.id = records.id')
    if (orders.length) result.orderBy('records."__order"', 'ASC')
    return withStoredObservationActivity(result)
}

const rawActivitySchema = z.object({
    startedAt: z.coerce.date().nullable(),
    waitState: z.enum(['paused', 'input_wait']).nullable(),
    lastEventAt: z.string().nullable().optional(),
    notBefore: z.coerce.date().optional(),
    stored: z
        .object({
            lastChildAt: z.string().nullable(),
            lastToolStartedAt: z.string().nullable(),
            lastToolCompletedAt: z.string().nullable(),
            lastCheckpointAt: z.string().nullable().optional(),
            points: z.array(z.object({ kind: z.enum(['event', 'toolStart', 'toolEnd']), time: z.string() }))
        })
        .optional(),
    receipts: z.object({
        lastToolStartedAt: z.string().nullable(),
        lastToolCompletedAt: z.string().nullable()
    })
})

export function observationActivity(value: unknown): ExecutionObservationActivity {
    const empty: ExecutionObservationActivity = {
        lastToolStartedAt: null,
        lastToolCompletedAt: null,
        lastActivityAt: null,
        coverage: 'unavailable',
        waitState: null,
        lastEventAt: null
    }
    const parsed = rawActivitySchema.safeParse(value)
    if (!parsed.success) return empty
    const { startedAt, waitState, receipts, stored, notBefore } = parsed.data
    const observedAt = Date.now()
    const time = (value: string | null) => {
        const parsed = z.string().datetime({ offset: true }).safeParse(value)
        if (!parsed.success) return null
        const stamp = Date.parse(parsed.data)
        return Number.isFinite(stamp) && stamp <= observedAt && (!notBefore || stamp >= notBefore.getTime())
            ? new Date(stamp).toISOString()
            : null
    }
    const latest = (values: (string | null | undefined)[]) =>
        values
            .map((value) => time(value ?? null))
            .filter((value): value is string => value !== null)
            .sort()
            .at(-1) ?? null
    const points = (kind: 'event' | 'toolStart' | 'toolEnd') =>
        stored?.points.filter((point) => point.kind === kind).map((point) => point.time) ?? []
    const lastToolStartedAt = latest([receipts.lastToolStartedAt, stored?.lastToolStartedAt, ...points('toolStart')])
    const lastToolCompletedAt = latest([
        receipts.lastToolCompletedAt,
        stored?.lastToolCompletedAt,
        ...points('toolEnd')
    ])
    const lastEventAt = latest([parsed.data.lastEventAt, ...points('event')])
    const lastActivityAt = latest([
        startedAt?.toISOString(),
        stored?.lastChildAt,
        stored?.lastCheckpointAt,
        lastToolStartedAt,
        lastToolCompletedAt,
        lastEventAt
    ])
    return {
        lastToolStartedAt,
        lastToolCompletedAt,
        lastEventAt,
        lastActivityAt,
        coverage: lastActivityAt ? 'partial' : 'unavailable',
        waitState
    }
}
