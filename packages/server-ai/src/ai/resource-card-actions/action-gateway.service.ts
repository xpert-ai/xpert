import { Injectable } from '@nestjs/common'
import {
    resourceCardActionResultSchema,
    type ResourceCardActionRequest,
    type ResourceCardActionResult,
    type ResourceCardActionOperation
} from '@xpert-ai/contracts'
import { ResourceCardActionProviderRegistry, type IResourceCardActionHandler } from '@xpert-ai/plugin-sdk'
import { ResourceCardActionReceipts } from './action-receipts.service'
import { actionInput } from './action-input.schema'
import { digest, result } from './action-result'
import { ResourceCardReview, type ReviewIntent } from './group-review.service'
import { ResourceCardSource, type ActionSource } from './source.service'

@Injectable()
export class ResourceCardActionGateway {
    constructor(
        private readonly sources: ResourceCardSource,
        private readonly actions: ResourceCardActionProviderRegistry,
        private readonly reviews: ResourceCardReview,
        private readonly receipts: ResourceCardActionReceipts
    ) {}

    async submit(request: ResourceCardActionRequest): Promise<ResourceCardActionResult> {
        const source = await this.sources.resolve(request).catch(() => null)
        if (!source) return result(request, 'forbidden')
        const handler = this.actions.resolve(
            request.actionId,
            source.card.resource,
            source.plugin,
            source.principal.organizationId
        )
        if (!handler) return result(request, 'forbidden')
        const intent = actionInput(request, source, handler)
        if (!intent) return result(request, 'invalid')
        const { operation, ticket, input, recipientId } = intent
        if (
            operation !== 'refresh' &&
            (request.expectedRevision === undefined || request.expectedRevision !== source.card.revision)
        )
            return result(request, 'stale')
        const review = recipientId
            ? await this.reviews.prepare(source, request.messageId, recipientId, ticket).catch(() => null)
            : null
        if (recipientId && !review) return result(request, 'forbidden')
        const { principal, main, groupScope } = source
        const normalized: ResourceCardActionRequest = {
            ...request,
            input,
            assistantId: main.assistantId,
            ...(groupScope ? { groupId: groupScope.group.id } : { conversationId: main.conversationId })
        }
        try {
            const scope = {
                sourceDigest: review?.proof ?? source.version,
                resourceDigest: digest(source.plugin, source.card.resource),
                canIssueReview: operation === 'review'
            }
            return await this.receipts.once(principal, request, scope, ticket, () =>
                this.execute(handler, source, normalized, operation, review)
            )
        } catch {
            return result(request, 'unknown')
        }
    }

    private async execute(
        handler: IResourceCardActionHandler,
        source: ActionSource,
        request: ResourceCardActionRequest,
        operation: ResourceCardActionOperation | undefined,
        review: ReviewIntent | null
    ): Promise<ResourceCardActionResult> {
        const { card, principal } = source
        const abort = new AbortController()
        let timer: ReturnType<typeof setTimeout>
        try {
            const response = await Promise.race([
                handler.execute({ ...structuredClone({ principal, card, request }), signal: abort.signal }),
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => {
                        abort.abort()
                        reject()
                    }, 15000)
                })
            ])
            const outcome = resourceCardActionResultSchema.parse(response)
            if (outcome.actionId !== request.actionId || outcome.idempotencyKey !== request.idempotencyKey)
                return result(request, 'unknown')
            if (outcome.outcome !== 'success') return outcome
            if (!operation) return outcome
            if (outcome.revision !== undefined && outcome.revision !== card.revision) return result(request, 'stale')
            const success = { ...outcome, revision: card.revision }
            if (operation === 'refresh') {
                const data = source.groupScope
                    ? { open: card.open, text: [card.title, card.description].filter(Boolean).join(' · ') }
                    : { open: card.open, card }
                return { ...success, data }
            }
            const text = outcome.data?.text
            if (typeof text !== 'string' || !text.trim() || text.length > 4000) return result(request, 'invalid')
            if (operation === 'quote') return { ...success, data: { text } }
            if (!review) return result(request, 'forbidden')
            if (operation === 'review') return { ...success, data: review.preview(text) }
            const messageId = await review.send(text)
            return messageId
                ? { ...success, messageKey: 'resourceCard.actions.accepted', data: { messageId } }
                : result(request, 'stale')
        } finally {
            clearTimeout(timer)
        }
    }
}
