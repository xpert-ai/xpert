import { isDeepStrictEqual } from 'node:util'
import { AGENT_OUTBOX_SOURCE, agentReminder, type AssistantOutput } from '../agent-outbox/agent-outbox.schema'
import { OUTBOX_KIND_PREFIX, outboxKind } from '../agent-outbox/rules.schema'
import type { Target } from '../agent-outbox/outbox-catalog'
import { OutboxSend } from '../agent-outbox/outbox.entities'
import { ConflictException, Injectable } from '@nestjs/common'
import { DataSource, EntityManager, IsNull } from 'typeorm'
import { agentOutputReferenceSchema, type AgentOutputReference } from '@xpert-ai/contracts'
import type { AgentEventContext, AgentOutputSource } from '@xpert-ai/plugin-sdk'
import { AgentEventBinding } from '../../agent-event/agent-event.entity'
import { enqueueNotification } from '../notification.outbox'
import {
    AgentOutputDelivery,
    AgentOutputMember,
    AgentOutputMessage,
    AgentOutputPreference
} from '../notification.entities'
import { notificationError } from '../notification.errors'
import { digest, quietUntil, type Recipient } from '../notification-delivery.utils'

export function lockRecipient(tx: EntityManager, scope: Recipient) {
    return tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        digest([scope.tenantId, scope.organizationId, scope.userId])
    ])
}

export const outputBatchSize = 20

export function outputGroupKey(
    scope: Recipient,
    channel: AgentOutputPreference['channel'],
    kind: string,
    revision: number,
    window: string
) {
    return digest([scope.tenantId, scope.organizationId, scope.userId, channel, kind, revision, window])
}

@Injectable()
export class OutputStore {
    constructor(private readonly db: DataSource) {}

    async collect(binding: AgentEventBinding, context: AgentEventContext, source: AgentOutputSource) {
        let failure: { error: unknown } | undefined
        for (const raw of await source.listPending(context, 32)) {
            context.signal.throwIfAborted()
            let authorized: AgentOutputReference | undefined
            try {
                const ref = agentOutputReferenceSchema.parse(raw) as AgentOutputReference
                if (
                    ref.kind === agentReminder.key ||
                    ref.kind.startsWith(OUTBOX_KIND_PREFIX) ||
                    !source.kinds.some((k) => k.key === ref.kind) ||
                    ref.recipientId !== binding.userId
                )
                    throw notificationError('denied')
                authorized = ref
                const id = await this.storeReference(binding, ref)
                if ((await source.acknowledge(context, ref, id)) === 'conflict') throw notificationError('conflict')
            } catch (error) {
                context.signal.throwIfAborted()
                failure ??= { error }
                if (authorized && source.defer) {
                    const retryAt =
                        error instanceof ConflictException ? null : new Date(Date.now() + 60_000).toISOString()
                    try {
                        await source.defer(context, authorized, retryAt)
                    } catch (deferError) {
                        failure = { error: deferError }
                    }
                }
            }
        }
        if (failure) throw failure.error
    }

