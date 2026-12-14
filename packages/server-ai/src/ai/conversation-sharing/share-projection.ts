import { In, IsNull, type Repository } from 'typeorm'
import { readMessageAncestry } from '../../chat-message/message-ancestry'
import type { ChatMessage } from '../../chat-message/chat-message.entity'
import { chatMessagePresentation, IChatMessage, ConversationShareSnapshot } from '@xpert-ai/contracts'
import { chatMessageText } from '../../shared/chat-message-text'
import { invalidShare } from './share.schema'

/** Explicit allowlist: no execution, reasoning, references, attachments, IDs, or interactive components. */
export function visibleTranscript(title: string, messages: IChatMessage[]): ConversationShareSnapshot {
    return {
        title: (title ?? '').slice(0, 300),
        messages: messages.flatMap((message) => {
            if (chatMessagePresentation(message) !== 'message') return []
            if (message.role !== 'human' && message.role !== 'ai') return []
            if (message.followUpStatus && message.followUpStatus !== 'consumed') return []
            if (message.role === 'ai' && message.status !== 'success') return []
            const text = chatMessageText(message.content)
            return text ? [{ role: message.role, text }] : []
        })
    }
}

export function shareSnapshot(title: string, messages: IChatMessage[]): ConversationShareSnapshot {
    const snapshot = visibleTranscript(title, messages)
    // Never silently publish a clipped preview. Bound persistence and public response size.
    if (
        !snapshot.messages.length ||
        snapshot.messages.length > 1000 ||
        Buffer.byteLength(JSON.stringify(snapshot)) > 1024 * 1024
    )
        throw invalidShare()
    return snapshot
}

/** Load only the share projection from the authorized parent path, bounded before fetching content. */
export async function shareMessageQuery(
    messages: Repository<ChatMessage>,
    scope: Pick<ChatMessage, 'tenantId' | 'organizationId' | 'conversationId'>,
    headMessageId: string
) {
    const ancestry = await readMessageAncestry(messages, scope, headMessageId)
    if (ancestry.length > 1000) throw invalidShare()
    return messages
        .createQueryBuilder('message')
        .select([
            'message.id',
            'message.parentId',
            'message.role',
            'message.content',
            'message.status',
            'message.followUpStatus',
            'message.messageEnvelope'
        ])
        .where({
            tenantId: scope.tenantId,
            organizationId: scope.organizationId ?? IsNull(),
            conversationId: scope.conversationId,
            id: In(ancestry.map((message) => message.id))
        })
        .take(1001)
}
