SELECT 'chat_run_owner_session.' || c.name AS missing
FROM (VALUES ('id','uuid'),('instanceId','text'),('bootId','uuid'),('state','text'),('revision','bigint'),
             ('suspectSince','timestamptz'),('lastMissAt','timestamptz'),('revokedAt','timestamptz'),
             ('reason','text'),('createdAt','timestamptz')) c(name,kind)
WHERE NOT EXISTS (
    SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('chat_run_owner_session')
      AND a.attname = c.name AND a.atttypid = c.kind::regtype AND NOT a.attisdropped
)
UNION ALL
SELECT i.name FROM (VALUES ('"UQ_chat_run_owner_boot"'),('"IDX_chat_thread_process_owner"')) i(name)
WHERE NOT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass(i.name) AND indisvalid);
