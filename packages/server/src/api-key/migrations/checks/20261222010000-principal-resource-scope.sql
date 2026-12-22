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
UNION ALL SELECT 'api_key.indexes'
WHERE (SELECT count(*) FROM pg_index WHERE indrelid = to_regclass('api_key') AND indisvalid AND
    ((indexrelid = to_regclass('"IDX_api_key_token"') AND indisunique)
    OR indexrelid IN (to_regclass('"IDX_api_key_user"'), to_regclass('"IDX_api_key_scope"')))) <> 3
UNION ALL SELECT 'api_key.retirement'
WHERE to_regclass('api_key_retirement') IS NULL OR EXISTS (SELECT FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'api_key_retirement' AND column_name IN ('token', 'prefix'));
