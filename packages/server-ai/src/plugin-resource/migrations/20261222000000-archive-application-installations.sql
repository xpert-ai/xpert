-- Keep historical references on the original row. Only live installations claim a scope.
ALTER TABLE plugin_application_installation ADD COLUMN IF NOT EXISTS "archivedAt" timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS "IDX_plugin_application_active_scope"
    ON plugin_application_installation ("tenantId", "pluginName", "appName", "scopeKey")
    WHERE "archivedAt" IS NULL;

-- Only retire the previous TypeORM index on this table, even with a multi-schema search path.
DO $$
DECLARE previous_index regclass;
BEGIN
    SELECT i.indexrelid INTO previous_index
    FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE i.indrelid = 'plugin_application_installation'::regclass
      AND c.relname = 'IDX_d2b7d40456e4c0c1cc30ae4421'
      AND i.indisunique AND i.indpred IS NULL;
    IF previous_index IS NOT NULL THEN
        EXECUTE format('DROP INDEX %s', previous_index);
    END IF;
END $$;
