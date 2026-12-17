SELECT name AS missing FROM (VALUES
 ('agent_outbox_type'), ('agent_outbox_revision'), ('agent_outbox_send'), ('uq_outbox_type_key'),
 ('ix_outbox_revision'), ('uq_outbox_call'), ('ix_outbox_send_history'), ('ix_outbox_send_quota'), ('ix_outbox_send_targets')
) AS required(name) WHERE to_regclass(name) IS NULL
UNION ALL SELECT 'agent_output_message.route' WHERE NOT EXISTS (
 SELECT FROM pg_attribute WHERE attrelid=to_regclass('agent_output_message') AND attname='route'
 AND atttypid='jsonb'::regtype AND NOT attnotnull AND NOT attisdropped
)
UNION ALL SELECT 'ck_agent_output_origin' WHERE NOT EXISTS (
 SELECT FROM pg_constraint WHERE conrelid=to_regclass('agent_output_message') AND conname='ck_agent_output_origin'
 AND convalidated AND pg_get_constraintdef(oid) LIKE '%sendId%'
)
UNION ALL SELECT table_name||'.'||col FROM (VALUES
 ('agent_outbox_type','published','int4'), ('agent_outbox_type','live','jsonb'), ('agent_outbox_type','draft','jsonb'),
 ('agent_outbox_send','source','jsonb'), ('agent_outbox_send','callKey','varchar'), ('agent_outbox_revision','snapshot','jsonb')
) AS expected(table_name,col,typ) WHERE NOT EXISTS (
 SELECT FROM pg_attribute WHERE attrelid=to_regclass(table_name) AND attname=col AND atttypid=to_regtype(typ) AND NOT attisdropped
);
