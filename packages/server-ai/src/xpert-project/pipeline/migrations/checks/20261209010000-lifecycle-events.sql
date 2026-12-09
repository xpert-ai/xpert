-- Return only failed structural postconditions; never expose business rows.
SELECT 'pipeline_run_origin' AS missing
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('xpert_project_pipeline_run') AND attname = 'origin'
        AND atttypid = 'jsonb'::regtype AND NOT attisdropped
)
UNION ALL
SELECT 'pipeline_event_delivery.' || expected.name AS missing
FROM (VALUES
    ('id', 'uuid', true), ('tenantId', 'uuid', true), ('organizationId', 'uuid', false),
    ('projectId', 'uuid', true), ('auditId', 'uuid', true), ('eventId', 'uuid', true),
    ('runId', 'uuid', true), ('executionId', 'uuid', true), ('state', 'character varying', true),
    ('leaseId', 'uuid', false), ('leaseUntil', 'timestamp with time zone', false),
    ('nextAttemptAt', 'timestamp with time zone', true), ('lastError', 'character varying', false),
    ('createdAt', 'timestamp with time zone', true), ('updatedAt', 'timestamp with time zone', true),
    ('deletedAt', 'timestamp with time zone', false), ('createdById', 'uuid', false), ('updatedById', 'uuid', false)
) AS expected(name, type, required)
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute a
    WHERE a.attrelid = to_regclass('xpert_project_pipeline_event_delivery') AND a.attname = expected.name
        AND NOT a.attisdropped AND format_type(a.atttypid, a.atttypmod) = expected.type
        AND a.attnotnull = expected.required
)
UNION ALL
SELECT expected.name AS missing
FROM (VALUES
    ('pipeline_event_pending', false), ('pipeline_event_delivery_event', true),
    ('pipeline_event_delivery_execution', true)
) AS expected(name, is_unique)
WHERE NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE i.indrelid = to_regclass('xpert_project_pipeline_event_delivery')
        AND c.relname = expected.name AND i.indisvalid AND i.indisunique = expected.is_unique
)
UNION ALL
SELECT expected.name AS missing
FROM (VALUES ('pipeline_event_delivery_project_fk'), ('pipeline_event_delivery_event_scope_fk'),
    ('pipeline_event_delivery_run_scope_fk'), ('pipeline_event_delivery_values_check')) AS expected(name)
WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = to_regclass('xpert_project_pipeline_event_delivery')
        AND c.conname = expected.name AND c.convalidated
);
