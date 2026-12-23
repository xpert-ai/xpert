// Seal and project a revoked producer before taking database locks. The recovery
// transaction alone may extend an interrupted message. Never replay a tool.
import { isDeepStrictEqual } from 'node:util'
import { IsNull, type EntityManager } from 'typeorm'
import { z } from 'zod'
import {
    readInterruptedReplies,
    type ReplyRedis,
    type ReplySource
} from '../shared/stream/display-snapshot/durable-reply'
import type { ChatMessage } from '../chat-message/chat-message.entity'
import { runDisplaySnapshotSchema } from '../shared/stream/display-snapshot/display-snapshot.schema'
import type { ChatConversationThread } from './conversation-thread.entity'
import { displayOwner, type ThreadRunOwner } from './thread-run-owner'

const textPart = z.object({ type: z.literal('text'), executionId: z.string(), text: z.string() })
const messageId = z.string().uuid()

const untaggedText = z.object({ type: z.literal('text'), text: z.string() }).strict()

function rootText(value: unknown, runId: string) {
    const parsed = textPart.safeParse(value)
    return parsed.success && parsed.data.executionId === runId ? parsed.data.text : ''
}

function projectedText(display: unknown, runId: string, committed: string) {
    if (typeof display === 'string') return display
    if (!Array.isArray(display)) return ''
    // The shared reducer wraps a previous plain reply in an untagged first part.
    // Accept only a prefix that was already present before this write or retry.
    const leading = untaggedText.safeParse(display[0])
    const prefix = leading.success && committed.startsWith(leading.data.text) ? leading.data.text : ''
    return prefix + display.map((part) => rootText(part, runId)).join('')
}

/** Accept only extensions. Keep committed components verbatim and never turn a child trace into an answer. */
export function extendInterruptedReply(
    saved: ChatMessage['content'],
    display: unknown,
    runId: string
): ChatMessage['content'] | undefined {
    if (Array.isArray(saved) && saved.length) {
        if (!Array.isArray(display) || display.length < saved.length) return
        const result = [...saved]
        for (let index = 0; index < saved.length; index++) {
            const previous = saved[index]
            const next = display[index]
            if (isDeepStrictEqual(previous, next)) continue
            const text = rootText(next, runId)
            if (
                !rootText(previous, runId) ||
                previous.type !== 'text' ||
                !text.startsWith(previous.text) ||
                !isDeepStrictEqual({ ...previous, text }, next)
            )
                return
            result[index] = { ...previous, text }
        }
        for (const part of display.slice(saved.length)) {
            const text = rootText(part, runId)
            if (text) result.push({ type: 'text', text, executionId: runId })
        }
        return isDeepStrictEqual(result, saved) ? undefined : result
    }
    const text = projectedText(display, runId, typeof saved === 'string' ? saved : '')
    if (
        !text ||
        (saved && !Array.isArray(saved) && (typeof saved !== 'string' || !text.startsWith(saved) || text === saved))
    )
        return
    return text
}

type ReplyTarget = Pick<ChatConversationThread, 'threadId' | 'tenantId' | 'organizationId' | 'conversationId'>

/** Serialize with normal completion and refuse to replace conflicting or newer history. */
async function persistReplyPrefix(
    manager: EntityManager,
    target: ReplyTarget,
    executionId: string,
    frame: Partial<Pick<ChatMessage, 'id' | 'executionId' | 'conversationId' | 'content'>>
) {
    if (!frame.id || frame.executionId !== executionId || frame.conversationId !== target.conversationId) return false
    // Resolve the registered entity from this transaction so the stream module
    // need not load the whole conversation entity graph at import time.
    const messages = manager.getRepository<ChatMessage>('chat_message')
    const message = await messages.findOne({
        where: {
            id: frame.id,
            tenantId: target.tenantId,
            organizationId: target.organizationId ?? IsNull(),
            conversationId: target.conversationId,
            createdInThreadId: target.threadId,
            executionId,
            role: 'ai'
        },
        select: { id: true, status: true, content: true },
        lock: { mode: 'pessimistic_write' }
    })
    if (!message) return false
    const active = ['thinking', 'reasoning', 'answering'].includes(message.status)
    if (!active) return false
    let content = extendInterruptedReply(message.content, frame.content, executionId)
    if (content === undefined && Array.isArray(message.content)) {
        // A business save may already contain a card absent from the display.
        // Append only a proven missing suffix, preserving every committed part.
        const committed = message.content
            .map((part) => (part?.type === 'text' && !part.executionId ? part.text : rootText(part, executionId)))
            .join('')
        const visible = projectedText(frame.content, executionId, committed)
        if (visible.length > committed.length && visible.startsWith(committed)) {
            content = [...message.content, { type: 'text', executionId, text: visible.slice(committed.length) }]
        }
    }
    if (content === undefined) return false
    await messages.update({ id: message.id }, { content })
    return true
}

/** Revocation is irreversible. Save and begin take a shared lock on this session,
 * so the snapshot cannot advance between this read and the reclaim transaction. */
