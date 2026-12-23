// The DB commit grants permission to trim. A segment token fences delayed saves from earlier producers.
import { z } from 'zod'
import { Injectable } from '@nestjs/common'
import type { TRunDisplaySnapshot } from '@xpert-ai/contracts'
import { DataSource } from 'typeorm'
import { randomUUID } from 'crypto'
import { runDisplaySnapshotSchema } from './display-snapshot.schema'
import type { FrozenDisplay } from './display-snapshot.capture'

const replyText = z.object({ type: z.literal('text'), text: z.string(), executionId: z.string() })

export interface DisplaySnapshotScope {
    tenantId: string
    organizationId?: string | null
}
export interface DisplaySnapshotWriter extends DisplaySnapshotScope {
    threadId: string
    runId: string
    segmentId: string
    owner: string
    startedAt: string
    startId?: string
}

// The opaque handle is captured before streaming. Check the exact run segment
// and lock the process fence in the same statement as the snapshot write.
function ownerPredicate(param: '$5' | '$6' | '$9') {
    return `t.metadata->'chatkitRunLease'->'version'='2'::jsonb
          AND t."runControl"->>'executionId'=($2::uuid)::text
          AND 'v2.' || (t.metadata->'chatkitRunLease'->>'ownerId') || '.' ||
                    (t.metadata->'chatkitRunLease'->>'claimId') = ${param}
          AND EXISTS (SELECT 1 FROM chat_run_owner_session o
                      WHERE o.id=(t.metadata->'chatkitRunLease'->>'ownerId')::uuid
                      AND o.state IN ('active','suspect') FOR SHARE)`
}

@Injectable()
export class RunDisplaySnapshotStore {
    constructor(private readonly database: DataSource) {}

    // Compare the Redis producer before this check and again in OPEN_SEGMENT_SCRIPT.
    // An old subscriber cannot displace a newer claim while PostgreSQL is queried.
    async canOpen(scope: DisplaySnapshotScope, threadId: string, runId: string, owner: string) {
        const rows: unknown[] = await this.database.query(
            `SELECT 1 FROM chat_conversation_thread t
             WHERE t."threadId"=$1 AND t."tenantId"=$3 AND t."organizationId" IS NOT DISTINCT FROM $4::uuid
               AND t.metadata->'chatkitRunLease'->>'executionId'=($2::uuid)::text
               AND ${ownerPredicate('$5')}`,
            [threadId, runId, scope.tenantId, scope.organizationId ?? null, owner]
        )
        return rows.length === 1
    }

    async begin(
        scope: DisplaySnapshotScope,
        threadId: string,
        runId: string,
        owner: string,
        startId: string
    ): Promise<DisplaySnapshotWriter | null> {
        // A process can resume the same run twice. A delayed begin (including a retry)
        // must not replace the newer segment, even before its first display is saved.
        const segmentId = randomUUID()
        const rows: { segmentId: string }[] = await this.database.query(
            `
            WITH owned_thread AS (
                SELECT t."threadId", t."tenantId", t."organizationId" FROM chat_conversation_thread t
                WHERE t."threadId" = $1 AND t."tenantId" = $3 AND t."organizationId" IS NOT DISTINCT FROM $4::uuid
                  AND ${ownerPredicate('$6')}
                  AND t.metadata -> 'chatkitRunLease' ->> 'executionId' = ($2::uuid)::text
                FOR UPDATE
            )
            INSERT INTO chat_run_display_snapshot AS previous ("threadId", "runId", "tenantId", "organizationId", "segmentId", cursor)
            SELECT t."threadId", $2::uuid, t."tenantId", t."organizationId", $5, $7 FROM owned_thread t
            ON CONFLICT ("threadId", "runId") DO UPDATE SET "segmentId" = EXCLUDED."segmentId",
                revision = 0, cursor = EXCLUDED.cursor, snapshot = NULL, "savedAt" = CURRENT_TIMESTAMP
            WHERE previous.cursor IS NULL OR
                (split_part(previous.cursor, '-', 1)::numeric, split_part(previous.cursor, '-', 2)::numeric) <
                (split_part(EXCLUDED.cursor, '-', 1)::numeric, split_part(EXCLUDED.cursor, '-', 2)::numeric)
            RETURNING "segmentId"`,
            [threadId, runId, scope.tenantId, scope.organizationId ?? null, segmentId, owner, startId]
        )
        return rows.length
            ? { ...scope, threadId, runId, segmentId, owner, startId, startedAt: new Date().toISOString() }
            : null
    }

