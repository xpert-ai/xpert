-- Apply before upgrading the API and workers. No existing reminder acquires a recipient rule.
CREATE TABLE IF NOT EXISTS agent_outbox_type (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "tenantId" uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
 "organizationId" uuid NOT NULL, "assistantId" uuid NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(),
 key varchar NOT NULL, version int NOT NULL, published int, draft jsonb NOT NULL, live jsonb,
 archived boolean NOT NULL DEFAULT false, "editorId" uuid NOT NULL, "editedAt" timestamptz NOT NULL,
 CHECK ((published IS NULL) = (live IS NULL) AND (NOT archived OR published IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_outbox_type_key ON agent_outbox_type ("tenantId","organizationId","assistantId",key);
CREATE TABLE IF NOT EXISTS agent_outbox_revision (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "tenantId" uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
 "organizationId" uuid NOT NULL, "assistantId" uuid NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(),
 "typeId" uuid NOT NULL REFERENCES agent_outbox_type(id), version int NOT NULL, "actorId" uuid NOT NULL,
 operation varchar NOT NULL, snapshot jsonb, "deliveryId" uuid, "attemptId" uuid
);
CREATE INDEX IF NOT EXISTS ix_outbox_revision ON agent_outbox_revision ("typeId",version);
CREATE TABLE IF NOT EXISTS agent_outbox_send (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "tenantId" uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
 "organizationId" uuid NOT NULL, "assistantId" uuid NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(),
 "typeId" uuid REFERENCES agent_outbox_type(id), version int NOT NULL, "actorId" uuid NOT NULL,
 "callKey" varchar NOT NULL, fingerprint varchar NOT NULL, name varchar NOT NULL, "executionId" varchar,
 test boolean NOT NULL DEFAULT false, source jsonb, recipients int NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_outbox_call ON agent_outbox_send ("tenantId","organizationId","assistantId","actorId","callKey");
CREATE INDEX IF NOT EXISTS ix_outbox_send_history ON agent_outbox_send ("tenantId","organizationId","assistantId","createdAt",id);
CREATE INDEX IF NOT EXISTS ix_outbox_send_quota ON agent_outbox_send ("typeId","createdAt");

ALTER TABLE agent_output_message ADD COLUMN IF NOT EXISTS route jsonb;
ALTER TABLE agent_output_message DROP CONSTRAINT IF EXISTS ck_agent_output_origin,
 ADD CONSTRAINT ck_agent_output_origin CHECK (
    (route IS NULL AND assistant IS NULL AND "bindingId" IS NOT NULL AND "bindingRevision" IS NOT NULL) OR
    (route IS NULL AND assistant IS NOT NULL AND jsonb_typeof(assistant) = 'object' AND "bindingId" IS NULL AND "bindingRevision" IS NULL AND
    plugin = 'platform.agent-outbox' AND kind = 'assistant.notification') OR
    (route IS NOT NULL AND jsonb_typeof(route) = 'object' AND route ? 'sendId' AND route ? 'rows' AND
    assistant IS NULL AND "bindingId" IS NULL AND "bindingRevision" IS NULL AND
    plugin = 'platform.agent-outbox' AND kind LIKE 'assistant.outbox.%')
 );
CREATE INDEX IF NOT EXISTS ix_outbox_send_targets ON agent_output_message ((route->>'sendId')) WHERE route IS NOT NULL;
