// Public side chats extend a visitor's private conversation, never a Project or another actor's history.
import { ForbiddenException } from '@nestjs/common'
import { ChatThreadPurpose, type IChatConversation } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { isPublicVisitorSession } from '@xpert-ai/server-core'
import type { ChatConversationThread } from '../chat-conversation/conversation-thread.entity'
import type { CopyConversationThreadInput } from '../chat-conversation/thread-copy.schema'

export function assertPublicSideChatConversation(conversation: IChatConversation) {
    if (!isPublicVisitorSession(RequestContext.currentApiPrincipal())) return
    if (
        conversation.createdById !== RequestContext.currentUserId() ||
        conversation.tenantId !== RequestContext.currentTenantId() ||
        (conversation.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null) ||
        conversation.projectId ||
        !conversation.xpertId ||
        conversation.purpose !== 'private'
    )
        throw new ForbiddenException()
}

export function assertPublicSideChatCopy(conversation: IChatConversation, input: CopyConversationThreadInput) {
    if (!isPublicVisitorSession(RequestContext.currentApiPrincipal())) return
    assertPublicSideChatConversation(conversation)
    if (input.mode !== 'latest-sealed-reply' || input.beforeMessageId || Object.keys(input.metadata ?? {}).length)
        throw new ForbiddenException()
}

export function assertPublicSideChatMutation(conversation: IChatConversation, thread: ChatConversationThread) {
    if (!isPublicVisitorSession(RequestContext.currentApiPrincipal())) return
    assertPublicSideChatConversation(conversation)
    if (
        thread.conversationId !== conversation.id ||
        thread.threadId === conversation.threadId ||
        thread.createdById !== RequestContext.currentUserId() ||
        thread.metadata?.purpose !== ChatThreadPurpose.SideChat
    )
        throw new ForbiddenException()
}
