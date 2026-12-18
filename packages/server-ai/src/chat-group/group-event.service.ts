import { audienceKey } from './group-audience'
import { randomUUID } from 'node:crypto'
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { Injectable, Logger } from '@nestjs/common'
import { DataSource, EntityManager, MoreThan, In } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { z } from 'zod'
import { AgentEventBinding, AgentEventInbox, AgentEventPartition } from '../agent-event/agent-event.entity'
import { checkMembers, eventKey } from './group-event-access'
import { GroupParticipant } from './group.entity'
import { GroupAccessService } from './group-access.service'
import { GroupMessagesService } from './group-messages.service'
import { GroupOutboxService } from './group-outbox.service'
import { groupDenied, groupConflict } from './group.errors'
import { DeliverGroupEvent } from './group-event.command'
import { GroupEventPlanner } from './group-event-planner'
import { groupEventAutoFollowUp } from './group-i18n'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { ChatMessage } from '../chat-message/chat-message.entity'

const base = { revision: z.number().int().positive(), shareWithGroup: z.literal(true) }
export const groupRouteInput = z
    .object({
        ...base,
        audience: z.string().regex(/^[a-f0-9]{64}$/),
        recipients: z.array(z.string().uuid()).min(1).max(16),
        objective: z.string().trim().min(1).max(400)
    })
    .strict()

@Injectable()
export class GroupEventService {
    constructor(
        private readonly db: DataSource,
        private readonly access: GroupAccessService
    ) {}

    async teams(assistantId: string) {
        if (RequestContext.currentApiPrincipal() || !z.string().uuid().safeParse(assistantId).success)
            throw groupDenied()
        const { userId, ...scope } = this.access.scope()
        await this.access.assistant(assistantId)
        const rows = await this.db.manager.findBy(GroupParticipant, {
            ...scope,
            subjectId: userId,
            active: true,
            kind: 'user',
            role: 'owner'
        })
        if (!rows.length) return []
        return this.db.manager.find(ChatConversation, {
            select: { id: true, title: true },
            where: { ...scope, id: In(rows.map((r) => r.groupId)), xpertId: assistantId, purpose: 'group' },
            order: { updatedAt: 'DESC' }
        })
    }
    async preview(groupId: string) {
        if (RequestContext.currentApiPrincipal()) throw groupDenied()
        const { group, scope } = await this.access.authorize(groupId, true)
        const members = await this.db.manager.findBy(GroupParticipant, { ...scope, groupId, active: true })
        return {
            audience: audienceKey(members),
            members: members.map((m) => ({ id: m.id, name: m.name, kind: m.kind, lead: m.subjectId === group.xpertId }))
        }
    }

    async configure(groupId: string, bindingId: string, raw: unknown) {
        const parsed = groupRouteInput.safeParse(raw)
        if (!parsed.success || RequestContext.currentApiPrincipal() || !z.string().uuid().safeParse(bindingId).success)
            throw groupDenied()
        const input = parsed.data
        const { group, actor, scope } = await this.access.authorize(groupId, true)
        const { revision, recipients: ids, objective } = input
        if (new Set(ids).size !== ids.length || !group.xpertId) throw groupDenied()
        return this.db.transaction(async (tx) => {
            const binding = await tx.findOne(AgentEventBinding, {
                where: {
                    ...scope,
                    id: bindingId,
                    userId: actor.subjectId,
                    xpertId: group.xpertId,
                    revision,
                    state: 'enabled',
                    capture: true
                },
                lock: { mode: 'pessimistic_write' }
            })
            if (!binding) throw groupDenied()
            const members = await tx.findBy(GroupParticipant, { ...scope, groupId, active: true })
            const audience = audienceKey(members)
            if (audience !== input.audience) throw groupDenied()
            const sender = members.find((m) => m.kind === 'assistant' && m.subjectId === binding.xpertId)
            if (!sender) throw groupDenied()
            const candidates = await Promise.all(
                ids.map(async (id) => {
                    const to = members.find((m) => m.id === id && m.kind === 'assistant')
                    if (!to || to.id === sender.id) throw groupDenied()
                    const target = await this.access.assistant(to.subjectId)
                    if (!target.publishAt) throw groupDenied()
                    return { id: to.id, assistant: to.subjectId, published: target.publishAt.toISOString() }
                })
            )
            const old = binding.groupTarget
            if (old?.revision === revision) {
                const prior = old.candidates.map((m) => m.id)
                if (
                    old.groupId !== groupId ||
                    JSON.stringify(prior) !== JSON.stringify(ids) ||
                    old.objective !== objective
                )
                    throw groupConflict()
                await checkMembers(tx, binding, this.access)
                return { state: 'enabled', revision, since: old.since }
            }
            const route = {
                groupId,
                revision,
                sender: sender.id,
                candidates,
                audience,
                objective,
                since: new Date().toISOString()
            }
            binding.groupTarget = route
            await checkMembers(tx, binding, this.access)
            await tx.update(AgentEventBinding, binding.id, { groupTarget: route })
            return { state: 'enabled', revision, since: route.since }
        })
    }
}

