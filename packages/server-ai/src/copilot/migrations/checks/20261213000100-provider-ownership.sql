WITH expected_columns(table_name, column_name, column_type) AS (
    VALUES ('copilot', 'visibility', 'character varying')
)
SELECT e.table_name || '.' || e.column_name AS missing
FROM expected_columns e
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute a
    WHERE a.attrelid = to_regclass(e.table_name)
      AND a.attname = e.column_name AND NOT a.attisdropped AND NOT a.attnotnull
      AND format_type(a.atttypid, a.atttypmod) = e.column_type
)
UNION ALL
SELECT 'copilot.visibility_constraint' AS missing
WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = to_regclass('copilot') AND c.conname = 'CHK_copilot_visibility'
      AND c.contype = 'c' AND c.convalidated
      AND pg_get_constraintdef(c.oid) LIKE '%visibility%private%createdById%organization%tenant%'
)
UNION ALL
SELECT 'copilot.private_creator_index' AS missing
WHERE NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class idx ON idx.oid = i.indexrelid
    WHERE i.indrelid = to_regclass('copilot') AND idx.relname = 'IDX_copilot_private_creator'
      AND i.indisvalid AND i.indisready AND NOT i.indisunique
      AND ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(attnum, n)
                JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.n)
          = ARRAY['tenantId', 'organizationId', 'createdById']
      AND pg_get_expr(i.indpred, i.indrelid) LIKE '%visibility%=%''private''%'
);
