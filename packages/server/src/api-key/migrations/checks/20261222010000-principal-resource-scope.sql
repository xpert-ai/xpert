SELECT 'api_key.columns' AS missing
WHERE NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema = current_schema()
    AND table_name = 'api_key' AND column_name = 'resourceScope' AND data_type = 'jsonb')
OR EXISTS (SELECT FROM information_schema.columns WHERE table_schema = current_schema()
    AND table_name = 'api_key' AND column_name IN ('type', 'entityId'))
OR (SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema()
    AND table_name = 'api_key' AND column_name IN ('userId', 'tenantId') AND is_nullable = 'NO' AND data_type = 'uuid') <> 2
UNION ALL SELECT 'api_key.identity'
WHERE NOT EXISTS (SELECT FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid
    AND c.conkey = ARRAY[a.attnum] WHERE c.conrelid = to_regclass('api_key') AND c.contype = 'f'
    AND c.confrelid = to_regclass('"user"') AND a.attname = 'userId' AND c.convalidated)
UNION ALL SELECT 'api_key.storage'
WHERE (SELECT count(*) FROM pg_constraint WHERE conrelid = to_regclass('api_key')
    AND conname IN ('CHK_api_key_scope', 'CHK_api_key_storage') AND convalidated) <> 2
UNION ALL SELECT 'api_key.index:' || e.index_name
FROM (VALUES
    ('IDX_api_key_token', true, ARRAY['token']),
    ('IDX_api_key_user', false, ARRAY['tenantId', 'organizationId', 'userId']),
    ('IDX_api_key_scope', false, ARRAY['tenantId', 'organizationId', 'resourceScope'])
) AS e(index_name, is_unique, key_columns)
WHERE NOT EXISTS (
    SELECT FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid AND idx.relname = e.index_name
    JOIN pg_am am ON am.oid = idx.relam AND am.amname = 'btree'
    WHERE i.indrelid = to_regclass('api_key') AND i.indisunique = e.is_unique AND i.indisvalid AND i.indisready
      AND i.indimmediate AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnatts = i.indnkeyatts
      AND 0 = ALL(i.indoption) AND ARRAY(
          SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, position)
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
          ORDER BY k.position
      ) = e.key_columns
)
UNION ALL SELECT 'api_key.retirement'
WHERE to_regclass('api_key_retirement') IS NULL OR EXISTS (SELECT FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'api_key_retirement' AND column_name IN ('token', 'prefix'));
