import { Injectable } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { QueryBus } from '@nestjs/cqrs'
import { z } from 'zod'
import type { ConversationResourceCard } from '@xpert-ai/contracts'
import {
    RequestContext,
    ResourceCardProvider,
    type IResourceCardProvider,
    type ResourceCardContext,
    type ResourceCardReadRequest,
    type ResourceCardResolution
} from '@xpert-ai/plugin-sdk'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { GetTemplateInstallationQuery } from '../../plugin-resource/queries/index'
import { sourcePrefix } from './actor'

export const destination = 'platform.assistant-settings__settings'
const kind = { namespace: 'platform.assistant-creation', type: 'installation' }

/** Minimal installation progress for a card before the assistant becomes available. */
export const receipt = z.object({
    receipt: z.string().uuid(),
    stage: z.string(),
    status: z.enum(['running', 'succeeded', 'failed', 'interrupted'])
})

/** Use the durable installation ID so reopening a progress card tracks the original job. */
export function receiptCard({ receipt: id, status, stage }: z.output<typeof receipt>): ConversationResourceCard {
    const zh = RequestContext.getLanguageCode()?.startsWith('zh')
    const labels = zh
        ? { running: '安装中', succeeded: '已安装', failed: '安装失败', interrupted: '安装中断' }
        : {
              running: 'Installing',
              succeeded: 'Installed',
              failed: 'Installation failed',
              interrupted: 'Installation interrupted'
          }
    return {
        resource: { ...kind, id },
        title: zh ? '创建助手' : 'Create assistant',
        description: labels[status] + ' · ' + stage,
        open: { target: 'workbench.view', viewKey: destination, selectionId: id, parameters: { creationReceipt: id } }
    }
}

/** Refresh history from existing receipts without starting or retrying an installation. */
@Injectable()
@ResourceCardProvider(kind)
export class ReceiptProvider implements IResourceCardProvider {
    constructor(
        private readonly database: DataSource,
        private readonly queries: QueryBus
    ) {}

    /** Check the current user and source thread before resolving receipt IDs from stored cards. */
    async resolveMany(
        context: ResourceCardContext,
        requests: readonly ResourceCardReadRequest[]
    ): Promise<ResourceCardResolution[]> {
        const { userId, tenantId, organizationId, threadId, conversationId } = context
        const denied = (key: string): ResourceCardResolution => ({ key, status: 'unavailable', reason: 'forbidden' })
        if (
            !organizationId ||
            !threadId ||
            context.projectId ||
            userId !== RequestContext.currentUserId() ||
            tenantId !== RequestContext.currentTenantId() ||
            organizationId !== RequestContext.getOrganizationId()
        )
            return requests.map((r) => denied(r.key))
        const conversation = await this.database
            .getRepository(ChatConversation)
            .findOneBy({ id: conversationId, tenantId, organizationId, threadId })
        if (!conversation?.xpertId) return requests.map((r) => denied(r.key))
        const prefix = sourcePrefix({
            userId,
            tenantId,
            organizationId,
            creator: conversation.xpertId,
            thread: threadId
        })
        const ids = requests.map((r) => r.card.resource.id).filter((id) => z.string().uuid().safeParse(id).success)
        const cards = new Map<string, ConversationResourceCard>()
        for (const id of new Set(ids)) {
            if (context.signal.aborted) break
            const result = await this.queries.execute(new GetTemplateInstallationQuery(id, prefix)).catch(() => null)
            if (result)
                cards.set(id, receiptCard({ receipt: id, status: result.receipt.status, stage: result.receipt.stage }))
        }
        return requests.map(({ key, card }) => {
            const next = cards.get(card.resource.id)
            return next ? { key, status: 'resolved', card: next } : denied(key)
        })
    }
}
