WITH snapshot AS (
    SELECT oid FROM pg_class
    WHERE relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = current_schema())
      AND relname = 'plugin_marketplace_public_snapshot' AND relkind = 'r'
), expected(name, kind, modifier) AS (
    -- PostgreSQL stores the four-byte varlena header in the varchar type modifier.
    VALUES ('source_key', 'varchar'::regtype, 64 + 4),
           ('catalog', 'jsonb'::regtype, -1),
           ('fetched_at', 'timestamptz'::regtype, -1)
)
SELECT 'plugin_marketplace_public_snapshot.' || expected.name AS missing
FROM expected
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute a JOIN snapshot s ON s.oid = a.attrelid
    WHERE a.attname = expected.name AND a.atttypid = expected.kind AND a.atttypmod = expected.modifier
      AND a.attnotnull AND NOT a.attisdropped AND NOT a.atthasdef
)
UNION ALL
SELECT 'plugin_marketplace_public_snapshot_pkey'
WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN snapshot s ON s.oid = c.conrelid
    JOIN pg_attribute a ON a.attrelid = s.oid AND a.attname = 'source_key'
    JOIN pg_index i ON i.indexrelid = c.conindid
    WHERE c.conname = 'plugin_marketplace_public_snapshot_pkey' AND c.contype = 'p'
      AND c.conkey = ARRAY[a.attnum] AND NOT c.condeferrable AND i.indisvalid AND i.indisready
);
