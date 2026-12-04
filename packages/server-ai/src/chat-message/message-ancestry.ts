import { In, IsNull, type FindManyOptions, type Repository } from 'typeorm'
import { messageAncestorPath } from '../chat-conversation/message-path'
import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'
import type { ChatMessage } from './chat-message.entity'

type MessageAncestor = Pick<ChatMessage, 'id' | 'parentId' | 'createdAt' | 'messageEnvelope' | 'deletedAt'>
type MessageScope = Pick<ChatMessage, 'tenantId' | 'organizationId' | 'conversationId'>

/** Read authoritative parent edges, including legacy messages with incomplete closure-table indexes. */
export async function readMessageAncestry(
    repository: Repository<ChatMessage>,
    scope: MessageScope,
    headId: string,
    withDeleted = false
): Promise<MessageAncestor[]> {
    const ancestors: MessageAncestor[] = await repository.query(
        `WITH RECURSIVE ancestry AS (
            SELECT m.id, m."parentId", m."createdAt", m."messageEnvelope", m."deletedAt"
            FROM chat_message m
            WHERE m.id = $4 AND m."tenantId" = $1
                AND m."organizationId" IS NOT DISTINCT FROM $2::uuid AND m."conversationId" = $3
                AND ($5::boolean OR m."deletedAt" IS NULL)
            UNION
            SELECT m.id, m."parentId", m."createdAt", m."messageEnvelope", m."deletedAt"
            FROM chat_message m JOIN ancestry a ON m.id = a."parentId"
            WHERE m."tenantId" = $1
                AND m."organizationId" IS NOT DISTINCT FROM $2::uuid AND m."conversationId" = $3
                AND ($5::boolean OR m."deletedAt" IS NULL)
        ) SELECT * FROM ancestry`,
        [scope.tenantId, scope.organizationId ?? null, scope.conversationId, headId, withDeleted]
    )
    // UNION bounds cycles; path validation rejects cycles and missing/out-of-scope parents.
    return messageAncestorPath(ancestors, headId)
}

/** Load complete messages in authoritative path order, rejecting concurrent edge changes. */
export async function readMessagePath(
    repository: Repository<ChatMessage>,
    scope: MessageScope,
    headId: string,
    options: { selectedId?: string; relations?: FindManyOptions<ChatMessage>['relations'] } = {}
): Promise<ChatMessage[]> {
    const ancestors = await readMessageAncestry(repository, scope, headId)
    const path = messageAncestorPath(ancestors, headId, options.selectedId ?? headId)
    const loaded = await repository.find({
        where: {
            tenantId: scope.tenantId,
            organizationId: scope.organizationId ?? IsNull(),
            conversationId: scope.conversationId,
            id: In(path.map((message) => message.id))
        },
        relations: options.relations
    })
    const byId = new Map(loaded.map((message) => [message.id, message]))
    return path.map((ancestor) => {
        const message = byId.get(ancestor.id)
        if (!message || (message.parentId ?? null) !== (ancestor.parentId ?? null))
            throw new ConflictException(t('server-ai:Error.ConversationBranch.checkpoint_unavailable'))
        return message
    })
}
