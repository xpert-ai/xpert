BEGIN;
ALTER TABLE xpert_project_pipeline_run ADD COLUMN IF NOT EXISTS context jsonb NOT NULL DEFAULT '{}';
COMMIT;
