-- Verification queries return only failed postconditions.
SELECT 'xpert_project_pipeline_run.context' AS missing
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('xpert_project_pipeline_run') AND attname = 'context'
      AND NOT attisdropped AND format_type(atttypid, atttypmod) = 'jsonb' AND attnotnull
);
