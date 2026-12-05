SELECT 1 / COUNT(*) FROM information_schema.columns
WHERE table_name = 'xpert_project_pipeline_run' AND column_name = 'context'
  AND data_type = 'jsonb' AND is_nullable = 'NO';
