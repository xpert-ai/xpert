import { currentRunWriter } from '../../../chat-conversation/thread-run-writer'
import { displayOwner } from '../../../chat-conversation/thread-run-owner'
import type { IChatConversation } from '@xpert-ai/contracts'
import type { XpertChatStreamPersistenceOptions } from '../chat.command'

/** Bind replay to the admitted run, never to identifiers supplied in chat options. */
export function chatStreamPersistence(
    target: XpertChatStreamPersistenceOptions | undefined,
    conversation: Pick<IChatConversation, 'tenantId' | 'organizationId'>,
    threadId: string,
    runId: string,
    owner?: string
): XpertChatStreamPersistenceOptions | undefined {
    if (!target) return undefined
    const writer = currentRunWriter()
    return {
        transport: 'redis-stream',
        threadId,
        runId,
        snapshotOwner:
            writer?.threadId === threadId && writer.binding.executionId === runId
                ? displayOwner(writer.binding)
                : (owner ?? target.snapshotOwner),
        snapshotScope: { tenantId: conversation.tenantId, organizationId: conversation.organizationId }
    }
}
