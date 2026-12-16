-- An Assistant reminder is owned by a conversation. Plugin outputs retain their original event binding.
ALTER TABLE agent_output_message
    ADD COLUMN IF NOT EXISTS assistant jsonb,
    ALTER COLUMN "bindingId" DROP NOT NULL,
    ALTER COLUMN "bindingRevision" DROP NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid = 'agent_output_message'::regclass
          AND conname = 'ck_agent_output_origin'
    ) THEN
        ALTER TABLE agent_output_message ADD CONSTRAINT ck_agent_output_origin CHECK (
            (assistant IS NULL AND "bindingId" IS NOT NULL AND "bindingRevision" IS NOT NULL) OR
            (assistant IS NOT NULL AND jsonb_typeof(assistant) = 'object' AND
             "bindingId" IS NULL AND "bindingRevision" IS NULL AND
             plugin = 'platform.agent-outbox' AND kind = 'assistant.notification')
        );
    END IF;
END $$;
