WITH scope_indexes AS (
    SELECT pg_get_expr(i.indpred, i.indrelid) AS predicate
    FROM pg_index i
    WHERE i.indrelid = to_regclass('plugin_application_installation')
      AND i.indisunique AND i.indisvalid AND i.indisready
      AND ARRAY(
          SELECT a.attname::text
          FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, pos)
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
          ORDER BY k.pos
      ) = ARRAY['tenantId', 'pluginName', 'appName', 'scopeKey']
)
SELECT 'plugin_application_installation.active_scope' AS missing
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('plugin_application_installation')
      AND attname = 'archivedAt' AND atttypid = 'timestamptz'::regtype AND NOT attisdropped AND NOT attnotnull
) OR NOT EXISTS (SELECT 1 FROM scope_indexes WHERE predicate = '("archivedAt" IS NULL)')
  OR EXISTS (SELECT 1 FROM scope_indexes WHERE predicate IS NULL);
