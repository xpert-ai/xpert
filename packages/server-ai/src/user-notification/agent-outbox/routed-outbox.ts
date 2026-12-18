// A type selection binds to the revision the model saw. Replays return the original receipt
// without expanding the directory again. No provider call is made inside a transaction.
import { Injectable } from '@nestjs/common'
import { DataSource, EntityManager, MoreThan } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { digest, type Recipient } from '../notification-delivery.utils'
import { notificationError } from '../notification.errors'
import { AgentOutputMember, AgentOutputMessage } from '../notification.entities'
import { OutputStore } from '../output/output-store'
import { AGENT_OUTBOX_SOURCE, assistantOutputSchema, type AssistantOutput } from './agent-outbox.schema'
import { assistantScope, canTrigger, organization, OutboxCatalog, targetFor } from './outbox-catalog'
import { OutboxSend, OutboxType } from './outbox.entities'
import { outboxKind, outboxRouteSchema, ruleSchema } from './rules.schema'

export type Selection = { key: string; version: number; id: string; name: string; description: string }
export type TriggerScope = Recipient & { assistantId: string; projectId?: string | null }
export const ruleLock = (tx: EntityManager, scope: TriggerScope, key: string) =>
    tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        digest(['outbox', scope.tenantId, scope.organizationId, scope.assistantId, key])
    ])
// Bosi uses an interactive ChatKit user session bound to exactly one Assistant.
// Dispatch and read run as restored users and never inherit a client credential.
export function authorizedActor(
    scope: Recipient,
    assistantId?: string,
    source?: { projectId?: string | null; conversationId?: string } | null
) {
    const principal = RequestContext.currentApiPrincipal()
    const grant = principal?.grantSource
    if (grant?.kind === 'project' && (!source?.projectId || source.projectId !== grant.projectId)) return false
    if (grant?.kind === 'conversation' && (!source?.conversationId || source.conversationId !== grant.conversationId))
        return false
    const user = RequestContext.currentUser()
    return (
        !!user?.id &&
        user.type === UserType.USER &&
        user.id === scope.userId &&
        user.tenantId === scope.tenantId &&
        RequestContext.getOrganizationId() === scope.organizationId &&
        (!principal ||
            (!!assistantId &&
                principal.principalType === 'client_secret' &&
                principal.clientSecretBindingType === SecretTokenBindingType.USER_XPERT &&
                principal.requestedUserId === scope.userId &&
                principal.requestedOrganizationId === scope.organizationId &&
                principal.resourceScope?.kind === 'assistant' &&
                principal.resourceScope.xpertId === assistantId))
    )
}

@Injectable()
export class RoutedOutbox {
    constructor(
        private readonly db: DataSource,
        private readonly catalog: OutboxCatalog,
        private readonly store: OutputStore
    ) {}

    async selections(scope: TriggerScope & { conversationId?: string }): Promise<Selection[]> {
        if (!authorizedActor(scope, scope.assistantId, scope)) return []
        const active = await this.catalog.active(scope, scope.assistantId)
        if (!active.length) return []
        const actor = await this.catalog.member(scope, this.db.manager, scope.projectId)
        return active.flatMap((type) => {
            const rule = ruleSchema.parse(type.live)
            if (!canTrigger(rule, actor, scope.projectId)) return []
            return [
                { key: type.key, id: type.id, version: type.published, name: rule.name, description: rule.description }
            ]
        })
    }

