-- Platform-owned SOP Handoff envelope, receipt and lifecycle event boundary.
CREATE TABLE IF NOT EXISTS xpert_project_pipeline_sop_handoff (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "tenantId" uuid NOT NULL, "organizationId" uuid, "projectId" uuid NOT NULL,
    "createdById" uuid, "updatedById" uuid,
    "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(), "deletedAt" timestamptz,
    "instanceId" uuid NOT NULL, "runId" uuid NOT NULL, "roundId" uuid NOT NULL, "nodeInstanceId" uuid NOT NULL,
    "idempotencyKey" varchar NOT NULL, status varchar NOT NULL, sequence integer NOT NULL DEFAULT 0,
    envelope jsonb NOT NULL, receipt jsonb, events jsonb NOT NULL DEFAULT '[]'
);
CREATE UNIQUE INDEX IF NOT EXISTS pipeline_sop_handoff_project_idempotency
    ON xpert_project_pipeline_sop_handoff ("projectId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS pipeline_sop_handoff_status
    ON xpert_project_pipeline_sop_handoff ("projectId", status)
    WHERE "deletedAt" IS NULL;
DO $$ DECLARE item record; BEGIN
    FOR item IN SELECT * FROM (VALUES
        ('pipeline_sop_handoff_project_fk', 'FOREIGN KEY ("projectId") REFERENCES xpert_project(id) ON DELETE CASCADE'),
        ('pipeline_sop_handoff_instance_scope_fk', 'FOREIGN KEY ("instanceId", "projectId") REFERENCES xpert_project_pipeline_instance(id, "projectId") ON DELETE CASCADE'),
        ('pipeline_sop_handoff_run_scope_fk', 'FOREIGN KEY ("runId", "projectId") REFERENCES xpert_project_pipeline_run(id, "projectId") ON DELETE CASCADE'),
        ('pipeline_sop_handoff_round_scope_fk', 'FOREIGN KEY ("roundId", "projectId") REFERENCES xpert_project_pipeline_round(id, "projectId") ON DELETE CASCADE'),
        ('pipeline_sop_handoff_node_scope_fk', 'FOREIGN KEY ("nodeInstanceId", "projectId") REFERENCES xpert_project_pipeline_node(id, "projectId") ON DELETE CASCADE'),
        ('pipeline_sop_handoff_values_check', 'CHECK (sequence >= 0 AND status IN (''requested'',''dispatched'',''accepted'',''in_progress'',''completed'',''blocked'',''failed'',''retrying'',''rejected'',''cancelled'',''expired''))')
    ) AS required(name, definition) LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='xpert_project_pipeline_sop_handoff'::regclass AND conname=item.name) THEN
            EXECUTE format('ALTER TABLE xpert_project_pipeline_sop_handoff ADD CONSTRAINT %I %s', item.name, item.definition);
        END IF;
    END LOOP;
END $$;
