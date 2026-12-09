// Outbox and attempt claims commit before network I/O. A changed recipient or installation never redirects an old attempt.
import { Injectable, Logger } from '@nestjs/common'
import { DataSource, IsNull } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { NotificationChannels } from './notification-channels.service'
import { ActionNotificationSources } from '../actions/action-notification.sources'
import { ActionNotificationDelivery } from './notification-delivery.entity'
import { AgentOutputPreference, NotificationOutbox, UserNotificationEntity } from '../notification.entities'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { enqueueNotification } from '../notification.outbox'
import { digest, quietUntil } from '../notification-delivery.utils'

@Injectable()
export class ActionDeliveryService {
    private readonly logger = new Logger(ActionDeliveryService.name)
    constructor(
        private readonly db: DataSource,
        private readonly sources: ActionNotificationSources,
        private readonly channels: NotificationChannels
    ) {}

    async collect(notification: UserNotificationEntity) {
        if (notification.source.type !== 'action' || notification.actionState !== 'pending') return
        const current = await this.sources.delivery(notification, notification.source)
        if (!current || current.presentation.state !== 'pending') return
        const app = await this.db.getRepository(PluginApplicationInstallation).findOneBy({
            id: current.installationId,
            tenantId: notification.tenantId,
            organizationId: current.organizationId,
            status: 'ready'
        })
        const settings = app?.notifications
        if (!settings) return
        const scope = {
            tenantId: notification.tenantId,
            organizationId: current.organizationId,
            userId: notification.userId
        }
        const existing = await this.db
            .getRepository(ActionNotificationDelivery)
            .findBy({ notificationId: notification.id, tenantId: notification.tenantId })
        const pending = Object.entries(settings.channels).filter(
            ([channel, entry]) => entry.enabled && !existing.some((row) => row.channel === channel)
        )
        const targets = await this.channels.asRecipient(scope, async () => {
            const results = await Promise.allSettled(
                pending.map(async ([channel, entry]) => ({
                    channel,
                    target: await this.channels.resolve(scope, channel, entry)
                }))
            )
            return results.flatMap((result, index) => {
                if (result.status === 'fulfilled') return result.value.target ? [result.value] : []
                this.logger.warn(`Action notification destination unavailable: ${pending[index][0]}`)
                return []
            })
        })
        await this.db.transaction(async (tx) => {
            await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
                'action-delivery:' + notification.id
            ])
            for (const { channel, target } of targets) {
                if (await tx.existsBy(ActionNotificationDelivery, { notificationId: notification.id, channel }))
                    continue
                const row = await tx.save(ActionNotificationDelivery, {
                    tenantId: notification.tenantId,
                    organizationId: current.organizationId,
                    userId: notification.userId,
                    notificationId: notification.id,
                    installationId: app.id,
                    channel,
                    settingsRevision: settings.revision,
                    integrationId: target.connectionId,
                    targetDigest: target.fingerprint,
                    state: 'pending'
                })
                await enqueueNotification(tx, row.tenantId, row.userId, 'action-delivery:' + row.id, {
                    type: 'action.notification.dispatch',
                    deliveryId: row.id
                })
            }
        })
    }

    async dispatch(outbox: NotificationOutbox, id: string) {
        const row = await this.db
            .getRepository(ActionNotificationDelivery)
            .findOneByOrFail({ id, tenantId: outbox.tenantId, userId: outbox.userId })
        if (row.state !== 'pending') return
        if (row.attemptId) {
            await this.db
                .getRepository(ActionNotificationDelivery)
                .update(
                    { id, state: 'pending', attemptId: row.attemptId },
                    { state: 'unknown', reason: 'attempt_interrupted' }
                )
            return
        }
        return this.channels.asRecipient(row, async () => {
            const notice = await this.db
                .getRepository(UserNotificationEntity)
                .findOneBy({ id: row.notificationId, tenantId: row.tenantId, userId: row.userId })
            const current = notice?.source.type === 'action' ? await this.sources.delivery(row, notice.source) : null
            const app = await this.db.getRepository(PluginApplicationInstallation).findOneBy({
                id: row.installationId,
                tenantId: row.tenantId,
                organizationId: row.organizationId,
                status: 'ready'
            })
            const settings = app?.notifications
            const preference = await this.db.getRepository(AgentOutputPreference).findOneBy({
                tenantId: row.tenantId,
                organizationId: row.organizationId,
                userId: row.userId,
                kind: notice?.source.type === 'action' ? notice.source.provider : '',
                channel: row.channel
            })
            if (
                !current ||
                current.presentation.state !== 'pending' ||
                current.installationId !== row.installationId ||
                !settings?.channels[row.channel]?.enabled ||
                settings.revision !== row.settingsRevision ||
                preference?.enabled === false
            ) {
                await this.db
                    .getRepository(ActionNotificationDelivery)
                    .update(id, { state: 'cancelled', reason: 'destination_or_action_changed' })
                return
            }
            const due = quietUntil(new Date(), preference?.quiet)
            if (due) {
                await this.db.getRepository(NotificationOutbox).update(
                    { id: outbox.id, leaseId: outbox.leaseId, state: 'pending' },
                    {
                        availableAt: due,
                        leaseId: null,
                        leaseUntil: null,
                        attempts: 0
                    }
                )
                return 'deferred'
            }
            const target = await this.channels.resolve(row, row.channel, settings.channels[row.channel])
            if (!target) throw new Error('NOTIFICATION_DESTINATION_UNAVAILABLE')
            if (target.fingerprint !== row.targetDigest) {
                await this.db
                    .getRepository(ActionNotificationDelivery)
                    .update(id, { state: 'cancelled', reason: 'recipient_changed' })
                return
            }
            const decision = target.sendDecision ? current.decision : undefined
            const attemptId = randomUUID()
            const claimed = await this.db.transaction(async (tx) => {
                const owned = await tx.findOne(NotificationOutbox, {
                    where: { id: outbox.id, leaseId: outbox.leaseId, state: 'pending' },
                    lock: { mode: 'pessimistic_write' }
                })
                if (!owned || !owned.leaseUntil || owned.leaseUntil <= new Date()) return false
                const changed = await tx.update(
                    ActionNotificationDelivery,
                    { id, state: 'pending', attemptId: IsNull() },
                    {
                        attemptId,
                        attemptedAt: new Date(),
                        targetDigest: target.fingerprint,
                        decision: decision ?? null,
                        decisionVersion: current.decisionVersion ?? null
                    }
                )
                return changed.affected === 1
            })
            if (!claimed) return
            const url = this.channels.link(row.notificationId)
            const title = current.presentation.title
            const receipt = await (
                decision
                    ? target.sendDecision({ title, fields: [], decision, openUrl: url }, attemptId)
                    : target.send({ title, url }, attemptId)
            ).catch(() => ({ status: 'unknown' }) as const)
            await this.db.getRepository(ActionNotificationDelivery).update(
                { id, attemptId },
                {
                    state: receipt.status,
                    providerMessageId: receipt.status === 'accepted' ? receipt.messageId : null,
                    chatDigest: receipt.status === 'accepted' && 'chatId' in receipt ? digest([receipt.chatId]) : null,
                    reason: receipt.status === 'accepted' ? null : 'channel_' + receipt.status
                }
            )
        })
    }
}
