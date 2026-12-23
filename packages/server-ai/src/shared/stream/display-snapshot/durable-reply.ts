// Recovery only. Normal delivery uses the original Redis SSE event, with the
// previous producer ID in private fields. No second stream or per-token SQL.
import { Logger } from '@nestjs/common'
import type { RedisClientType } from 'redis'
import { z } from 'zod'
import { producerKey, runStreamKey, SEAL_REPLY_SCRIPT } from '../redis-sse-segment'
import type { DisplaySnapshotScope } from './display-snapshot.store'
import { DisplaySnapshotCapture } from './display-snapshot.capture'
import { runDisplaySnapshotSchema } from './display-snapshot.schema'

export type ReplyRedis = Pick<RedisClientType, 'eval' | 'xRange'>

/** Bind a Redis segment to the authorized scope and claim, including resumes that reuse the run ID. */
export function replyProof(scope: DisplaySnapshotScope, threadId: string, runId: string, owner: string) {
    return JSON.stringify([scope.tenantId, scope.organizationId ?? null, threadId, runId, owner])
}

const logger = new Logger('InterruptedReply')
const cursor = z.string().regex(/^\d+-\d+$/)
const checkpoint = runDisplaySnapshotSchema.extend({
    _producer: z.string(),
    _start: cursor,
    _append: z.object({ source: z.string().optional(), streamId: z.string().optional() }).nullish()
})

/** Database evidence for a revoked claim. The optional projection can belong to an earlier segment. */
export interface ReplySource extends DisplaySnapshotScope {
    threadId: string
    conversationId: string
    runId: string
    owner: string
    segmentId: string | null
    cursor: string | null
    revision: number | null
    snapshot: unknown
}

/**
 * Seal the revoked producer before paging through its reply chain. An empty array rules out
 * projection fallback. Undefined permits the caller to verify the database projection separately.
 * Redis errors propagate so a transient outage cannot settle the run with a partial reply.
 */
export async function readInterruptedReplies(redis: ReplyRedis, source: ReplySource) {
    const { threadId, runId, owner, conversationId } = source
    const cut = await redis.eval(SEAL_REPLY_SCRIPT, {
        keys: [producerKey(threadId, runId)],
        arguments: [replyProof(source, threadId, runId, owner)]
    })
    if (cut == null) return
    const [start, end] = z.tuple([cursor, cursor]).parse(cut)
    let anchor = start
    let initial: ReturnType<typeof checkpoint.parse> | undefined
    // A failed projection initialization may leave an older segment in PostgreSQL.
    // Only a complete chain from the new, scoped start can supersede that row.
    const older = source.cursor && cursor.safeParse(source.cursor).success && before(source.cursor, start)
    const degraded = () => {
        logger.warn('Interrupted reply chain is incomplete. Ignoring unverified stream data.')
        return older ? [] : undefined
    }
    if (!older && source.snapshot != null) {
        const parsed = checkpoint.safeParse(source.snapshot)
        if (!parsed.success) return []
        initial = parsed.data
        if (
            initial.threadId !== threadId ||
            initial.runId !== runId ||
            initial._producer !== owner ||
            initial._start !== start ||
            initial.segmentId !== source.segmentId ||
            initial.revision !== source.revision ||
            initial.revision < 1 ||
            initial.cursor !== source.cursor ||
            initial.messages.some((m) => m.executionId !== runId) ||
            initial.messages.filter((m) => m.id === initial.activeMessageId).length !== 1 ||
            !initial.messages.some((m) => m.id === initial.activeMessageId && m.conversationId === conversationId)
        )
            return []
        anchor = initial.cursor
    } else if (!older && (source.revision || (source.cursor && source.cursor !== start))) return []

    const capture = new DisplaySnapshotCapture(
        0,
        initial && {
            activeMessageId: initial.activeMessageId,
            messages: initial.messages.map((m) => ({
                id: m.id,
                role: m.role,
                conversationId: m.conversationId,
                executionId: m.executionId,
                content: m.content
            })),
            appendContext: initial._append
        }
    )
    const key = runStreamKey(threadId, runId)
    let from = anchor
    let previous: string | undefined
    // Include the anchor to prove continuity. Never apply the anchored event twice.
    while (previous !== end) {
        const page = await redis.xRange(key, from, end, { COUNT: 128 })
        if (!page.length) return degraded()
        for (const { id, message } of page) {
            from = '(' + id
            if (!previous) {
                if (
                    id !== anchor ||
                    (id === start ? message.data !== '{"type":"stream_start"}' : message.segment !== start)
                )
                    return degraded()
            } else {
                if (!message.segment) continue // Independent notification, outside the producer chain.
                if (message.segment !== start || message.prev !== previous) return degraded()
                try {
                    capture.apply(JSON.parse(message.data))
                } catch {
                    return degraded()
                }
            }
            previous = id
        }
    }
    return capture.replies.filter(
        (reply) =>
            reply.executionId === runId &&
            reply.conversationId === conversationId &&
            z.string().uuid().safeParse(reply.id).success
    )
}

function before(left: string, right: string) {
    const [ms, seq] = left.split('-').map(BigInt)
    const [start, first] = right.split('-').map(BigInt)
    return ms < start || (ms === start && seq < first)
}