    async submit(
        scope: TriggerScope,
        choice: Selection,
        source: AssistantOutput | null,
        executionId: string | null,
        callKey: string,
        test = false
    ) {
        if (
            !authorizedActor(scope, scope.assistantId, source) ||
            (!test &&
                (!source || source.assistantId !== scope.assistantId || source.projectId !== (scope.projectId ?? null)))
        )
            throw notificationError('denied')
        const identity = { ...assistantScope(scope, scope.assistantId), actorId: scope.userId, callKey }
        const fingerprint = digest([choice.key, source, test])
        return this.db.transaction(async (tx) => {
            await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [digest([identity])])
            const existing = await tx.findOneBy(OutboxSend, identity)
            if (existing) {
                if (existing.fingerprint !== fingerprint) throw notificationError('conflict')
                return { status: 'duplicate', notificationId: existing.id }
            }
            await ruleLock(tx, scope, choice.key)
            const type = await tx.findOneBy(OutboxType, {
                ...assistantScope(scope, scope.assistantId),
                key: choice.key,
                id: choice.id,
                archived: false
            })
            if (!type?.published || type.published !== choice.version) throw notificationError('unavailable')
            const rule = ruleSchema.parse(type.live)
            const actor = await this.catalog.member(scope, tx, scope.projectId)
            if (!actor || (!test && !canTrigger(rule, actor, scope.projectId))) throw notificationError('denied')
            const targets = test
                ? [{ userId: scope.userId, rows: [], channels: ['in_app'] }]
                : await this.catalog.resolve(tx, scope, rule)
            if (!targets.length) throw notificationError('denied')
            // The type lock serializes quota checks and publication; targets arrive in stable UUID order.
            const sent = await tx.countBy(OutboxSend, {
                typeId: type.id,
                createdAt: MoreThan(new Date(Date.now() - 3600000)),
                test
            })
            if (sent >= (test ? 10 : rule.perHour)) throw notificationError('limit')
            const send = await tx.save(OutboxSend, {
                ...identity,
                version: type.published,
                typeId: type.id,
                source,
                executionId,
                test,
                fingerprint,
                name: rule.name,
                recipients: targets.length,
                createdAt: new Date()
            })
            let queued = false
            for (const t of targets) if (await this.store.queueTarget(tx, send, t)) queued = true
            if (!queued) throw notificationError('denied')
            // Limit external exposure independently of the head count. Reject atomically, before the worker can see any row.
            const external = await tx
                .createQueryBuilder(AgentOutputMember, 'b')
                .innerJoin(AgentOutputMessage, 'm', 'm.id=b.messageId')
                .where(
                    'm.tenantId=:tenantId AND m.organizationId=:organizationId AND m.kind=:kind AND m.outputKey=:id',
                    { ...organization(send), kind: outboxKind(type.id), id: send.id }
                )
                .andWhere("b.channel <> 'in_app'")
                .getCount()
            if (external > 100) throw notificationError('limit')
            return { status: 'queued', notificationId: send.id }
        })
    }

    async resolve(message: AgentOutputMessage, channel: string) {
        const route = outboxRouteSchema.safeParse(message.route)
        if (
            !route.success ||
            message.plugin !== AGENT_OUTBOX_SOURCE ||
            message.outputKey !== route.data.sendId ||
            message.reference.key !== message.outputKey ||
            message.reference.recipientId !== message.userId ||
            message.reference.kind !== message.kind ||
            !authorizedActor(message)
        )
            return null
        const send = await this.db.manager.findOneBy(OutboxSend, { id: route.data.sendId, ...organization(message) })
        if (!send || message.kind !== outboxKind(send.typeId) || message.reference.revision !== String(send.version))
            return null
        const type = await this.db.manager.findOneBy(OutboxType, {
            ...assistantScope(message, send.assistantId),
            id: send.typeId,
            published: send.version,
            archived: false
        })
        if (!type) return null
        const rule = ruleSchema.parse(type.live)
        if (send.test)
            return send.actorId === message.userId && channel === 'in_app' && (await this.catalog.member(message))
                ? { test: true as const, notice: rule.notice }
                : null
        const parsed = assistantOutputSchema.safeParse(send.source)
        if (!parsed.success || parsed.data.assistantId !== send.assistantId) return null
        const { projectId } = parsed.data
        const sender = { ...organization(send), userId: send.actorId }
        const actor = await this.catalog.member(sender, this.db.manager, projectId)
        const recipient = await this.catalog.member(message, this.db.manager, projectId)
        if (!canTrigger(rule, actor, projectId) || !recipient) return null
        const match = targetFor(rule, recipient, send.actorId, route.data.rows)
        if (!match || (match.channels && !match.channels.includes(channel))) return null
        return {
            test: false as const,
            sender,
            source: parsed.data as AssistantOutput,
            notice: rule.notice,
            content: rule.content
        }
    }
}
