SELECT 'agent_plugin_publication.' || expected.name AS missing
FROM (VALUES
    ('id', 'uuid', true), ('tenantId', 'uuid', true), ('organizationId', 'uuid', false),
    ('createdById', 'uuid', false), ('updatedById', 'uuid', false),
    ('createdAt', 'timestamp with time zone', true), ('updatedAt', 'timestamp with time zone', true),
    ('scopeKey', 'character varying', true), ('requestId', 'uuid', true),
    ('requestDigest', 'character varying', true), ('digest', 'character varying', true),
    ('userId', 'uuid', true), ('projectId', 'uuid', true), ('xpertId', 'uuid', true),
    ('directory', 'character varying', true), ('status', 'character varying', true), ('receipt', 'jsonb', false)
) AS expected(name, type, required)
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('agent_plugin_publication')
        AND a.attname = expected.name AND NOT a.attisdropped
        AND format_type(a.atttypid, a.atttypmod) = expected.type AND a.attnotnull = expected.required
)
UNION ALL
SELECT 'agent_plugin_publication_request' WHERE NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE i.indrelid = to_regclass('agent_plugin_publication') AND c.relname = 'agent_plugin_publication_request'
        AND i.indisvalid AND i.indisunique
)
UNION ALL
SELECT expected.name FROM (VALUES ('agent_plugin_publication_state'), ('agent_plugin_publication_scope')) AS expected(name)
WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint c WHERE c.conrelid = to_regclass('agent_plugin_publication')
        AND c.conname = expected.name AND c.convalidated
);
