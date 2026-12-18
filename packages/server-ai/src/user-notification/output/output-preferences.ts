import { isDeepStrictEqual } from 'node:util'
import { OutboxCatalog } from '../agent-outbox/outbox-catalog'
import { OUTBOX_KIND_PREFIX } from '../agent-outbox/rules.schema'
import { agentReminder } from '../agent-outbox/agent-outbox.schema'
import { ActionNotificationSources } from '../actions/action-notification.sources'
import { NotificationChannels } from '../channels/notification-channels.service'
import { AgentEventSources } from '../../agent-event/agent-event-sources'
import { AgentEventBinding } from '../../agent-event/agent-event.entity'
import { EventBindingAccessService } from '../../agent-event/event-binding-access.service'
import { HttpException, Injectable } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { OutputPreference, NotificationChannelSettings, OutputPreferenceForm } from '@xpert-ai/contracts'
import { DataSource, EntityManager, In } from 'typeorm'
import {
    AgentOutputPreference,
    AgentOutputDelivery,
    AgentOutputMember,
    NotificationOutbox,
    UserNotificationEntity
} from '../notification.entities'
import { notificationScope } from '../notification.scope'
import { notificationError } from '../notification.errors'
import { RuntimeMessageAccessService } from '../../handoff/runtime-messaging/runtime-message-access.service'
import { lockRecipient, outputBatchSize, outputGroupKey } from './output-store'
import { quietUntil, type Recipient } from '../notification-delivery.utils'

@Injectable()
export class OutputPreferences {
    constructor(
        private readonly db: DataSource,
        private readonly channels: NotificationChannels,
        private readonly actors: RuntimeMessageAccessService,
        private readonly sources: AgentEventSources,
        private readonly access: EventBindingAccessService,
        private readonly actions: ActionNotificationSources,
        private readonly catalog: OutboxCatalog
    ) {}

    private scope(): Recipient {
        const organizationId = RequestContext.getScope().organizationId
        if (!organizationId) throw notificationError('denied')
        return { ...notificationScope(), organizationId }
    }

    private async kinds(scope: Recipient) {
        const kinds = new Map<
            string,
            {
                key: string
                label: { en_US: string; zh_Hans: string }
                applicationManaged?: boolean
                channels?: OutputPreference['channel'][]
            }
        >()
        for (const binding of await this.db.manager.findBy(AgentEventBinding, { ...scope, state: 'enabled' })) {
            try {
                await this.access.assertAccessible(binding)
                for (const kind of this.sources.resolve(binding).outputs?.kinds ?? []) kinds.set(kind.key, kind)
            } catch (error) {
                if (!(error instanceof HttpException && [401, 403, 404].includes(error.getStatus()))) throw error
            }
        }
        const notices = await this.db.getRepository(UserNotificationEntity).find({
            where: { tenantId: scope.tenantId, userId: scope.userId, kind: 'action.required', actionState: 'pending' },
            take: 100
        })
        for (const notice of notices)
            if (notice.source.type === 'action') {
                const current = await this.actions.delivery(scope, notice.source)
                if (current?.organizationId === scope.organizationId)
                    kinds.set(notice.source.provider, {
                        key: notice.source.provider,
                        label: { en_US: 'Action required', zh_Hans: '待处理事项' },
                        applicationManaged: true,
                        channels: (await this.channels.forms(scope)).map((c) => c.channel)
                    })
            }
        // Users can choose their channels before any Assistant has sent its first reminder.
        for (const key of kinds.keys()) if (key.startsWith(OUTBOX_KIND_PREFIX)) kinds.delete(key)
        for (const kind of await this.catalog.kinds(scope)) kinds.set(kind.key, kind)
        kinds.set(agentReminder.key, agentReminder)
        return Array.from(kinds.values())
    }

    // Workbench rules need only channel names and availability. Never return personal forms or options.
    async channelOptions({ tenantId, organizationId, userId }: Recipient) {
        const scope = { tenantId, organizationId, userId }
        return this.actors.withControlActor(scope, async () =>
            (await this.channels.forms(scope)).map(({ channel, label, available }) => ({ channel, label, available }))
        )
    }

    async list(): Promise<OutputPreferenceForm> {
        const scope = this.scope()
        return this.actors.withControlActor(scope, async () => {
            const preferences = await this.db
                .getRepository(AgentOutputPreference)
                .find({ where: scope, select: ['kind', 'channel', 'enabled', 'quiet', 'delivery'] })
            const available = await this.channels.forms(scope)
            const missing = [...new Set(preferences.map((p) => p.channel))].filter(
                (channel) => channel !== 'in_app' && !available.some((c) => c.channel === channel)
            )
            return {
                preferences,
                kinds: await this.kinds(scope),
                channels: [...available, ...(await this.channels.forms(scope, missing))]
            }
        })
    }

