import { ChannelActionDecisionsCapability } from '@xpert-ai/plugin-sdk'
import { RuntimeCapabilityProvider } from '../../shared/runtime'
import { enqueueNotification } from '../notification.outbox'
import { HttpException, Injectable } from '@nestjs/common'
import { DataSource, MoreThan } from 'typeorm'
import {
    privateDecisionReplySchema,
    privateDecisionFeedbackStatusSchema,
    type HumanDecisionResult,
    type PrivateDecisionReply
} from '@xpert-ai/contracts'
import { ActionNotificationSources } from '../actions/action-notification.sources'
import { ActionNotificationDelivery } from './notification-delivery.entity'
import { NotificationChannels } from './notification-channels.service'
import { UserNotificationEntity, AgentOutputPreference } from '../notification.entities'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { digest } from '../notification-delivery.utils'

@Injectable()
@RuntimeCapabilityProvider(ChannelActionDecisionsCapability)
export class ActionDecisionService {
    constructor(
        private readonly db: DataSource,
        private readonly channels: NotificationChannels,
        private readonly sources: ActionNotificationSources
    ) {}

    async capture(
        scope: { tenantId: string; organizationId: string; integrationId: string; channel: string },
        raw: PrivateDecisionReply,
        eventId: string
    ) {
        const reply = privateDecisionReplySchema.parse(raw)
        if (!eventId || eventId.length > 256) return false
        // A button can arrive before the provider acknowledgement is persisted.
        const row = await this.db.getRepository(ActionNotificationDelivery).findOneBy({
            ...scope,
            channel: scope.channel,
            ...(reply.input.type === 'button'
                ? { attemptId: reply.input.interactionId }
                : { providerMessageId: reply.parentId })
        })
        if (!row?.decision || !row.attemptId || !['accepted', 'pending'].includes(row.state)) return false
        await this.db.transaction((tx) =>
            enqueueNotification(
                tx,
                row.tenantId,
                row.userId,
                'action-decision:' +
                    digest([scope.tenantId, scope.organizationId, scope.channel, scope.integrationId, eventId]),
                {
                    type: 'action.decision.submit',
                    channel: scope.channel,
                    integrationId: scope.integrationId,
                    organizationId: scope.organizationId,
                    reply
                }
            )
        )
        return true
    }

    /** Only called after the channel ingress has authenticated the callback and private chat. */
    async submit(
        scope: { tenantId: string; organizationId: string; integrationId: string; channel: string },
        reply: PrivateDecisionReply,
        commandId: string
    ): Promise<HumanDecisionResult | null> {
        const { integrationId, channel, ...tenantScope } = scope
        const deliveries = await this.db.getRepository(ActionNotificationDelivery).findBy({
            ...tenantScope,
            integrationId,
            channel: scope.channel,
            providerMessageId: reply.parentId
        })
        if (!deliveries.length) {
            if (
                reply.input.type === 'button' &&
                (await this.db.getRepository(ActionNotificationDelivery).existsBy({
                    ...tenantScope,
                    integrationId,
                    channel: scope.channel,
                    attemptId: reply.input.interactionId,
                    state: 'pending',
                    attemptedAt: MoreThan(new Date(Date.now() - 120000))
                }))
            )
                throw new Error('decision_delivery_pending')
            return null
        }
        const [row] = deliveries
        if (
            deliveries.length !== 1 ||
            row.state !== 'accepted' ||
            !row.decision ||
            !row.decisionVersion ||
            row.chatDigest !== digest([reply.chatId]) ||
            (reply.input.type === 'button' && reply.input.interactionId !== row.attemptId)
        )
            return { status: 'forbidden' }
        const answer = reply.input
        const choice = row.decision.choices.find((c) =>
            answer.type === 'button' ? c.key === answer.choice : c.replyCommand === answer.text
        )
        if (!choice) return { status: 'forbidden' }
        let resolved = false
        try {
            return await this.channels.asRecipient(row, async () => {
                const app = await this.db
                    .getRepository(PluginApplicationInstallation)
                    .findOneBy({ id: row.installationId, ...tenantScope, status: 'ready' })
                const settings = app?.notifications?.channels[scope.channel]
                if (!settings?.enabled || app.notifications.revision !== row.settingsRevision)
                    return { status: 'forbidden' }
                const target = await this.channels.resolve(row, scope.channel, settings)
                if (
                    !target ||
                    !target.sendDecision ||
                    target.connectionId !== integrationId ||
                    target.fingerprint !== row.targetDigest ||
                    !target.acceptsReply?.(reply)
                )
                    return { status: 'forbidden' }
                const notice = await this.db
                    .getRepository(UserNotificationEntity)
                    .findOneBy({ id: row.notificationId, tenantId: row.tenantId, userId: row.userId })
                if (notice?.source.type !== 'action') return { status: 'closed' }
                const preference = await this.db.getRepository(AgentOutputPreference).findOneBy({
                    ...tenantScope,
                    userId: row.userId,
                    kind: notice.source.provider,
                    channel: scope.channel
                })
                if (preference?.enabled === false) return { status: 'forbidden' }
                const result = await this.sources.decide(row, notice.source, {
                    version: row.decisionVersion,
                    choice: choice.key,
                    commandId
                })
                resolved = true
                const feedback = privateDecisionFeedbackStatusSchema.safeParse(result.status)
                if (feedback.success && target.updateDecision)
                    await target.updateDecision(reply.parentId, feedback.data, choice.label)
                return result
            })
        } catch (error) {
            if (!resolved && error instanceof HttpException && [401, 403, 404].includes(error.getStatus()))
                return { status: 'forbidden' }
            throw error
        }
    }
}
