import { isDeepStrictEqual } from 'node:util'
import { t } from 'i18next'
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    applicationNotificationSettingsSchema,
    type ApplicationNotificationForm,
    type ApplicationNotificationSettings,
    type PluginTemplateApplicationSummary
} from '@xpert-ai/contracts'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { detachedInstallation } from '../application/application-workspace-reset'
import { ApplicationAccessService } from '../application/application-access.service'
import { applicationInstallationIdentity } from '../application/application-scope'
import { NotificationChannels } from '../../user-notification/channels/notification-channels.service'

@Injectable()
export class ApplicationNotificationsService {
    constructor(
        private readonly db: DataSource,
        private readonly access: ApplicationAccessService,
        private readonly channels: NotificationChannels
    ) {}

    async form(app: PluginTemplateApplicationSummary): Promise<ApplicationNotificationForm> {
        await this.access.assertCanInitialize(app)
        if (!app.config.notifications)
            throw new BadRequestException({
                code: 'APPLICATION_NOTIFICATIONS_UNAVAILABLE',
                message: t('server-ai:Error.APPLICATION_NOTIFICATIONS_UNAVAILABLE', {
                    defaultValue: 'This application does not declare external notifications.'
                })
            })
        const identity = applicationInstallationIdentity(app)
        const row = await this.db.getRepository(PluginApplicationInstallation).findOneBy(identity)
        const existing = row && !(await detachedInstallation(this.db.manager, row)) ? row : null
        const channels = await this.channels.forms(
            { ...identity, userId: RequestContext.currentUserId() },
            app.config.notifications.channels
        )
        return { settings: existing?.notifications ?? { schemaVersion: 2, revision: 0, channels: {} }, channels }
    }

    async validate(app: PluginTemplateApplicationSummary, raw: ApplicationNotificationSettings) {
        const settings = applicationNotificationSettingsSchema.parse(raw)
        const form = await this.form(app)
        if (settings.revision !== form.settings.revision)
            throw new ConflictException({
                code: 'APPLICATION_NOTIFICATIONS_CHANGED',
                message: t('server-ai:Error.APPLICATION_NOTIFICATIONS_CHANGED', {
                    defaultValue: 'Notification settings changed. Reload before saving.'
                })
            })
        const scope = { ...applicationInstallationIdentity(app), userId: RequestContext.currentUserId() }
        for (const [channel, entry] of Object.entries(settings.channels)) {
            const descriptor = form.channels.find((c) => c.channel === channel)
            const previous = form.settings.channels[channel]
            if (!app.config.notifications.channels.includes(channel)) {
                if (!isDeepStrictEqual(previous, entry)) throw this.channels.invalid()
                continue
            }
            if (!descriptor?.available) {
                // Preserve missing-provider configuration; users can disable it, never silently re-enable it.
                if (
                    !previous ||
                    (entry.enabled && !previous.enabled) ||
                    entry.configVersion !== previous.configVersion ||
                    !isDeepStrictEqual(entry.config, previous.config)
                )
                    throw this.channels.invalid()
            } else if (entry.enabled) {
                settings.channels[channel] = await this.channels.normalize(scope, channel, entry)
            }
        }
        return settings
    }

    async save(app: PluginTemplateApplicationSummary, raw: ApplicationNotificationSettings) {
        const settings = await this.validate(app, raw)
        const identity = applicationInstallationIdentity(app)
        const row = await this.db.getRepository(PluginApplicationInstallation).findOneByOrFail(identity)
        const updated = await this.db
            .getRepository(PluginApplicationInstallation)
            .createQueryBuilder()
            .update()
            .set({ notifications: { ...settings, revision: settings.revision + 1 } })
            .where('id = :id AND "tenantId" = :tenantId AND "archivedAt" IS NULL', {
                id: row.id,
                tenantId: row.tenantId
            })
            .andWhere("COALESCE((notifications->>'revision')::int, 0) = :revision", { revision: settings.revision })
            .execute()
        if (updated.affected !== 1)
            throw new ConflictException({
                code: 'APPLICATION_NOTIFICATIONS_CHANGED',
                message: t('server-ai:Error.APPLICATION_NOTIFICATIONS_CHANGED', {
                    defaultValue: 'Notification settings changed. Reload before saving.'
                })
            })
        return this.form(app)
    }
}
