import { ForbiddenException } from '@nestjs/common'
import { ChatThreadPurpose } from '@xpert-ai/contracts'
import type { AuthorizationService } from '@xpert-ai/server-core'
import { AssistantRuntimeOperations as Operations } from '../authorization/assistant-operations'
import { type AssistantConversationAccess, authorizeSideChat } from '../authorization/assistant-session'
import type { ChatConversationThreadService } from '../chat-conversation/conversation-thread.service'
import type { CopyConversationThreadInput } from '../chat-conversation/thread-copy.schema'

// Called after the conversation ACL and published Assistant family have been checked.
export async function assertSideChatCopy(
    authorization: AuthorizationService | undefined,
    access: AssistantConversationAccess,
    input: CopyConversationThreadInput
) {
    const grant = await authorizeSideChat(authorization, access, Operations.CopySideChat)
    if (!grant) return
    if (input.mode !== 'latest-sealed-reply' || input.beforeMessageId || Object.keys(input.metadata ?? {}).length)
        throw new ForbiddenException()
}

export async function assertSideChatMutation(
    authorization: AuthorizationService | undefined,
    access: AssistantConversationAccess,
    threadId: string,
    threads?: Pick<ChatConversationThreadService, 'requireByThreadId'>
) {
    const grant = await authorizeSideChat(authorization, access, Operations.ManageSideChat)
    if (!grant) return
    if (!threads) throw new ForbiddenException()
    const { conversation } = access
    const thread = await threads.requireByThreadId(threadId)
    if (
        thread.threadId !== threadId ||
        thread.conversationId !== conversation.id ||
        thread.threadId === conversation.threadId ||
        thread.tenantId !== conversation.tenantId ||
        (thread.organizationId ?? null) !== (conversation.organizationId ?? null) ||
        thread.createdById !== grant.userId ||
        thread.metadata?.purpose !== ChatThreadPurpose.SideChat
    )
        throw new ForbiddenException()
}
