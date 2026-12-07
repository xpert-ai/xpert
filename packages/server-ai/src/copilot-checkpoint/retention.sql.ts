// A namespace head is read implicitly by the saver. Message and recovery anchors are explicit.
// Scope arrays compare nullable tenant/organization IDs exactly, including in hash joins.
// Only metadata is decoded here; the large serialized channel state is never loaded.
export function checkpointProtectionCte(
    inRange: (alias: string) => string,
    policy?: string,
    selectedIds?: '$3' | '$7'
) {
    return `WITH RECURSIVE ${policy ? policy + ',' : ''} checkpoints AS MATERIALIZED (
    SELECT c.id, ARRAY[c."tenantId"::text, c."organizationId"::text, c.thread_id] AS scope,
           c.checkpoint_ns AS ns, c.checkpoint_id AS key, (${inRange('c')}) AS in_range,
           CASE WHEN COALESCE(c.type, 'json') = 'json'
                THEN convert_from(c.metadata, 'UTF8')::jsonb->'parents' END AS parents
    FROM copilot_checkpoint c
    ${selectedIds ? `WHERE c.thread_id IN (SELECT thread_id FROM copilot_checkpoint WHERE id = ANY(${selectedIds}::uuid[]))` : ''}
), refs AS MATERIALIZED (
    SELECT ARRAY[m."tenantId"::text, m."organizationId"::text, ref->>'threadId'] AS scope,
           ref->>'checkpointNs' AS ns, ref->>'checkpointId' AS key, m."createdInThreadId" AS owner
    FROM chat_message m
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(m."outputCheckpoint"->'checkpoints', '[]')
        || jsonb_build_array(m."outputCheckpoint"->'checkpoint', m."inputCheckpoint"->'checkpoint')) ref
    WHERE m."deletedAt" IS NULL AND ref <> 'null'::jsonb
    UNION ALL
    SELECT ARRAY[e."tenantId"::text, e."organizationId"::text, e."threadId"],
           ref->>'checkpointNs', ref->>'checkpointId', e."threadId"
    FROM xpert_agent_execution e
    CROSS JOIN LATERAL jsonb_array_elements(jsonb_build_array(
        e.metadata#>'{recovery,input}', e.metadata#>'{recovery,latest}')) ref
    WHERE e.status IN ('pending', 'running', 'interrupted', 'error')
      AND e.metadata#>>'{recovery,version}' = '1' AND ref->>'threadId' = e."threadId"
    UNION ALL
    SELECT ARRAY[t."tenantId"::text, t."organizationId"::text, t."runControl"#>>'{checkpoint,threadId}'],
           t."runControl"#>>'{checkpoint,checkpointNs}', t."runControl"#>>'{checkpoint,checkpointId}', t."threadId"
    FROM chat_conversation_thread t WHERE jsonb_typeof(t."runControl"->'checkpoint') = 'object'
), anchors AS MATERIALIZED (
    SELECT r.scope, r.owner, c.id FROM refs r LEFT JOIN checkpoints c USING (scope, ns, key)
), dependencies AS MATERIALIZED (
    SELECT c.scope, c.id AS child, p.id AS parent FROM checkpoints c
    CROSS JOIN LATERAL jsonb_each_text(CASE WHEN jsonb_typeof(c.parents) = 'object' THEN c.parents END) dep
    LEFT JOIN checkpoints p ON p.scope = c.scope AND p.ns = dep.key AND p.key = dep.value
), uncertain AS MATERIALIZED (
    -- Without a unique, resolvable coordinate the smallest safe fallback is the scoped thread.
    SELECT scope FROM checkpoints WHERE jsonb_typeof(parents) IS DISTINCT FROM 'object'
    UNION SELECT scope FROM checkpoints GROUP BY scope, ns, key HAVING count(*) > 1
    UNION SELECT scope FROM dependencies WHERE parent IS NULL
    UNION SELECT ARRAY[scope[1], scope[2], COALESCE(scope[3], owner)] FROM anchors WHERE id IS NULL
), heads AS (
    SELECT DISTINCT ON (scope, ns) id FROM checkpoints ORDER BY scope, ns, key DESC
), roots AS (
    SELECT id FROM heads
    UNION ALL SELECT id FROM checkpoints WHERE NOT in_range
    UNION ALL SELECT id FROM anchors WHERE id IS NOT NULL
    UNION ALL SELECT c.id FROM checkpoints c JOIN uncertain u ON u.scope = c.scope
    UNION ALL SELECT c.id FROM checkpoints c JOIN chat_conversation_thread thread
        ON thread."threadId" = c.scope[3] AND thread."runControl" IS NOT NULL
    UNION ALL SELECT c.id FROM checkpoints c JOIN xpert_agent_execution e
        ON (c.scope, c.ns, c.key) = (ARRAY[e."tenantId"::text, e."organizationId"::text, e."threadId"],
            COALESCE(e."checkpointNs", ''), e."checkpointId")
    UNION ALL SELECT c.id FROM checkpoints c JOIN copilot_checkpoint_writes w
        ON (c.scope, c.ns, c.key) = (ARRAY[w."tenantId"::text, w."organizationId"::text, w.thread_id],
            w.checkpoint_ns, w.checkpoint_id)
       WHERE NOT (${inRange('w')})
), protected_checkpoints(id) AS (
    -- parent_id orders historical steps. Only metadata.parents carries dependencies between snapshots.
    SELECT id FROM roots UNION
    SELECT d.parent FROM protected_checkpoints p JOIN dependencies d ON d.child = p.id WHERE d.parent IS NOT NULL
)`
}

