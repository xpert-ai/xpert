SELECT name AS missing
FROM (VALUES ('assistant', 'jsonb'), ('bindingId', 'uuid'), ('bindingRevision', 'int4')) AS expected(name, typ)
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('agent_output_message')
      AND attname = expected.name AND atttypid = to_regtype(expected.typ) AND NOT attisdropped AND NOT attnotnull
)
UNION ALL SELECT 'ck_agent_output_origin' WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('agent_output_message')
      AND conname = 'ck_agent_output_origin' AND contype = 'c' AND convalidated
);
