-- Keep this deployment check outside the checksummed migration. IF NOT EXISTS can leave
-- a same-named index in place even when it cannot support registration or recovery.
WITH owner_indexes AS (
    SELECT idx.relname AS name, t.relname AS target, i.indisunique, i.indnkeyatts,
           pg_get_indexdef(i.indexrelid, 1, true) AS first_key,
           pg_get_indexdef(i.indexrelid, 2, true) AS second_key,
           pg_get_expr(i.indpred, i.indrelid) AS predicate
    FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_class t ON t.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace AND n.nspname = current_schema()
    JOIN pg_am am ON am.oid = idx.relam AND am.amname = 'btree'
    WHERE idx.relname IN ('UQ_chat_run_owner_boot', 'IDX_chat_thread_process_owner')
      AND i.indisvalid AND i.indisready AND i.indimmediate
      AND i.indnatts = i.indnkeyatts AND 0 = ALL(i.indoption)
)
-- Registration uses ON CONFLICT on bootId while revoked sessions remain available for recovery.
-- Format identifiers the same way PostgreSQL deparses them with either quote_all_identifiers setting.
SELECT 'UQ_chat_run_owner_boot' AS missing
WHERE NOT EXISTS (
    SELECT 1 FROM owner_indexes
    WHERE name = 'UQ_chat_run_owner_boot' AND target = 'chat_run_owner_session'
      AND indisunique AND indnkeyatts = 1 AND first_key = quote_ident('bootId')
      AND predicate = format($expr$(%I <> 'revoked'::%I)$expr$, 'state', 'text')
)
UNION ALL
SELECT 'IDX_chat_thread_process_owner'
WHERE NOT EXISTS (
    SELECT 1 FROM owner_indexes
    WHERE name = 'IDX_chat_thread_process_owner' AND target = 'chat_conversation_thread'
      AND NOT indisunique AND indnkeyatts = 2 AND second_key = quote_ident('id')
      AND first_key = format($expr$((%1$I -> 'chatkitRunLease'::%2$I) ->> 'ownerId'::%2$I)$expr$, 'metadata', 'text')
      AND predicate = format(
          $expr$(((%1$I -> 'chatkitRunLease'::%2$I) ->> 'version'::%2$I) = '2'::%2$I)$expr$, 'metadata', 'text'
      )
);
