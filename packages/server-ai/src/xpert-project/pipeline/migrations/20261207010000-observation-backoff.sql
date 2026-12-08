ALTER TABLE xpert_project_pipeline_operation
    ADD COLUMN IF NOT EXISTS "unchangedObservations" integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS pipeline_operation_project_lease
    ON xpert_project_pipeline_operation ("projectId", "leaseExpiresAt")
    WHERE "leaseExpiresAt" IS NOT NULL;
