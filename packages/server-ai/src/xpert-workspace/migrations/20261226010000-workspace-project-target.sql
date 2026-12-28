ALTER TABLE xpert_workspace
    ADD COLUMN IF NOT EXISTS "projectId" uuid NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "IDX_xpert_workspace_project_id"
    ON xpert_workspace ("projectId")
    WHERE "projectId" IS NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'FK_xpert_workspace_project_target'
    ) THEN
        ALTER TABLE xpert_workspace
            ADD CONSTRAINT "FK_xpert_workspace_project_target"
            FOREIGN KEY ("projectId") REFERENCES xpert_project(id)
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
