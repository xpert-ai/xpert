import { Injectable, Logger } from '@nestjs/common'
import { DataSource, type EntityManager } from 'typeorm'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { GroupAccessService } from '../../chat-group/group-access.service'
import { groupAudience } from '../../chat-group/group-audience'
import { groupCardReviewRequest } from '../../chat-group/group-i18n'
import { GroupMessagesService } from '../../chat-group/group-messages.service'
import { GroupOutboxService } from '../../chat-group/group-outbox.service'
import { groupDenied } from '../../chat-group/group.errors'
import { digest } from './action-result'
import { issueReviewGrant, verifyReviewGrant } from './review-grant'
import type { ActionSource } from './source.service'

export type ReviewIntent = NonNullable<Awaited<ReturnType<ResourceCardReview['prepare']>>>

@Injectable()
export class ResourceCardReview {
    private readonly logger = new Logger(ResourceCardReview.name)
    constructor(
        private readonly db: DataSource,
        private readonly access: GroupAccessService,
        private readonly messages: GroupMessagesService,
        private readonly outbox: GroupOutboxService
    ) {}

    async prepare(source: ActionSource, messageId: string, recipientId: string, ticket?: string) {
        if (!source.groupScope) return null
        const { actor, group, scope, sequence } = source.groupScope
        const audience = async (tx: EntityManager) => {
            const { members, humans, digest } = await groupAudience(tx, this.access, scope, group.id)
            if (!humans.some((p) => p.id === actor.id && p.subjectId === actor.subjectId)) throw groupDenied()
            return { members, digest }
        }
        const snapshot = await audience(this.db.manager)
        const recipient = snapshot.members.find((m) => m.kind === 'assistant' && m.id === recipientId)
        if (!recipient?.runtimeConversationId || !recipient.runtimeThreadId) return null
        const assistant = await this.access.assistant(recipient.subjectId)
        const runtime = await this.db.getRepository(ChatConversation).findOneBy({
            ...scope,
            id: recipient.runtimeConversationId,
            xpertId: recipient.subjectId,
            threadId: recipient.runtimeThreadId,
            purpose: 'group_assistant_runtime'
        })
        if (!runtime || (runtime.projectId ?? null) !== source.main.projectId || !assistant.publishAt) return null
        const proof = digest(
            source.version,
            recipientId,
            assistant.id,
            assistant.publishAt,
            runtime.id,
            snapshot.digest
        )
        const textDigest = ticket?.split('.').at(-1)
        const validNonce = () =>
            ticket && verifyReviewGrant(ticket.slice(0, ticket.lastIndexOf('.')), digest(proof, textDigest))
        const nonce = validNonce()
        if (ticket && !nonce) return null
        const check = async (tx: EntityManager) => {
            if (!nonce || validNonce() !== nonce || (await audience(tx)).digest !== snapshot.digest) throw groupDenied()
        }
        return {
            proof,
            preview: (quote: string) => {
                const text = groupCardReviewRequest(sequence, quote)
                const hash = digest(text)
                return { text, ticket: issueReviewGrant(digest(proof, hash)) + '.' + hash }
            },
            send: async (quote: string) => {
                const text = groupCardReviewRequest(sequence, quote)
                if (!nonce || validNonce() !== nonce || digest(text) !== textDigest) return null
                const result = await this.messages.publish(
                    group,
                    actor,
                    {
                        intent: 'request',
                        recipientIds: [recipientId],
                        clientMessageId: nonce,
                        text
                    },
                    undefined,
                    'review:' + nonce,
                    false,
                    messageId,
                    undefined,
                    undefined,
                    { kind: 'review', check }
                )
                await this.outbox
                    .flush(group.id)
                    .catch(() => this.logger.warn('Group review deferred to outbox recovery'))
                return result.id
            }
        }
    }
}