export const checkpointProtectionJoin = 'LEFT JOIN protected_checkpoints protected ON protected.id = c.id'

function buildRetentionDaysSql() {
    return `
COALESCE(
	CASE
        WHEN td.value ~ '^[1-9][0-9]{0,8}$' AND td.value::int <= $4::int THEN td.value::int
	END,
	$3::int
)`
}

export function buildCandidateBatchSql(recheck = false) {
    const policy = `policy AS (
        SELECT now() - make_interval(days => ${buildRetentionDaysSql()}) AS cutoff
        FROM tenant_setting te LEFT JOIN tenant_setting td
          ON td."tenantId" = te."tenantId" AND td.name = $2
        WHERE te."tenantId" = $6::uuid AND te.name = $1
          AND lower(COALESCE(te.value, '')) IN ('1', 'true', 'yes', 'on')
    )`
    const expired = (alias: string) => `${alias}."createdAt" < (SELECT cutoff FROM policy)`
    return `${checkpointProtectionCte(expired, policy, recheck ? '$7' : undefined)}
        SELECT c.id FROM copilot_checkpoint c ${checkpointProtectionJoin}
        WHERE ${expired('c')} AND protected.id IS NULL ${recheck ? 'AND c.id = ANY($7::uuid[])' : ''}
        ORDER BY c."createdAt", c.id LIMIT $5::int`
}

// Writers creating references and the collector must see a consistent set until the batch commits.
export const checkpointRetentionLocks = [
    'LOCK TABLE chat_message, chat_conversation_thread, xpert_agent_execution IN SHARE MODE',
    'LOCK TABLE copilot_checkpoint, copilot_checkpoint_writes IN SHARE ROW EXCLUSIVE MODE'
]

// Inspect stored sizes only for the bounded candidate set; never deserialize channel state.
export function buildCandidatePayloadSizesSql() {
    return `WITH candidates AS MATERIALIZED (
        SELECT c.id, c."tenantId", c."organizationId", c.thread_id, c.checkpoint_ns, c.checkpoint_id,
            COALESCE(pg_column_size(c.checkpoint), 0)::bigint + COALESCE(pg_column_size(c.metadata), 0)::bigint AS bytes
        FROM copilot_checkpoint c WHERE c.id = ANY($1::uuid[])
    )
    SELECT c.id, (c.bytes + COALESCE(sum(pg_column_size(w.value)::bigint), 0))::text AS "payloadBytes"
    FROM candidates c LEFT JOIN copilot_checkpoint_writes w
        ON w."tenantId" IS NOT DISTINCT FROM c."tenantId"
        AND w."organizationId" IS NOT DISTINCT FROM c."organizationId"
        AND w.thread_id = c.thread_id
        AND w.checkpoint_ns IS NOT DISTINCT FROM c.checkpoint_ns
        AND w.checkpoint_id = c.checkpoint_id
    GROUP BY c.id, c.bytes`
}

export function buildDeleteWritesByCheckpointIdsSql() {
    return `
WITH candidates AS (
	SELECT "tenantId", "organizationId", thread_id, checkpoint_ns, checkpoint_id
	FROM copilot_checkpoint
	WHERE id = ANY($1::uuid[])
),
deleted AS (
	DELETE FROM copilot_checkpoint_writes w
	USING candidates c
	WHERE w."tenantId" IS NOT DISTINCT FROM c."tenantId"
		AND w."organizationId" IS NOT DISTINCT FROM c."organizationId"
		AND w.thread_id = c.thread_id
		AND w.checkpoint_ns IS NOT DISTINCT FROM c.checkpoint_ns
		AND w.checkpoint_id = c.checkpoint_id
	RETURNING 1
)
SELECT count(*)::int AS count
FROM deleted
`
}

export function buildDeleteCheckpointsByIdsSql() {
    return `
WITH deleted AS (
	DELETE FROM copilot_checkpoint
	WHERE id = ANY($1::uuid[])
	RETURNING 1
)
SELECT count(*)::int AS count
FROM deleted
`
}
