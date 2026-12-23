# Durable pause and stop

`POST /api/ai/threads/:threadId/runs/:runId/pause` is a control command with no request body. After contribution authorization and a row lock, it returns HTTP 202 with the execution ID, state and pause ID. Repeated requests for the same active pause return the same token; an old execution cannot pause a replacement run. Legacy request bodies are ignored. Request acceptance means `pausing`, not checkpoint completion.

The server owns execution checkpoints and message persistence. ChatKit keeps displaying live output while the current step finishes. Node admission guards prevent the next step from starting. Only finalization, after checkpoint and message persistence, confirms `paused`. If the workflow finishes naturally first, it becomes idle. A pause does not undo completed operations or interrupt an in-flight external action midway.

ChatKit polls normal thread status during busy/pausing and restores messages from the normal paginated history API. It does not serialize, freeze, upload, or restore a UI transcript. Deprecated SDK display metadata and the release endpoint exist only for compatibility. Thread DTOs never return historical snapshots. Resume still validates the saved pause ID, graph revision and checkpoint, restores encrypted runtime context, and creates a new execution attempt.

Stop is a separate action available while running, pausing or paused, including after reconnect with no local SSE connection. It uses the authorized SDK cancel endpoint and surfaces failures for retry. Existing cancellation propagation reaches registered child execution scopes and invalidates queued continuation claims. Separately submitted domain tasks may finish externally; stopping a conversation is not a rollback of those actions. Automatic continuation cannot claim a paused/pausing thread.

## Process loss

The API binds each new running segment to the API process that owns it. The existing instance registry refreshes one Redis key per process every 15 seconds with a 45-second TTL. Thread count does not affect heartbeat write volume. Heartbeat maintenance never updates or locks individual running Thread rows. Normal business writes, stop processing and orphan reconciliation continue.

The private V2 value in `metadata.chatkitRunLease` holds a process owner ID, the root execution ID and a unique claim ID. Pause and human-input waits release the claim. Resume creates a new claim even when the execution ID is reused. API DTOs omit the private binding. An unrecognized version cannot authorize a write.

The sole new table, `chat_run_owner_session`, records one active identity per boot. It holds no conversation payload. A healthy observation does not update the session. Writer transactions check the original claim and hold a shared lock on the session. An observer revokes the session in a separate short transaction before processing batches of up to 50 Threads. This closes the old producer's write window across the entire batch. The owner scan retains revoked rows for at least seven days and while referenced by a Thread.

Observers read only live Redis keys and compare both instance and boot IDs. Readiness controls admission. A matching boot can finish work while draining. A missing key starts a suspect period. The observer must have its own valid boot, with another fresh check before revocation. A sampling gap over 25 seconds restarts the evidence window. Redis errors, timeouts and malformed values break the chain. A confirmed different boot can supersede the previous boot immediately. A stale producer can never adopt another segment's claim.

Local process heartbeat expiry temporarily closes admission for new work. On recovery, concurrent producers share the registry refresh and revalidate the same boot against PostgreSQL. An already revoked session stays revoked. No new side effect is authorized while identity is uncertain. Previously issued tools may still have external effects. Retain their real receipts and never replay a model or tool to resolve an uncertain outcome. An explicit producer completion can retry its own failed settlement. Quiet models, long tools and a disconnected SSE reader provide no evidence of process death.

Recovery also revisits already-terminating runs when the vanished process never wrote its graph-end receipt. Under the thread, execution-root and task-root locks, it verifies tenant/organization, thread and current execution identity, persists termination, and requires settled tool receipts plus completed attached tasks and their graph ledgers. Missing or uncertain child evidence keeps the thread stopping. A lost process cannot prove that external work ended. Once this evidence is complete, recovery records the local graph boundary and task completion together with execution, message and conversation finalization. Late owner callbacks cannot bypass this check or replace a newer run. Detached/shared work is outside this owned subtree.

### Writer and interrupted reply recovery

Admission captures a single immutable owner and claim for each producing segment. The async execution scope restores that identity at subscription, notification, cancellation and deferred graph iteration. A resume gets a fresh claim even when the execution ID stays the same. Never look up a replacement writer from a callback or serialize the proof into the graph. Result writes check the Thread and process under lock inside their transaction. A missing scope must still resolve protected attached executions, including a root already terminated by owner loss. User follow-ups and independent work keep their own permission and lifecycle checks.

V2 Redis-backed streams append each delivery once to the existing stream. Private Redis metadata binds the current producer, segment and preceding cursor. The database display projection coalesces active updates over five seconds. Business completion writes the final reply. There is no periodic message-table update, extra heartbeat or new table.

When PostgreSQL confirms revocation, the reclaimer fences the Redis producer and reads the [display snapshot and stream suffix](../shared/stream/display-snapshot/README.md) before locking the Thread. Redis read errors defer settlement. At `owner_lost` it rechecks the scoped claim and locks matching active AI messages in the recovery transaction. Only verified extensions of committed root text are accepted. The transaction marks messages aborted and releases the Thread. A completed message or divergent content wins. Explicit stops preserve their cancellation result. Recovery never constructs a tool receipt or checkpoint and never invokes an agent.

Upgrade all recovery readers together before relying on Redis suffixes. Drain ongoing V2 streams before rolling back to a version without suffix recovery. The legacy reader can only use its previous evidence. Check the stream retention window, Redis durability, available memory and eviction policy for the longest supported outage.

## Rollout and checks

Apply the packaged migration `core.conversation.20261223000100-thread-process-owner` through the normal schema job before enabling the new version. It creates one SQL-owned table, the unique boot index and a partial expression index on the existing Thread table. Schedule the index build for a low-write period on large databases. Check schema readiness before routing work.