    async save(
        writer: DisplaySnapshotWriter,
        revision: number,
        cursor: string,
        display: FrozenDisplay
    ): Promise<TRunDisplaySnapshot | null> {
        const { appendContext, ...projection } = display
        const snapshot: TRunDisplaySnapshot = {
            version: 1,
            threadId: writer.threadId,
            runId: writer.runId,
            segmentId: writer.segmentId,
            revision,
            cursor,
            savedAt: new Date().toISOString(),
            ...projection
        }
        const [rows]: [{ revision: number }[], number] = await this.database.query(
            `
            UPDATE chat_run_display_snapshot SET revision = $6, cursor = $7, snapshot = $8::jsonb, "savedAt" = CURRENT_TIMESTAMP
            WHERE "threadId" = $1 AND "runId" = $2::uuid AND "tenantId" = $3 AND "organizationId" IS NOT DISTINCT FROM $4::uuid
              AND "segmentId" = $5 AND revision < $6
              AND (cursor IS NULL OR
                (split_part(cursor, '-', 1)::numeric, split_part(cursor, '-', 2)::numeric) <=
                (split_part($7, '-', 1)::numeric, split_part($7, '-', 2)::numeric))
              AND EXISTS (
                SELECT 1 FROM chat_conversation_thread t WHERE t."threadId" = $1
                  AND (t."runtimeContinuationBlockedAt" IS NULL OR t."runtimeContinuationBlockedAt" < $10::timestamptz)
                  AND ${ownerPredicate('$9')}
                  AND t.metadata -> 'chatkitRunLease' ->> 'executionId' = ($2::uuid)::text
                  FOR SHARE OF t
              )
            RETURNING revision`,
            [
                writer.threadId,
                writer.runId,
                writer.tenantId,
                writer.organizationId ?? null,
                writer.segmentId,
                revision,
                cursor,
                // Store the private claim only in PostgreSQL. Public reads are projected by the snapshot schema.
                JSON.stringify({
                    ...snapshot,
                    _producer: writer.owner,
                    _start: writer.startId,
                    _append: appendContext
                }),
                writer.owner,
                writer.startedAt
            ]
        )
        return rows.length ? snapshot : null
    }

    /** An interrupted message can be empty even though the user already saw part of the reply. */
    async interruptedText(
        scope: DisplaySnapshotScope & { id: string },
        threadId: string,
        runId: string,
        messageId: string
    ) {
        const snapshot = await this.readProjection(scope, threadId, runId, true)
        if (snapshot?.activeMessageId !== messageId) return
        const message = snapshot.messages.find((item) => item.id === messageId && item.conversationId === scope.id)
        if (!message) return
        if (typeof message.content === 'string') return message.content
        return message.content
            .flatMap((part) => {
                const text = replyText.safeParse(part)
                return text.success && text.data.executionId === runId ? [text.data.text] : []
            })
            .join('')
    }

    /** Scope comes from the run authorized by the controller, never from the SSE cursor. */
    async read(scope: DisplaySnapshotScope, threadId: string, runId: string): Promise<TRunDisplaySnapshot | null> {
        return this.readProjection(scope, threadId, runId, false)
    }

    private async readProjection(
        scope: DisplaySnapshotScope,
        threadId: string,
        runId: string,
        historyFallback: boolean
    ): Promise<TRunDisplaySnapshot | null> {
        // The reclaimer already decided which reply text was safe to commit. Never
        // resurrect a rejected segment on top of an empty interrupted message.
        const historyGuard = historyFallback
            ? `
              AND NOT EXISTS (
                    SELECT 1 FROM execution_control e
                    WHERE e."executionId"=$2::uuid AND e."threadId"=$1 AND e."tenantId"=$3
                      AND e."organizationId" IS NOT DISTINCT FROM $4::uuid AND e."terminationCause"='owner_lost'
              )`
            : ''
        const rows: { snapshot: unknown }[] = await this.database.query(
            `
            SELECT snapshot FROM chat_run_display_snapshot WHERE "threadId" = $1 AND "runId" = $2::uuid
              AND "tenantId" = $3 AND "organizationId" IS NOT DISTINCT FROM $4::uuid${historyGuard}`,
            [threadId, runId, scope.tenantId, scope.organizationId ?? null]
        )
        const parsed = runDisplaySnapshotSchema.safeParse(rows[0]?.snapshot)
        if (!parsed.success || parsed.data.threadId !== threadId || parsed.data.runId !== runId) return null
        if (
            !parsed.data.messages.some((message) => message.id === parsed.data.activeMessageId) ||
            parsed.data.messages.some((message) => message.executionId !== runId)
        )
            return null
        // Runtime schema requires these fields; this repository disables strictNullChecks in Zod inference.
        return parsed.data as TRunDisplaySnapshot
    }
}