    target(scope: Recipient, channel: string, delivery: NotificationChannelSettings | null) {
        return delivery ? this.channels.resolve(scope, channel, delivery) : Promise.resolve(null)
    }
    inbound(...args: Parameters<NotificationChannels['inbound']>) {
        return this.channels.inbound(...args)
    }

    async save(input: OutputPreference) {
        const scope = this.scope()
        return this.actors.withControlActor(scope, async () => {
            if (
                input.enabled &&
                !(await this.kinds(scope)).some(
                    (k) => k.key === input.kind && (!k.channels || k.channels.includes(input.channel))
                )
            )
                throw notificationError('denied')
            const managed = this.actions.supportsDelivery(input.kind)
            if (managed || input.channel === 'in_app') input = { ...input, delivery: null }
            if (input.enabled && !managed && input.channel !== 'in_app') {
                if (!input.delivery) throw notificationError('invalid')
                input = {
                    ...input,
                    delivery: await this.channels.normalize(scope, input.channel, { ...input.delivery, enabled: true })
                }
            }
            const target =
                input.enabled && !managed && input.channel !== 'in_app'
                    ? await this.target(scope, input.channel, input.delivery)
                    : null
            if (input.enabled && !managed && input.channel !== 'in_app' && !target) throw notificationError('denied')
            const key = { ...scope, kind: input.kind, channel: input.channel }
            await this.db.transaction(async (tx) => {
                await lockRecipient(tx, scope)
                const old = await tx.findOneBy(AgentOutputPreference, key)
                const fingerprint = target?.fingerprint ?? null
                const changed =
                    input.enabled !== (old?.enabled ?? input.channel === 'in_app') ||
                    fingerprint !== (old?.targetDigest ?? null) ||
                    // JSONB can reorder keys without changing the receiver. A quiet-hours edit must not invalidate that target.
                    !isDeepStrictEqual(input.delivery, old?.delivery ?? null)
                const preference = await tx.save(AgentOutputPreference, {
                    ...old,
                    ...key,
                    ...input,
                    integrationId: null, // Retired column is kept for migration compatibility only.
                    targetDigest: fingerprint,
                    revision: (old?.revision ?? 0) + (changed ? 1 : 0),
                    enabledSince: changed ? new Date() : (old?.enabledSince ?? new Date(0))
                })
                const quietChanged =
                    input.quiet?.zone !== old?.quiet?.zone ||
                    input.quiet?.start !== old?.quiet?.start ||
                    input.quiet?.end !== old?.quiet?.end
                if (changed || quietChanged) await this.reschedule(tx, preference, key, quietChanged && !changed)
            })
            return { saved: true }
        })
    }

    // The caller holds the same recipient lock used by collection and dispatch.
    private async reschedule(
        tx: EntityManager,
        preference: AgentOutputPreference,
        key: Recipient & Pick<OutputPreference, 'kind' | 'channel'>,
        regroup: boolean
    ) {
        const now = new Date()
        const due = regroup && preference.enabled ? quietUntil(now, preference.quiet) : null
        const pending = await tx.find(AgentOutputDelivery, {
            where: { ...key, state: 'pending' },
            order: { createdAt: 'ASC', id: 'ASC' }
        })
        const mutable = pending.filter((d) => !d.attemptId && d.preferenceRevision === preference.revision)
        if (due && mutable.length) {
            const groupKey = outputGroupKey(key, key.channel, key.kind, preference.revision, due.toISOString())
            const members = await tx.find(AgentOutputMember, {
                where: { deliveryId: In(mutable.map((d) => d.id)) },
                order: { createdAt: 'ASC', id: 'ASC' }
            })
            for (const [index, delivery] of mutable.entries()) {
                const batch = members.slice(index * outputBatchSize, (index + 1) * outputBatchSize)
                if (!batch.length) {
                    await tx.update(AgentOutputDelivery, delivery.id, {
                        state: 'cancelled',
                        reason: 'quiet_window_regrouped'
                    })
                    continue
                }
                await tx.update(AgentOutputDelivery, delivery.id, { groupKey })
                const moved = batch.filter((member) => member.deliveryId !== delivery.id)
                if (moved.length)
                    await tx.update(AgentOutputMember, { id: In(moved.map((m) => m.id)) }, { deliveryId: delivery.id })
            }
        }
        for (const delivery of pending) {
            await tx.update(
                NotificationOutbox,
                { tenantId: key.tenantId, eventKey: 'output:' + delivery.id, state: 'pending' },
                { availableAt: now }
            )
        }
    }
}
