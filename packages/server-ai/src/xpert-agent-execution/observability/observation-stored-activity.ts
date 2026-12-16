// Read only timestamps from the selected executions and their scoped descendants.
// JSON stays JSON until projected: old message payloads may contain escaped NULs.
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm'
import { XpertAgentExecution } from '../agent-execution.entity'
import { withCheckpointObservationActivity } from './observation-checkpoint-activity'

export function withStoredObservationActivity<Entity extends ObjectLiteral>(qb: SelectQueryBuilder<Entity>) {
    const executions = qb.connection
        .getMetadata(XpertAgentExecution)
        .tablePath.split('.')
        .map((part) => qb.escape(part))
        .join('.')
    const array = (value: string) => `CASE WHEN json_typeof(${value}) = 'array' THEN ${value} ELSE '[]'::json END`
    const text = (value: string) => `trim(both '"' from (${value})::text)`
    // PostgreSQL 15's JSON operators decode even unrelated payload strings. Replace
    // unsupported escapes in this read projection only; no message content is returned or rewritten.
    const readable = (value: string) =>
        `CASE WHEN strpos((${value})::text, '\\u') = 0 THEN ${value} ELSE regexp_replace((${value})::text, '\\\\u(0000|[dD][89aAbBcCdDeEfF][0-9a-fA-F]{2})', '\\\\ufffd', 'g')::json END`
    const valid = (value: string) =>
        `CASE WHEN ${value} >= selected."createdAt" AND ${value} >= member."createdAt"
            AND ${value} <= :storedObservationAt THEN ${value} ELSE NULL END`
    const references = ['p."executionId"', 'p."runId"', 'p."dataExecutionId"']
    // Project the few timestamp and ownership fields once. Joining the full JSON parts
    // reparses long message bodies for each reference and materializes them repeatedly.
    const object = (value: string) => `CASE WHEN json_typeof(${value})='object' THEN ${value} ELSE '{}'::json END`
    const result = qb
        .setParameter('storedObservationAt', new Date())
        .addCommonTableExpression(
            `
            SELECT selected.id AS "rootId", e.id, e."tenantId", e."organizationId", e."threadId",
                e."createdAt", e."completedAt", e.status, e.category, e.type
            FROM observation_records selected JOIN ${executions} e ON e.id = selected.id
                AND e."tenantId" = selected."__tenantId" AND e."organizationId" = selected."__organizationId"
            UNION
            SELECT parent."rootId", e.id, e."tenantId", e."organizationId", e."threadId",
                e."createdAt", e."completedAt", e.status, e.category, e.type
            FROM observation_members parent JOIN ${executions} e ON e."parentId" = parent.id
                AND e."tenantId" = parent."tenantId" AND e."organizationId" = parent."organizationId"
        `,
            'observation_members',
            { materialized: true }
        )
        .addCommonTableExpression(
            `
            SELECT member."rootId",
                MAX(GREATEST(${valid('member."createdAt"')}, ${valid('member."completedAt"')}))
                    FILTER (WHERE member.id <> member."rootId" AND member.status <> 'pending') AS "lastChildAt",
                MAX(${valid('member."createdAt"')}) FILTER (WHERE member.category = 'workflow' AND member.type = 'tool' AND member.status <> 'pending') AS "lastToolStartedAt",
                MAX(${valid('member."completedAt"')}) FILTER (WHERE member.category = 'workflow' AND member.type = 'tool') AS "lastToolCompletedAt"
            FROM observation_members member JOIN observation_records selected ON selected.id = member."rootId"
            GROUP BY member."rootId"
        `,
            'observation_record_times',
            { materialized: true }
        )
        .addCommonTableExpression(
            `
            SELECT member."rootId", member.id, s.snapshot
            FROM observation_members member JOIN chat_run_display_snapshot s ON s."runId" = member.id
                AND s."threadId" = member."threadId" AND s."tenantId" = member."tenantId"
                AND s."organizationId" = member."organizationId"
        `,
            'observation_snapshots',
            { materialized: true }
        )
        .addCommonTableExpression(
            `
            SELECT member."rootId", member.id, ${readable('m.content')} AS content, ${readable('m.events')} AS events
            FROM observation_members member JOIN chat_message m ON m."executionId" = member.id
                AND m."tenantId" = member."tenantId" AND m."organizationId" = member."organizationId"
            WHERE m.role IN ('ai', 'assistant') AND m."deletedAt" IS NULL
            UNION ALL
            SELECT s."rootId", s.id, message->'content', message->'events'
            FROM observation_snapshots s CROSS JOIN LATERAL json_array_elements(${array("(s.snapshot->'messages')::json")}) message
            WHERE (message->'role')::text IN ('"ai"', '"assistant"') AND ${text("message->'executionId'")} = s.id::text
        `,
            'observation_messages',
            { materialized: false }
        )
        .addCommonTableExpression(
            `
            SELECT m."rootId", p."executionId", p."runId", d."executionId" AS "dataExecutionId",
                CASE WHEN NOT entry.step THEN p.created_date END AS event,
                CASE WHEN entry.step THEN p.created_date
                     WHEN p.type::text='"component"' AND d.category::text='"Tool"' THEN d.created_date END AS started,
                CASE WHEN entry.step AND p.status::text IN ('"success"', '"fail"', '"canceled"') THEN p.end_date
                     WHEN NOT entry.step AND p.type::text='"component"' AND d.category::text='"Tool"'
                       AND d.status::text IN ('"success"', '"fail"', '"canceled"') THEN d.end_date END AS ended
            FROM observation_messages m
            CROSS JOIN LATERAL (
                SELECT value, false AS step FROM json_array_elements(${array('m.content')})
                UNION ALL
                SELECT value, true AS step FROM json_array_elements(${array('m.events')})
            ) entry
            CROSS JOIN LATERAL json_to_record(${object('entry.value')}) p(
                type json, category json, "executionId" json, "runId" json, data json,
                created_date json, status json, end_date json)
            CROSS JOIN LATERAL json_to_record(${object('p.data')}) d(
                "executionId" json, category json, created_date json, status json, end_date json)
            WHERE (NOT entry.step AND p.type::text IN ('"text"', '"reasoning"', '"component"', '"file_activity"'))
                OR (entry.step AND p.category::text = '"Tool"')
        `,
            'observation_message_parts',
            { materialized: true }
        )
        .addCommonTableExpression(
            `
            SELECT p."rootId", p.event, p.started, p.ended
            FROM observation_message_parts p
            ${references
                .map(
                    (value, index) => `LEFT JOIN observation_members owned_${index}
                ON owned_${index}."rootId" = p."rootId" AND owned_${index}.id::text = ${text(value)}`
                )
                .join('\n')}
            WHERE ${references
                .map(
                    (value, index) => `(${value} IS NULL OR (${value})::text = 'null' OR owned_${index}.id IS NOT NULL)`
                )
                .join(' AND ')}
        `,
            'observation_owned_parts',
            { materialized: true }
        )
        .addCommonTableExpression(
            `
            SELECT p."rootId", point.kind, ${text('point.value')} AS time
            FROM observation_owned_parts p CROSS JOIN LATERAL (VALUES
                ('event', p.event), ('toolStart', p.started), ('toolEnd', p.ended)
            ) point(kind, value)
            WHERE json_typeof(point.value) = 'string' AND length(point.value::text) <= 80
            UNION ALL
            SELECT s."rootId", 'event', s.snapshot->>'lastEventAt' FROM observation_snapshots s
            WHERE jsonb_typeof(s.snapshot->'lastEventAt') = 'string' AND length(s.snapshot->>'lastEventAt') <= 80
        `,
            'observation_message_times'
        )
        .addCommonTableExpression(
            `
            SELECT "rootId", jsonb_agg(DISTINCT jsonb_build_object('kind', kind, 'time', time)) AS points
            FROM observation_message_times GROUP BY "rootId"
        `,
            'observation_event_times',
            { materialized: true }
        )
        .leftJoin('observation_record_times', 'stored', 'stored."rootId" = records.id')
        .leftJoin('observation_event_times', 'events', 'events."rootId" = records.id')
    return withCheckpointObservationActivity(result)
}
