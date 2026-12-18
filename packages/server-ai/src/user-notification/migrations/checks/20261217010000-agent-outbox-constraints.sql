-- Legacy TypeORM and SQL installs differ in column order and primary key names.
-- Match the actual schema, including defaults and index semantics, independently of search_path.
WITH required_tables(table_name) AS (
    VALUES ('agent_outbox_type'), ('agent_outbox_revision'), ('agent_outbox_send'), ('tenant')
), relations AS (
    SELECT t.table_name, c.oid AS table_oid
    FROM required_tables t
    LEFT JOIN pg_namespace n ON n.nspname = current_schema()
    LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = t.table_name AND c.relkind = 'r'
), outbox AS (
    SELECT * FROM relations WHERE table_name <> 'tenant'
), expected_columns(table_name, column_name, type_name, not_null, defaults) AS (
    SELECT t.table_name, e.* FROM outbox t CROSS JOIN (VALUES
        ('id',             'uuid',        true, ARRAY['gen_random_uuid()', '"gen_random_uuid"()']),
        ('tenantId',       'uuid',        true, NULL),
        ('organizationId', 'uuid',        true, NULL),
        ('assistantId',    'uuid',        true, NULL),
        ('createdAt',      'timestamptz', true, ARRAY['now()', '"now"()'])
    ) AS e(column_name, type_name, not_null, defaults)
    UNION ALL VALUES
        ('agent_outbox_type', 'key',       'varchar',     true,  NULL),
        ('agent_outbox_type', 'version',   'int4',        true,  NULL),
        ('agent_outbox_type', 'published', 'int4',        false, NULL),
        ('agent_outbox_type', 'draft',     'jsonb',       true,  NULL),
        ('agent_outbox_type', 'live',      'jsonb',       false, NULL),
        ('agent_outbox_type', 'archived',  'bool',        true,  ARRAY['false']),
        ('agent_outbox_type', 'editorId',  'uuid',        true,  NULL),
        ('agent_outbox_type', 'editedAt',  'timestamptz', true,  NULL),
        ('agent_outbox_revision', 'typeId',     'uuid',    true,  NULL),
        ('agent_outbox_revision', 'version',    'int4',    true,  NULL),
        ('agent_outbox_revision', 'actorId',    'uuid',    true,  NULL),
        ('agent_outbox_revision', 'operation',  'varchar', true,  NULL),
        ('agent_outbox_revision', 'snapshot',   'jsonb',   false, NULL),
        ('agent_outbox_revision', 'deliveryId', 'uuid',    false, NULL),
        ('agent_outbox_revision', 'attemptId',  'uuid',    false, NULL),
        ('agent_outbox_send', 'typeId',      'uuid',    false, NULL),
        ('agent_outbox_send', 'version',     'int4',    true,  NULL),
        ('agent_outbox_send', 'actorId',     'uuid',    true,  NULL),
        ('agent_outbox_send', 'callKey',     'varchar', true,  NULL),
        ('agent_outbox_send', 'fingerprint', 'varchar', true,  NULL),
        ('agent_outbox_send', 'name',        'varchar', true,  NULL),
        ('agent_outbox_send', 'executionId', 'varchar', false, NULL),
        ('agent_outbox_send', 'test',        'bool',    true,  ARRAY['false']),
        ('agent_outbox_send', 'source',      'jsonb',   false, NULL),
        ('agent_outbox_send', 'recipients',  'int4',    true,  NULL)
), expected_indexes(table_name, index_name, is_unique, keys) AS (
    VALUES
        ('agent_outbox_type', 'uq_outbox_type_key', true, ARRAY['tenantId','organizationId','assistantId','key']),
        ('agent_outbox_revision', 'ix_outbox_revision', false, ARRAY['typeId','version']),
        ('agent_outbox_send', 'uq_outbox_call', true, ARRAY['tenantId','organizationId','assistantId','actorId','callKey']),
        ('agent_outbox_send', 'ix_outbox_send_history', false, ARRAY['tenantId','organizationId','assistantId','createdAt','id']),
        ('agent_outbox_send', 'ix_outbox_send_quota', false, ARRAY['typeId','createdAt'])
), foreign_keys(table_name, constraint_name, column_name, target, on_delete) AS (
    VALUES
        ('agent_outbox_type',     'agent_outbox_type_tenantId_fkey',     'tenantId', 'tenant',            'c'),
        ('agent_outbox_revision', 'agent_outbox_revision_tenantId_fkey', 'tenantId', 'tenant',            'c'),
        ('agent_outbox_revision', 'agent_outbox_revision_typeId_fkey',   'typeId',   'agent_outbox_type', 'a'),
        ('agent_outbox_send',     'agent_outbox_send_tenantId_fkey',     'tenantId', 'tenant',            'c'),
        ('agent_outbox_send',     'agent_outbox_send_typeId_fkey',       'typeId',   'agent_outbox_type', 'a')
)
SELECT table_name AS missing FROM relations WHERE table_oid IS NULL
UNION ALL
SELECT e.table_name || '.' || e.column_name FROM expected_columns e JOIN outbox t USING (table_name)
WHERE t.table_oid IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_attribute a
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = t.table_oid AND a.attname = e.column_name AND a.attnum > 0 AND NOT a.attisdropped
      AND a.atttypid = to_regtype('pg_catalog.' || e.type_name) AND a.atttypmod = -1
      AND a.attnotnull = e.not_null AND a.attgenerated = '' AND a.attidentity = ''
      AND CASE WHEN e.defaults IS NULL THEN d.oid IS NULL
               ELSE pg_get_expr(d.adbin, d.adrelid) = ANY(e.defaults) END
)
UNION ALL
SELECT t.table_name || '.primary-key' FROM outbox t WHERE t.table_oid IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
    JOIN pg_index i ON i.indexrelid = c.conindid AND i.indisprimary AND i.indisvalid
    WHERE c.conrelid = t.table_oid AND c.contype = 'p' AND c.convalidated AND NOT c.condeferrable AND a.attname = 'id'
)
UNION ALL
SELECT e.index_name FROM expected_indexes e JOIN outbox t USING (table_name)
WHERE t.table_oid IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid AND idx.relname = e.index_name
    JOIN pg_am am ON am.oid = idx.relam AND am.amname = 'btree'
    WHERE i.indrelid = t.table_oid AND i.indisunique = e.is_unique AND i.indisvalid AND i.indisready
      AND i.indimmediate AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnatts = i.indnkeyatts
      AND 0 = ALL(i.indoption) AND ARRAY(
          SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, position)
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.position
      ) = e.keys
)
UNION ALL
SELECT e.constraint_name FROM foreign_keys e
JOIN outbox t ON t.table_name = e.table_name
JOIN relations target ON target.table_name = e.target
WHERE NOT EXISTS (
    SELECT FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
    JOIN pg_attribute b ON b.attrelid = c.confrelid AND c.confkey = ARRAY[b.attnum]
    WHERE c.conrelid = t.table_oid AND c.conname = e.constraint_name
      AND c.contype = 'f' AND c.convalidated AND NOT c.condeferrable
      AND a.attname = e.column_name AND c.confrelid = target.table_oid AND b.attname = 'id'
      AND c.confdeltype::text = e.on_delete AND c.confupdtype = 'a' AND c.confmatchtype = 's'
)
UNION ALL
SELECT 'agent_outbox_type_check' WHERE NOT EXISTS (
    SELECT FROM pg_constraint c JOIN outbox t ON t.table_oid = c.conrelid
    WHERE t.table_name = 'agent_outbox_type' AND c.conname = 'agent_outbox_type_check'
      AND c.contype = 'c' AND c.convalidated AND NOT c.connoinherit
      AND pg_get_expr(c.conbin, c.conrelid) IN (
          '(((published IS NULL) = (live IS NULL)) AND ((NOT archived) OR (published IS NULL)))',
          '((("published" IS NULL) = ("live" IS NULL)) AND ((NOT "archived") OR ("published" IS NULL)))'
      )
);
