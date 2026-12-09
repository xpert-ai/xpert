ALTER TABLE xpert_project_pipeline_run ADD COLUMN IF NOT EXISTS origin jsonb;
CREATE TABLE IF NOT EXISTS xpert_project_pipeline_event_delivery (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "tenantId" uuid NOT NULL, "organizationId" uuid, "projectId" uuid NOT NULL,
    "createdById" uuid, "updatedById" uuid,
    "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(), "deletedAt" timestamptz,
    "auditId" uuid NOT NULL REFERENCES xpert_project_pipeline_event(id) ON DELETE CASCADE,
    "eventId" uuid NOT NULL UNIQUE,
    "runId" uuid NOT NULL REFERENCES xpert_project_pipeline_run(id) ON DELETE CASCADE,
    "executionId" uuid NOT NULL UNIQUE,
    state varchar NOT NULL,
    "leaseId" uuid, "leaseUntil" timestamptz,
    "nextAttemptAt" timestamptz NOT NULL DEFAULT now(), "lastError" varchar
);
CREATE INDEX IF NOT EXISTS pipeline_event_pending ON xpert_project_pipeline_event_delivery ("nextAttemptAt")
    WHERE state IN ('pending', 'admitted') AND "deletedAt" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS pipeline_event_project_identity ON xpert_project_pipeline_event (id, "projectId");
CREATE UNIQUE INDEX IF NOT EXISTS pipeline_event_delivery_event ON xpert_project_pipeline_event_delivery ("eventId");
CREATE UNIQUE INDEX IF NOT EXISTS pipeline_event_delivery_execution ON xpert_project_pipeline_event_delivery ("executionId");
DO $$ DECLARE item record; BEGIN
    FOR item IN SELECT * FROM (VALUES
        ('pipeline_event_delivery_project_fk', 'FOREIGN KEY ("projectId") REFERENCES xpert_project(id) ON DELETE CASCADE'),
        ('pipeline_event_delivery_event_scope_fk', 'FOREIGN KEY ("auditId", "projectId") REFERENCES xpert_project_pipeline_event(id, "projectId") ON DELETE CASCADE'),
        ('pipeline_event_delivery_run_scope_fk', 'FOREIGN KEY ("runId", "projectId") REFERENCES xpert_project_pipeline_run(id, "projectId") ON DELETE CASCADE'),
        ('pipeline_event_delivery_values_check', 'CHECK (state IN (''pending'',''admitted'',''settled'',''blocked''))')
    ) AS required(name, definition) LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='xpert_project_pipeline_event_delivery'::regclass AND conname=item.name) THEN
            EXECUTE format('ALTER TABLE xpert_project_pipeline_event_delivery ADD CONSTRAINT %I %s', item.name, item.definition);
        END IF;
    END LOOP;
END $$;