    async storeAssistant(scope: Recipient, assistant: AssistantOutput, outputKey: string, executionId?: string) {
        return this.db.transaction(async (tx) => {
            const identity = {
                tenantId: scope.tenantId,
                organizationId: scope.organizationId,
                assistantId: assistant.assistantId,
                actorId: scope.userId,
                callKey: outputKey
            }
            await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [digest([identity])])
            await lockRecipient(tx, scope)
            const key = { ...scope, plugin: AGENT_OUTBOX_SOURCE, kind: agentReminder.key, outputKey }
            const existing = await tx.findOneBy(AgentOutputMessage, key)
            if (existing) {
                if (!isDeepStrictEqual(existing.assistant, assistant)) throw notificationError('conflict')
                return { status: 'duplicate' as const, messageId: existing.id }
            }
            const fingerprint = digest([assistant])
            const previous = await tx.findOneBy(OutboxSend, identity)
            if (previous) {
                if (previous.typeId || previous.fingerprint !== fingerprint) throw notificationError('conflict')
                return { status: 'duplicate' as const, messageId: previous.id }
            }
            const reference: AgentOutputReference = {
                schemaVersion: 1,
                key: outputKey,
                kind: key.kind,
                revision: '1',
                recipientId: scope.userId,
                publishedAt: new Date().toISOString()
            }
            const message = await tx.save(AgentOutputMessage, {
                ...key,
                reference,
                assistant,
                bindingId: null,
                bindingRevision: null
            })
            await tx.insert(OutboxSend, {
                id: message.id,
                ...identity,
                version: 0,
                typeId: null,
                source: null,
                executionId: executionId ?? null,
                test: false,
                name: 'self',
                recipients: 1,
                fingerprint
            })
            const queued = await this.queue(tx, scope, reference, message.id)
            return { status: queued ? ('queued' as const) : ('muted' as const), messageId: message.id }
        })
    }

    async queueTarget(tx: EntityManager, send: OutboxSend, target: Target) {
        const scope = { tenantId: send.tenantId, organizationId: send.organizationId, userId: target.userId }
        await lockRecipient(tx, scope)
        const kind = outboxKind(send.typeId)
        const reference: AgentOutputReference = {
            schemaVersion: 1,
            kind,
            key: send.id,
            recipientId: target.userId,
            revision: String(send.version),
            publishedAt: send.createdAt.toISOString()
        }
        const message = await tx.save(AgentOutputMessage, {
            ...scope,
            plugin: AGENT_OUTBOX_SOURCE,
            kind,
            outputKey: send.id,
            reference,
            route: { sendId: send.id, rows: target.rows }
        })
        return this.queue(tx, scope, reference, message.id, target.channels)
    }

    private storeReference(binding: AgentEventBinding, ref: AgentOutputReference) {
        return this.db.transaction(async (tx) => {
            const { tenantId, organizationId, userId, plugin } = binding
            const scope = { tenantId, organizationId, userId }
            await lockRecipient(tx, scope)
            const active = await tx.findOne(AgentEventBinding, {
                where: { ...scope, id: binding.id, revision: binding.revision, state: 'enabled' },
                lock: { mode: 'pessimistic_read' }
            })
            if (!active) throw notificationError('unavailable')
            const key = { ...scope, plugin, kind: ref.kind, outputKey: ref.key }
            const existing = await tx.findOneBy(AgentOutputMessage, key)
            if (existing) {
                if (
                    existing.reference.revision !== ref.revision ||
                    existing.reference.publishedAt !== ref.publishedAt ||
                    existing.bindingId !== binding.id ||
                    existing.bindingRevision !== binding.revision
                )
                    throw notificationError('conflict')
                return existing.id
            }
            const message = await tx.save(AgentOutputMessage, {
                ...key,
                bindingId: binding.id,
                bindingRevision: binding.revision,
                reference: ref
            })
            await this.queue(tx, scope, ref, message.id)
            return message.id
        })
    }

    // Both producers hold the same recipient lock until message, membership and outbox commit.
    private async queue(
        tx: EntityManager,
        scope: Recipient,
        ref: AgentOutputReference,
        messageId: string,
        allowed?: string[] | null
    ) {
        let queued = false
        const { tenantId, userId } = scope
        const configured = await tx.findBy(AgentOutputPreference, { ...scope, kind: ref.kind })
        for (const channel of new Set(['in_app', ...configured.map((p) => p.channel)])) {
            if (allowed && !allowed.includes(channel)) continue
            const p = configured.find((entry) => entry.channel === channel)
            if (!(p?.enabled ?? channel === 'in_app') || (p && Date.parse(ref.publishedAt) < p.enabledSince.getTime()))
                continue
            const due = quietUntil(new Date(), p?.quiet)
            const revision = p?.revision ?? 0
            const groupKey = outputGroupKey(scope, channel, ref.kind, revision, due?.toISOString() ?? messageId)
            let delivery =
                due &&
                (await tx.findOne(AgentOutputDelivery, {
                    where: { groupKey, state: 'pending', attemptId: IsNull() },
                    order: { createdAt: 'DESC', id: 'DESC' },
                    lock: { mode: 'pessimistic_write' }
                }))
            if (!delivery || (await tx.countBy(AgentOutputMember, { deliveryId: delivery.id })) >= outputBatchSize) {
                delivery = await tx.save(AgentOutputDelivery, {
                    ...scope,
                    kind: ref.kind,
                    channel,
                    groupKey,
                    preferenceRevision: revision,
                    state: 'pending'
                })
                await enqueueNotification(
                    tx,
                    tenantId,
                    userId,
                    'output:' + delivery.id,
                    { type: 'agent.output.dispatch', deliveryId: delivery.id },
                    due ?? undefined
                )
            }
            queued = true
            await tx.insert(AgentOutputMember, {
                tenantId,
                deliveryId: delivery.id,
                messageId,
                channel
            })
        }
        return queued
    }
}
