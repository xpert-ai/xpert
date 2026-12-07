SELECT 'pipeline_operation_unchangedObservations' AS missing
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('xpert_project_pipeline_operation')
        AND attname = 'unchangedObservations' AND atttypid = 'int4'::regtype
        AND attnotnull AND NOT attisdropped
)
UNION ALL
SELECT 'pipeline_operation_project_lease' AS missing
WHERE NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE i.indrelid = to_regclass('xpert_project_pipeline_operation')
        AND c.relname = 'pipeline_operation_project_lease' AND i.indisvalid
);