1. Give every concurrent API process a distinct registry instance ID. Verify the PostgreSQL schema and Redis namespace are shared. Multiple processes sharing a hostname must set distinct `XPERT_INSTANCE_ID` values.
2. Stop routing new work to V1 producers. Use the previous release to drain or reconcile every outstanding V1 claim. Do not clear metadata, rewrite claims or infer that an old writer has stopped from a timestamp.
3. Run the read-only check below in each database. Investigate any nonzero result before switching over. A stale or malformed binding is denied and has no automatic expiry path in the process-only runtime. Pauses, input waits and reservations can legitimately have no binding.
4. Upgrade all API and execution consumers together. Never run a V1-only reader against live process claims. Drain process-owned runs before rollback to a release without process support.

```sql
SELECT count(*) AS unsupported_bindings
FROM chat_conversation_thread t
WHERE t.metadata ? 'chatkitRunLease'
  AND (t.metadata->'chatkitRunLease'->'version' IS DISTINCT FROM '2'::jsonb
    OR (t.metadata->'chatkitRunLease'->>'executionId') IS DISTINCT FROM (t."runControl"->>'executionId')
    OR coalesce(t.metadata->'chatkitRunLease'->>'executionId', '') = ''
    OR coalesce(t.metadata->'chatkitRunLease'->>'claimId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR t.metadata->'chatkitRunLease' IS DISTINCT FROM jsonb_build_object(
        'version', 2, 'ownerId', t.metadata->'chatkitRunLease'->>'ownerId',
        'executionId', t.metadata->'chatkitRunLease'->>'executionId',
        'claimId', t.metadata->'chatkitRunLease'->>'claimId'
    )
    OR NOT EXISTS (
        SELECT 1 FROM chat_run_owner_session o
        WHERE o.id::text = t.metadata->'chatkitRunLease'->>'ownerId'
    ));
```

### Timing under load

`XPERT_THREAD_OWNER_GRACE_SECONDS` defaults to 120 seconds with a minimum of 45 seconds. It applies only to continuous missing-key evidence. Set the same value on all observers. With a healthy 15-second scan loop and the 45-second Redis TTL, the default window gives roughly 165–180 seconds from the last heartbeat to revocation. Allow additional time for the next batch and pending external tasks. Redis unavailability, observer downtime or long sampling gaps can delay recovery. Boot replacement, explicit user stop and the shared heartbeat TTL remain independent.

A single API process cannot observe its own death while it is down. Recovery starts when a healthy process is available. Extra grace alone cannot solve local starvation. On a host with many Sandbox containers, check event-loop delay, CPU throttling, memory pressure, database pool waits and Redis latency. Reserve resources for the API or limit Sandbox concurrency if pauses recur. Use the same registry TTL across the deployment.

Watch the sanitized `thread.owner.miss`, `thread.owner.reset`, `thread.owner.activate`, `thread.owner.revoke`, `thread.owner.reconciled` and `thread.owner.finish_deferred` events. The `reason` distinguishes missing keys from boot replacement. Check aggregate backlog without exposing user data.

```sql
SELECT state, reason, count(*), min("suspectSince")
FROM chat_run_owner_session GROUP BY state, reason;

SELECT CASE WHEN metadata->'chatkitRunLease'->>'version' = '2' THEN 'process'
            WHEN metadata ? 'chatkitRunLease' THEN 'unsupported'
            ELSE 'unclassified' END AS protocol, count(*)
FROM chat_conversation_thread WHERE status IN ('busy', 'pausing') GROUP BY 1;
```

### Regression tests

Use an isolated PostgreSQL database ending in `_test` and a dedicated disposable Redis. Set `XPERT_PAUSE_TEST_DATABASE_URL` and `XPERT_CONTROL_TEST_REDIS_URL`. Use `XPERT_OWNER_MULTIPROCESS=1` for the child-process SIGKILL test, `XPERT_OWNER_SCALE=1` for 1,000 Threads and 120 accelerated maintenance cycles, and `XPERT_OWNER_ENDURANCE=1 XPERT_OWNER_QUIET_MS=130000` for a quiet period longer than the default grace window. Run the process suite from the repository root.

```sh
corepack pnpm exec jest --config packages/server-ai/jest.config.ts --runInBand --runTestsByPath packages/server-ai/src/chat-conversation/thread-process-owner.postgres.spec.ts
```

The process suite exercises real Redis delivery followed by PostgreSQL snapshot recovery, single-API replacement, competing reclaimers, a killed Node producer, missing producer evidence, divergent or completed content and same-ID resume. Leave `XPERT_THREAD_OWNER_GRACE_SECONDS` unset to verify the two-minute default. The SIGKILL test disables display saves, confirms 67 Redis text events while the physical message is empty and checks the recovered text and row count after the actual Redis TTL, grace window and observer scans. Single-API replacement accelerates the suspect timestamp. The committed prefix test removes the snapshot before checking the physical message again.

Focused tests cover actual HTTP requests (including a legacy 2.8 MB body), authorization, idempotency, stale runs, long tools, parallel/nested checkpoints, HITL, stop propagation, reconnect/resume, and background continuation admission. `thread-run-control.integration.spec.ts` additionally tests concurrent row locks, process ownership and recovery and message/continuation updates against PostgreSQL in an isolated schema; set `XPERT_PAUSE_TEST_DATABASE_URL` to a disposable database ending in `_test`.

`thread-orphan-recovery.postgres.spec.ts` covers replacement-owner recovery without an old-owner callback, already-terminating records, uncertain tools/children, incomplete ledgers, identity mismatch, competing finalizers, atomic rollback, public control availability and admission of the next user message.
