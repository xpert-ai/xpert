import { Injectable, Logger } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { parseResourceCardContent } from '@xpert-ai/contracts'
import { ViewExtensionService } from '@xpert-ai/server-core'
import { DataSource } from 'typeorm'
import { createHash } from 'node:crypto'
import { issueReviewGrant, verifyReviewGrant } from './group-card-grant'
import { groupAudience } from '../../../chat-group/group-audience'
import { groupDenied } from '../../../chat-group/group.errors'
import { z } from 'zod'
import { ChatMessage } from '../../../chat-message/chat-message.entity'
import { ChatConversation } from '../../../chat-conversation/conversation.entity'
import { RefreshConversationResourceCardsCommand } from '../../../chat-message/commands/refresh-resource-cards.command'
import { GroupAccessService } from '../../../chat-group/group-access.service'
import { GroupParticipant } from '../../../chat-group/group.entity'
import { groupDisplayBlock, groupDisplayContent } from '../../../chat-group/group-display'
import { parseGroupCommunication } from '../../../chat-group/group.schema'
import { GroupMessagesService } from '../../../chat-group/group-messages.service'
import { GroupOutboxService } from '../../../chat-group/group-outbox.service'
import { GroupWorkbenchGuard } from '../group-workbench.guard'
import { groupCardReviewRequest } from '../../../chat-group/group-i18n'

const identity = z.object({ cardId: z.string().min(1).max(512) }).strict()
const prepare = identity.extend({ recipientId: z.string().uuid() }).strict()
const confirm = prepare.extend({ ticket: z.string().min(1).max(500), confirmed: z.literal(true) }).strict()
const unavailable = { status: 'unavailable' as const }

@Injectable()
export class GroupCardsService {
    private readonly logger = new Logger(GroupCardsService.name)
    constructor(
        private readonly db: DataSource,
        private readonly access: GroupAccessService,
        private readonly host: GroupWorkbenchGuard,
        private readonly views: ViewExtensionService,
        private readonly commands: CommandBus,
        private readonly messages: GroupMessagesService,
        private readonly outbox: GroupOutboxService
    ) {}

    private async read(groupId: string, messageId: string, cardId: string) {
        const { group, actor, scope } = await this.access.authorize(groupId)
        const main = await this.host.resolve(groupId)
        const message = await this.db
            .getRepository(ChatMessage)
            .findOneBy({ ...scope, id: messageId, conversationId: groupId, role: 'ai' })
        const origin = message?.groupPublicationId?.match(/^display:([a-f0-9-]{36})$/i)?.[1]
        if (!origin || !groupDisplayContent(message.content).some((c) => c.id === cardId && c.type === 'resource_card'))
            return null
        const communication = parseGroupCommunication(message.groupCommunication)
        const member = await this.db
            .getRepository(GroupParticipant)
            .findOneBy({ ...scope, groupId, id: communication.senderId, active: true, kind: 'assistant' })
        if (!member?.runtimeConversationId || !member.runtimeThreadId) return null
        const originAssistant = await this.access.assistant(member.subjectId)
        if (!originAssistant.publishAt) return null
        const runtime = await this.db.getRepository(ChatConversation).findOneBy({
            ...scope,
            id: member.runtimeConversationId,
            threadId: member.runtimeThreadId,
            purpose: 'group_assistant_runtime',
            xpertId: member.subjectId
        })
        if (!runtime || (runtime.projectId ?? null) !== main.projectId) return null
        const original = await this.db
            .getRepository(ChatMessage)
            .findOneBy({ ...scope, id: origin, conversationId: runtime.id, role: 'ai' })
        if (!original?.executionId) return null
        const candidates = [
            ...(Array.isArray(original.content) ? original.content : []),
            ...(Array.isArray(original.events) ? original.events : [])
        ]
        const card = candidates
            .slice(0, 2048)
            .map(parseResourceCardContent)
            .find((c) => c?.data.resource.type === 'observation' && groupDisplayBlock(c)?.id === cardId)
        if (!card || card.data.open.target !== 'workbench.view') return null
        const view = await this.views.getViewManifest('agent', main.assistantId, card.data.open.viewKey)
        if (!view.source?.plugin || view.visible === false) return null
        const [fresh] = await this.commands.execute(
            new RefreshConversationResourceCardsCommand(
                runtime,
                runtime.threadId,
                [{ ...card, messageId: original.id, executionId: original.executionId }],
                view.source.plugin
            )
        )
        const open = fresh?.data.open
        if (
            !open?.selectionId ||
            open.target !== 'workbench.view' ||
            open.viewKey !== card.data.open.viewKey ||
            open.selectionId !== card.data.resource.id
        )
            return null
        const quote = [fresh.data.title, fresh.data.description].join(' · ')
        return {
            open,
            quote,
            sequence: message.sequence,
            projectId: main.projectId,
            group,
            actor,
            scope,
            member,
            version: createHash('sha256')
                .update(
                    JSON.stringify([
                        groupId,
                        messageId,
                        message.sequence,
                        cardId,
                        actor.id,
                        member.id,
                        originAssistant.publishAt,
                        main.assistantId,
                        main.projectId,
                        runtime.id,
                        original.executionId,
                        fresh.data
                    ])
                )
                .digest('hex')
        }
    }

