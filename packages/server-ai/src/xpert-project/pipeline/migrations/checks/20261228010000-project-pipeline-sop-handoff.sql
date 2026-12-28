-- Return only failed structural postconditions. Migration application owns DDL.
SELECT 'pipeline_sop_handoff.' || expected.name AS missing
FROM (VALUES
    ('id', 'uuid', true), ('tenantId', 'uuid', true), ('organizationId', 'uuid', false),
    ('projectId', 'uuid', true), ('createdById', 'uuid', false), ('updatedById', 'uuid', false),
    ('createdAt', 'timestamp with time zone', true), ('updatedAt', 'timestamp with time zone', true),
    ('deletedAt', 'timestamp with time zone', false), ('instanceId', 'uuid', true),
    ('runId', 'uuid', true), ('roundId', 'uuid', true), ('nodeInstanceId', 'uuid', true),
    ('idempotencyKey', 'character varying', true), ('status', 'character varying', true),
    ('sequence', 'integer', true), ('envelope', 'jsonb', true), ('receipt', 'jsonb', false),
    ('events', 'jsonb', true)
) AS expected(name, type, required)
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute a
    WHERE a.attrelid = to_regclass('xpert_project_pipeline_sop_handoff')
        AND a.attname = expected.name AND NOT a.attisdropped
        AND format_type(a.atttypid, a.atttypmod) = expected.type
        AND a.attnotnull = expected.required
)
UNION ALL
SELECT expected.name AS missing
FROM (VALUES ('pipeline_sop_handoff_project_idempotency', true), ('pipeline_sop_handoff_status', false))
    AS expected(name, is_unique)
WHERE NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE i.indrelid = to_regclass('xpert_project_pipeline_sop_handoff')
        AND c.relname = expected.name AND i.indisvalid AND i.indisunique = expected.is_unique
)
UNION ALL
SELECT expected.name AS missing
FROM (VALUES
    ('pipeline_sop_handoff_project_fk'), ('pipeline_sop_handoff_instance_scope_fk'),
    ('pipeline_sop_handoff_run_scope_fk'), ('pipeline_sop_handoff_round_scope_fk'),
    ('pipeline_sop_handoff_node_scope_fk'), ('pipeline_sop_handoff_values_check')
) AS expected(name)
WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = to_regclass('xpert_project_pipeline_sop_handoff')
        AND c.conname = expected.name AND c.convalidated
);
