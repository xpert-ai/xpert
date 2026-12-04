import { DataSource } from 'typeorm'
import { z } from 'zod'
import { t } from 'i18next'
import { scopeValues, type TreeScope } from './messages'
import type { TreePage } from './schema'
import type { ChatConversation } from '../conversation.entity'

export async function readTreePending(
    db: DataSource,
    scope: TreeScope,
    conversation: ChatConversation,
    cursor: string | undefined,
    limit: number
): Promise<TreePage> {
    const interrupted = conversation.status === 'interrupted'
    // An entry routes to the original live approval/input form; it never exposes tool inputs or performs an approval.
    const rows = z
        .array(z.object({ id: z.string(), messageId: z.string().nullable(), title: z.string(), status: z.string() }))
        .parse(
            await db.query(
                `
        SELECT * FROM (
            SELECT 'interrupt'::text AS id, NULL::uuid AS "messageId", $5::text AS title, 'interrupted'::text AS status WHERE $6::boolean
            UNION ALL
            SELECT 'follow-up:' || m.id::text AS id, m.id AS "messageId", $7::text AS title, 'pending'::text AS status
            FROM chat_message m WHERE m."tenantId" = $1 AND m."organizationId" IS NOT DISTINCT FROM $2::uuid
                AND m."conversationId" = $3 AND COALESCE(m."createdInThreadId", $4) = $4
                AND m."followUpStatus" = 'pending' AND m.role = 'human'
                AND (m."messageEnvelope" IS NULL OR (m."messageEnvelope"->>'version' = '1' AND m."messageEnvelope"->>'presentation' = 'message'))
        ) pending WHERE ($8::text IS NULL OR id < $8) ORDER BY id DESC LIMIT $9`,
                [
                    ...scopeValues(scope),
                    t('server-ai:ChatTaskSummary.ConversationNeedsInput'),
                    interrupted,
                    t('server-ai:ChatTaskSummary.PendingFollowUpMessage'),
                    cursor ?? null,
                    limit + 1
                ]
            )
        )
    return {
        items: rows.slice(0, limit).map((item) => ({ ...item, kind: 'attention', expandable: false })),
        nextCursor: rows.length > limit ? rows[limit - 1].id : null
    }
}