export async function prepareOrphanReply(manager: EntityManager, redis: ReplyRedis, threadId: string) {
    const rows: ReplySource[] = await manager.query(
        `SELECT t."threadId", t."tenantId", t."organizationId", t."conversationId",
                t."runControl"->>'executionId' AS "runId",
                'v2.' || o.id::text || '.' || (t.metadata->'chatkitRunLease'->>'claimId') AS owner,
                s."segmentId", s.revision, s.cursor, s.snapshot
         FROM chat_conversation_thread t
         JOIN chat_run_owner_session o ON o.id::text=t.metadata->'chatkitRunLease'->>'ownerId'
         LEFT JOIN chat_run_display_snapshot s ON s."threadId"=t."threadId"
             AND s."runId"::text=t."runControl"->>'executionId' AND s."tenantId"=t."tenantId"
             AND s."organizationId" IS NOT DISTINCT FROM t."organizationId"
         WHERE t."threadId"=$1 AND o.state='revoked' AND t.status IN ('busy','pausing')
             AND t.metadata->'chatkitRunLease'->>'version'='2'
             AND t.metadata->'chatkitRunLease'->>'executionId'=t."runControl"->>'executionId'`,
        [threadId]
    )
    const source = rows[0]
    if (!source) return
    const replies = await readInterruptedReplies(redis, source)
    return { source, replies }
}

/** Revalidate the prepared claim against the locked Thread before extending any message.
 * Only a missing Redis result allows an independently verified database fallback. */
export async function recoverOrphanReply(
    manager: EntityManager,
    thread: ReplyTarget,
    owner: ThreadRunOwner,
    prepared?: Awaited<ReturnType<typeof prepareOrphanReply>>
) {
    const { executionId } = owner
    if (prepared?.replies) {
        const { source, replies } = prepared
        if (
            source.threadId !== thread.threadId ||
            source.runId !== executionId ||
            source.owner !== displayOwner(owner) ||
            source.tenantId !== thread.tenantId ||
            (source.organizationId ?? null) !== (thread.organizationId ?? null) ||
            source.conversationId !== thread.conversationId
        )
            throw new Error('Interrupted reply ownership changed')
        for (const reply of replies) await persistReplyPrefix(manager, thread, executionId, reply)
        return
    }
    // Unstamped projections predate per-claim stamps. The only compatible case is
    // the original attached root in the same boot: revision 1 -> 2 solely for
    // owner_lost, with the DB save inside that root's lifetime. Never downgrade a
    // present but invalid stamp, or infer authority from time or execution ID alone.
    const rows: { snapshot: unknown }[] = await manager.query(
        `SELECT snapshot FROM chat_run_display_snapshot s
         WHERE "threadId"=$1 AND "runId"=$2 AND "tenantId"=$3 AND "organizationId" IS NOT DISTINCT FROM $4::uuid
           AND (snapshot->>'_producer'=$5 OR (NOT (snapshot ? '_producer') AND EXISTS (
             SELECT 1 FROM execution_control e JOIN chat_run_owner_session o ON o.id=$6
             WHERE e."executionId"=s."runId" AND e."rootExecutionId"=e."executionId" AND e."threadId"=s."threadId"
               AND e."tenantId"=s."tenantId" AND e."organizationId" IS NOT DISTINCT FROM s."organizationId"
               AND e.ownership->>'policy'='attached' AND e.revision=2 AND e."terminationCause"='owner_lost'
               AND o.state='revoked' AND e."createdAt">=o."createdAt"
               AND s."savedAt" BETWEEN e."createdAt" AND o."revokedAt"
           )))
           AND snapshot->>'segmentId'="segmentId"::text
           AND revision>0 AND snapshot->>'revision'=revision::text AND snapshot->>'cursor'=cursor`,
        [
            thread.threadId,
            executionId,
            thread.tenantId,
            thread.organizationId ?? null,
            displayOwner(owner),
            owner.ownerId
        ]
    )
    const parsed = runDisplaySnapshotSchema.safeParse(rows[0]?.snapshot)
    if (!parsed.success) return
    const { threadId, runId, activeMessageId, messages } = parsed.data
    if (
        threadId !== thread.threadId ||
        runId !== executionId ||
        !messageId.safeParse(activeMessageId).success ||
        messages.some((m) => m.executionId !== executionId)
    )
        return
    // The active message anchors the projection. Earlier replies in the same segment
    // may still need their final text. PostgreSQL compares UUIDs case-insensitively.
    const counts = new Map<string, number>()
    for (const message of messages) {
        const id = message.id.toLowerCase()
        counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    const active = messages.find((message) => message.id === activeMessageId)
    if (counts.get(activeMessageId.toLowerCase()) !== 1 || active?.conversationId !== thread.conversationId) return
    for (const message of messages) {
        if (counts.get(message.id.toLowerCase()) !== 1 || !messageId.safeParse(message.id).success) continue
        await persistReplyPrefix(manager, thread, executionId, message)
    }
}
