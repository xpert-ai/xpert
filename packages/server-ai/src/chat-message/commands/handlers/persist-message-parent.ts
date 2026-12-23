// Invariants: serialize parent-edge writes by conversation, across processes. Validate and save
// through the transaction's repository; neither an unlocked preflight nor the closure index proves acyclicity.
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { IsNull, type Repository } from 'typeorm'
import { t } from 'i18next'
import { guardProducerWrite } from '../../../chat-conversation/thread-run-writer'
import { ChatConversation } from '../../../chat-conversation/conversation.entity'
import { ChatMessage } from '../../chat-message.entity'
import { readMessageAncestry } from '../../message-ancestry'
import type { ChatMessageUpsertCommand } from '../upsert.command'

export async function persistMessageParent(
    repository: Repository<ChatMessage>,
    input: ChatMessageUpsertCommand['entity']
) {
    const tenantId = RequestContext.currentTenantId()
    if (!tenantId) throw new ForbiddenException()
    const organizationId = RequestContext.getOrganizationId() ?? null
    const userId = RequestContext.currentUserId()
    const invalidParent = () => new BadRequestException(t('server-ai:Error.ChatMessageParentInvalid'))
    const parentId = input.parent === undefined ? input.parentId : (input.parent?.id ?? null)
    if (
        parentId === undefined ||
        parentId === '' ||
        (input.parent != null && !input.parent.id) ||
        (input.parentId !== undefined && input.parentId !== parentId)
    )
        throw invalidParent()

    return repository.manager.transaction(async (manager) => {
        // Follow-ups are authorized human writes even while a producer is active.
        if (input.role !== 'human' && input.executionId)
            await guardProducerWrite(manager, input.executionId, undefined, input.createdInThreadId)
        const messages = manager.getRepository(ChatMessage)
        const current = input.id ? await messages.findOne({ where: { id: input.id }, withDeleted: true }) : null
        const conversationId = input.conversationId ?? current?.conversationId
        if (!conversationId || (input.conversation?.id && input.conversation.id !== conversationId))
            throw invalidParent()
        const scope = { tenantId, organizationId: organizationId ?? IsNull(), conversationId }
        const conversation = await manager.getRepository(ChatConversation).findOne({
            where: { id: conversationId, tenantId, organizationId: scope.organizationId },
            select: { id: true },
            lock: { mode: 'pessimistic_write' }
        })
        if (!conversation) throw invalidParent()
        // Re-read after the lock: another process may have updated this message while we waited.
        const existing = input.id ? await messages.findOne({ where: { id: input.id }, withDeleted: true }) : null
        if (
            existing &&
            (existing.deletedAt ||
                existing.tenantId !== tenantId ||
                (existing.organizationId ?? null) !== organizationId ||
                existing.conversationId !== conversationId)
        )
            throw invalidParent()
        if (parentId !== null) {
            if (parentId === input.id) throw invalidParent()
            const parent = await messages.findOne({ where: { ...scope, id: parentId } })
            if (!parent) throw invalidParent()
            const ancestors = await readMessageAncestry(messages, parent, parentId)
            if (ancestors.some((message) => message.id === input.id)) throw invalidParent()
        }
        return messages.save(
            messages.create({
                ...input,
                conversationId,
                conversation: { id: conversationId },
                tenantId,
                tenant: { id: tenantId },
                organizationId,
                organization: organizationId ? { id: organizationId } : null,
                parentId,
                parent: parentId ? { id: parentId } : null,
                ...(!input.id && userId
                    ? {
                          ...(!input.createdById ? { createdBy: { id: userId } } : {}),
                          updatedBy: { id: userId }
                      }
                    : {})
            })
        )
    })
}