    private async reviewSource(g: string, m: string, cardId: string, recipientId: string) {
        const source = await this.read(g, m, cardId)
        if (!source) return null
        const recipient = await this.db
            .getRepository(GroupParticipant)
            .findOneBy({ ...source.scope, groupId: g, id: recipientId, kind: 'assistant', active: true })
        if (!recipient?.runtimeConversationId || !recipient.runtimeThreadId) return null
        const assistant = await this.access.assistant(recipient.subjectId)
        const runtime = await this.db.getRepository(ChatConversation).findOneBy({
            ...source.scope,
            id: recipient.runtimeConversationId,
            xpertId: recipient.subjectId,
            threadId: recipient.runtimeThreadId,
            purpose: 'group_assistant_runtime'
        })
        if (!runtime || (runtime.projectId ?? null) !== source.projectId || !assistant.publishAt) return null
        // A review is disclosed to the previewed audience only. Viewing an alias never grants access.
        const audience = async (tx: import('typeorm').EntityManager) => {
            const { humans: people, digest } = await groupAudience(tx, this.access, source.scope, g)
            if (!people.some((person) => person.id === source.actor.id && person.subjectId === source.actor.subjectId))
                throw groupDenied()
            return digest
        }
        const snapshot = await audience(this.db.manager)
        const proof = JSON.stringify([
            source.version,
            recipientId,
            assistant.id,
            assistant.publishAt,
            runtime.id,
            snapshot
        ])
        const check = async (tx: import('typeorm').EntityManager) => {
            if ((await audience(tx)) !== snapshot) throw groupDenied()
        }
        const text = groupCardReviewRequest(source.sequence, source.quote)
        return { ...source, proof, text, check }
    }

    async resolve(g: string, m: string, body: unknown) {
        try {
            const source = await this.read(g, m, identity.parse(body).cardId)
            return source ? { status: 'resolved', open: source.open } : unavailable
        } catch {
            return unavailable
        }
    }

    async quote(g: string, m: string, body: unknown) {
        try {
            const source = await this.read(g, m, identity.parse(body).cardId)
            return source ? { status: 'resolved', text: source.quote } : unavailable
        } catch {
            return unavailable
        }
    }

    async review(g: string, m: string, body: unknown) {
        try {
            const { cardId, recipientId } = prepare.parse(body)
            const source = await this.reviewSource(g, m, cardId, recipientId)
            return source
                ? { status: 'prepared', text: source.text, ticket: issueReviewGrant(source.proof) }
                : unavailable
        } catch {
            return unavailable
        }
    }

    async submit(g: string, m: string, body: unknown) {
        let attempted = false
        try {
            const { cardId, recipientId, ticket } = confirm.parse(body)
            const source = await this.reviewSource(g, m, cardId, recipientId)
            if (!source) return unavailable
            const id = verifyReviewGrant(ticket, source.proof)
            if (!id) return unavailable
            attempted = true
            const result = await this.messages.publish(
                source.group,
                source.actor,
                { intent: 'request', recipientIds: [recipientId], clientMessageId: id, text: source.text },
                undefined,
                'review:' + id,
                false,
                m,
                undefined,
                undefined,
                { kind: 'review', check: source.check }
            )
            // The committed message owns a durable receipt. A transport delay cannot undo acceptance.
            await this.outbox.flush(g).catch(() => this.logger.warn('Group review deferred to outbox recovery'))
            return { status: 'accepted', messageId: result.id }
        } catch {
            return attempted ? { status: 'unknown' } : unavailable
        }
    }
}
