import { ForbiddenException, NotFoundException, PayloadTooLargeException } from '@nestjs/common'
import type { QueryBus } from '@nestjs/cqrs'
import { OrderTypeEnum, type ConversationShareSnapshot } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { IsNull, type EntityManager } from 'typeorm'
import { projectReadScope } from '../../authorization/project.policy'
import { shareMessageQuery, visibleTranscript } from '../../ai/conversation-sharing/share-projection'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { ChatConversationPublicDTO } from '../../chat-conversation/dto'
import { messageAncestorPath } from '../../chat-conversation/message-path'
import { FindChatConversationQuery } from '../../chat-conversation/queries'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { redactSensitiveText } from '../../shared/redact-sensitive-text'

type Scope = { projectId: string; tenantId: string; organizationId?: string | null }

// "private" is the ordinary chat discriminator. Only explicit Project attachments qualify.
// Join the parent even for a direct message request, independently of discovery or prior list reads.
export function projectConversationQuery(db: EntityManager, scope: Scope, restricted: boolean) {
    if (!scope.tenantId || !scope.projectId) throw new ForbiddenException()
    const query = db
        .createQueryBuilder(ChatConversation, 'chat')
        .innerJoin('chat.project', 'project')
        .where({ ...scope, organizationId: scope.organizationId ?? IsNull(), purpose: 'private' })
        .andWhere('project.tenantId = chat.tenantId')
        .andWhere('project.organizationId IS NOT DISTINCT FROM chat.organizationId')
    if (restricted)
        query.andWhere('project.isPublic = TRUE AND project.status = :active AND project.ownerId IS NOT NULL', {
            active: 'active'
        })
    return query
}

export async function projectConversationList(db: EntityManager, queries: QueryBus, projectId: string) {
    const scope = projectReadScope(projectId, 'conversation.read')
    if (!scope) {
        const { items, total } = await queries.execute(
            new FindChatConversationQuery(
                { projectId },
                { relations: ['createdBy', 'xpert'], order: { updatedAt: OrderTypeEnum.DESC } }
            )
        )
        return { items: items.map((item) => new ChatConversationPublicDTO(item)), total }
    }
    const rows = await projectConversationQuery(db, scope, true)
        .select(['chat.id', 'chat.title', 'chat.status', 'chat.updatedAt'])
        .orderBy('chat.updatedAt', 'DESC')
        .getMany()
    const items = rows.map(({ id, title, status, updatedAt }) => ({
        id,
        title: redactSensitiveText(title),
        status,
        updatedAt
    }))
    return { items, total: items.length }
}

export async function projectTranscript(
    db: EntityManager,
    projectId: string,
    conversationId: string
): Promise<ConversationShareSnapshot> {
    const grant = projectReadScope(projectId, 'conversation.read')
    const scope = grant ?? {
        projectId,
        tenantId: RequestContext.currentTenantId(),
        organizationId: RequestContext.getOrganizationId()
    }
    const chat = await projectConversationQuery(db, scope, !!grant)
        .andWhere('chat.id = :conversationId', { conversationId })
        .select(['chat.id', 'chat.title', 'chat.threadId'])
        .getOne()
    if (!chat) throw new NotFoundException()
    const title = redactSensitiveText(chat.title).slice(0, 300)
    const messageScope = { tenantId: scope.tenantId, organizationId: scope.organizationId, conversationId }
    const thread =
        chat.threadId &&
        (await db.findOne(ChatConversationThread, {
            where: { ...messageScope, organizationId: scope.organizationId ?? IsNull(), threadId: chat.threadId },
            select: ['headMessageId'],
            loadEagerRelations: false
        }))
    if (!thread || !thread.headMessageId) return { title, messages: [] }
    const query = await shareMessageQuery(db.getRepository(ChatMessage), messageScope, thread.headMessageId)
    const path = messageAncestorPath(await query.getMany(), thread.headMessageId)
    const transcript = visibleTranscript(title, path)
    const messages = transcript.messages.map(({ role, text }) => ({ role, text: redactSensitiveText(text) }))
    // Match ChatKit's passive frame envelope. Do not leave a blank frame on oversized histories.
    if (Buffer.byteLength(JSON.stringify({ messages })) > 1024 * 1024) throw new PayloadTooLargeException()
    return { title, messages }
}