@CommandHandler(DeliverGroupEvent)
export class DeliverGroupEventHandler implements ICommandHandler<DeliverGroupEvent> {
    private readonly logger = new Logger(DeliverGroupEventHandler.name)

    constructor(
        private readonly db: DataSource,
        private readonly access: GroupAccessService,
        private readonly messages: GroupMessagesService,
        private readonly planner: GroupEventPlanner,
        private readonly outbox: GroupOutboxService
    ) {}

    private async authorize(tx: EntityManager, command: DeliverGroupEvent) {
        const { binding: b, claim, signal } = command
        signal.throwIfAborted()
        const current = await tx.findOne(AgentEventBinding, {
            where: {
                id: b.id,
                revision: b.revision,
                userId: b.userId,
                tenantId: b.tenantId,
                organizationId: b.organizationId
            },
            lock: { mode: 'pessimistic_write' }
        })
        const route = current?.groupTarget
        if (
            !current ||
            !route ||
            route.groupId !== b.groupTarget?.groupId ||
            Date.parse(claim.event.occurredAt) < Date.parse(route.since)
        )
            throw groupDenied()
        const receipt = await tx.findOneBy(AgentEventInbox, {
            tenantId: b.tenantId,
            organizationId: b.organizationId,
            id: claim.receiptId,
            binding: b.id,
            partition: claim.partition,
            state: 'processing',
            conflictCount: 0,
            sourceEventId: claim.event.sourceEventId
        })
        if (
            !receipt ||
            !(await tx.findOne(AgentEventPartition, {
                where: {
                    tenantId: b.tenantId,
                    organizationId: b.organizationId,
                    id: claim.partition,
                    binding: b.id,
                    owner: claim.owner,
                    fence: claim.fence,
                    expires: MoreThan(new Date())
                },
                lock: { mode: 'pessimistic_read' }
            }))
        )
            throw groupDenied()
        const members = await checkMembers(tx, current, this.access)
        signal.throwIfAborted()
        return { route, ...members }
    }

    async execute(command: DeliverGroupEvent) {
        const { binding: b, claim, summary, signal } = command
        const route = b.groupTarget
        if (
            !route ||
            !summary.title ||
            summary.title.length > 180 ||
            /[\n\r]/.test(summary.title) ||
            Date.parse(claim.event.occurredAt) < Date.parse(route.since)
        )
            throw groupDenied()
        const { group, actor } = await this.access.authorize(route.groupId, true)
        if (group.xpertId !== b.xpertId || actor.subjectId !== b.userId) throw groupDenied()
        // Authorize the live lease and audience before exposing the description to a model.
        // Release database locks before planning and revalidate at each write.
        const { sender, recipients, route: authorized } = await this.db.transaction((tx) => this.authorize(tx, command))
        const key = eventKey(b, claim.receiptId)
        if (await this.db.manager.existsBy(ChatMessage, { conversationId: group.id, groupPublicationId: key })) return
        // Consult the published Assistant outside a transaction. Do not turn a missing model into a fixed assignment.
        const proposed =
            authorized.history?.find((h) => h.receipt === claim.receiptId) ??
            (await this.planner.plan(b, summary, recipients, claim.receiptId, signal))
        const plan = await this.db.transaction(async (tx) => {
            const { route: current } = await this.authorize(tx, command)
            const prior = current.history?.find((h) => h.receipt === claim.receiptId)
            if (prior) return prior
            current.history = [proposed, ...(current.history ?? [])].slice(0, 24)
            await tx.update(AgentEventBinding, b.id, { groupTarget: current })
            return proposed
        })
        if (plan.action === 'observe') return
        if (plan.action === 'consult' && !recipients.some((m) => m.id === plan.recipient)) throw groupDenied()
        const text = groupEventAutoFollowUp(summary.title, plan.question)
        await this.messages.publish(
            group,
            sender,
            {
                intent: plan.action === 'consult' ? 'request' : 'message',
                recipientIds: plan.recipient ? [plan.recipient] : [],
                text,
                clientMessageId: randomUUID()
            },
            undefined,
            key,
            false,
            undefined,
            undefined,
            undefined,
            {
                kind: 'event',
                owner: b.userId,
                check: async (tx) => {
                    await this.authorize(tx, command)
                }
            }
        )
        // The message and its delivery receipt are committed. Use this host's
        // transport immediately, leaving recovery to the scanner if it is busy.
        if (plan.action === 'consult') {
            try {
                await this.outbox.flush(group.id)
            } catch {
                this.logger.warn('Group event delivery deferred to outbox recovery')
            }
        }
    }
}
