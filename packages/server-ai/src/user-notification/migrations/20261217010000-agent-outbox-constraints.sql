/* xpert-migration
{ "dependsOn": ["ai.user-notifications.20261216020000-agent-outbox-rules"] }
*/
-- Older synchronizations could omit or remove these constraints. Never repair a table
-- found later on search_path. Leave conflicting definitions for the postcondition to reject.
DO $$
DECLARE
    type_table CONSTANT text := format('%I.%I', current_schema(), 'agent_outbox_type');
    revision_table CONSTANT text := format('%I.%I', current_schema(), 'agent_outbox_revision');
    send_table CONSTANT text := format('%I.%I', current_schema(), 'agent_outbox_send');
    tenant_table CONSTANT text := format('%I.%I', current_schema(), 'tenant');
    qualified_table text;
BEGIN
    FOREACH qualified_table IN ARRAY ARRAY[type_table, revision_table, send_table, tenant_table] LOOP
        IF NOT EXISTS (
            SELECT FROM pg_class WHERE oid = to_regclass(qualified_table) AND relkind = 'r'
        ) THEN
            RAISE EXCEPTION 'Missing outbox prerequisite: %', qualified_table USING ERRCODE = '42P01';
        END IF;
    END LOOP;

    IF NOT EXISTS (
        SELECT FROM pg_constraint WHERE conrelid = to_regclass(type_table)
          AND conname = 'agent_outbox_type_tenantId_fkey'
    ) THEN
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT "agent_outbox_type_tenantId_fkey"
            FOREIGN KEY ("tenantId") REFERENCES %s(id) ON DELETE CASCADE', type_table, tenant_table);
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_constraint WHERE conrelid = to_regclass(type_table)
          AND conname = 'agent_outbox_type_check'
    ) THEN
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT agent_outbox_type_check
            CHECK ((published IS NULL) = (live IS NULL) AND (NOT archived OR published IS NULL))', type_table);
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_constraint WHERE conrelid = to_regclass(revision_table)
          AND conname = 'agent_outbox_revision_tenantId_fkey'
    ) THEN
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT "agent_outbox_revision_tenantId_fkey"
            FOREIGN KEY ("tenantId") REFERENCES %s(id) ON DELETE CASCADE', revision_table, tenant_table);
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_constraint WHERE conrelid = to_regclass(revision_table)
          AND conname = 'agent_outbox_revision_typeId_fkey'
    ) THEN
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT "agent_outbox_revision_typeId_fkey"
            FOREIGN KEY ("typeId") REFERENCES %s(id)', revision_table, type_table);
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_constraint WHERE conrelid = to_regclass(send_table)
          AND conname = 'agent_outbox_send_tenantId_fkey'
    ) THEN
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT "agent_outbox_send_tenantId_fkey"
            FOREIGN KEY ("tenantId") REFERENCES %s(id) ON DELETE CASCADE', send_table, tenant_table);
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_constraint WHERE conrelid = to_regclass(send_table)
          AND conname = 'agent_outbox_send_typeId_fkey'
    ) THEN
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT "agent_outbox_send_typeId_fkey"
            FOREIGN KEY ("typeId") REFERENCES %s(id)', send_table, type_table);
    END IF;
END $$;
