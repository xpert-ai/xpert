/* xpert-migration
{"dependsOn":["core.conversation.20261025010100-conversation-recovery"],"phase":"after-sync"}
*/
-- Process-wide write fence. Healthy heartbeats stay in the instance registry.
CREATE TABLE IF NOT EXISTS chat_run_owner_session (
    id uuid PRIMARY KEY,
    "instanceId" text NOT NULL,
    "bootId" uuid NOT NULL,
    state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','suspect','revoked')),
    revision bigint NOT NULL DEFAULT 1,
    "suspectSince" timestamptz,
    "lastMissAt" timestamptz,
    "revokedAt" timestamptz,
    reason text,
    "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_chat_run_owner_boot"
    ON chat_run_owner_session ("bootId") WHERE state <> 'revoked';
CREATE INDEX IF NOT EXISTS "IDX_chat_thread_process_owner"
    ON chat_conversation_thread ((metadata->'chatkitRunLease'->>'ownerId'), id)
    WHERE metadata->'chatkitRunLease'->>'version' = '2';
