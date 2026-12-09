import { Injectable } from '@nestjs/common'
import { DataSource, IsNull } from 'typeorm'
import { NotificationChannel, type INotificationChannel, type NotificationChannelContext } from '@xpert-ai/plugin-sdk'
import { CustomSmtp, User } from '@xpert-ai/server-core'
import type { NotificationConfiguration } from '@xpert-ai/contracts'
import nodemailer from 'nodemailer'
import { notificationLabel } from '../../i18n/labels'
import { digest } from '../notification-delivery.utils'

@Injectable()
@NotificationChannel('email')
export class SmtpNotificationChannel implements INotificationChannel {
    readonly configVersion = 1
    get label() {
        return notificationLabel('Email')
    }
    constructor(private readonly db: DataSource) {}
    private services(context: NotificationChannelContext) {
        const { tenantId, organizationId } = context.recipient
        return this.db.getRepository(CustomSmtp).find({
            where: [
                { tenantId, organizationId },
                { tenantId, organizationId: IsNull() }
            ],
            select: ['id', 'host', 'fromAddress']
        })
    }
    async form(context: NotificationChannelContext) {
        const rows = await this.services(context)
        return {
            available: !!rows.length,
            defaults: { smtpId: '' },
            fields: [
                {
                    key: 'smtpId',
                    label: this.label,
                    options: [
                        { value: '', label: notificationLabel('OrganizationEmailService') },
                        ...rows.map((r) => ({
                            value: r.id,
                            label: { en_US: r.fromAddress || r.host, zh_Hans: r.fromAddress || r.host }
                        }))
                    ]
                }
            ]
        }
    }
    async normalize(context: NotificationChannelContext, config: NotificationConfiguration, version: number) {
        const form = await this.form(context)
        if (
            version !== 1 ||
            Object.keys(config).some((k) => k !== 'smtpId') ||
            !form.available ||
            !form.fields[0].options.some((o) => o.value === (config.smtpId ?? ''))
        )
            throw new Error('invalid_email_configuration')
        return { smtpId: config.smtpId ?? '' }
    }
    async resolve(context: NotificationChannelContext, config: NotificationConfiguration) {
        const { tenantId, organizationId, userId } = context.recipient
        const user = await this.db.getRepository(User).findOneBy({ id: userId, tenantId, isActive: true })
        if (!user?.emailVerified || !user.email) return null
        const smtp = await this.db.getRepository(CustomSmtp).findOne({
            where: [
                { tenantId, organizationId, ...(config.smtpId ? { id: config.smtpId } : {}) },
                { tenantId, organizationId: IsNull(), ...(config.smtpId ? { id: config.smtpId } : {}) }
            ],
            order: { organizationId: 'ASC', createdAt: 'DESC' }
        })
        if (!smtp?.getSmtpTransporter) return null
        const transportConfig = smtp.getSmtpTransporter()
        return {
            fingerprint: digest([user.id, user.email, smtp.id, smtp.updatedAt]),
            connectionId: smtp.id,
            send: async (message: { title: string; url?: string }, attemptId: string) => {
                const transport = nodemailer.createTransport({
                    ...transportConfig,
                    connectionTimeout: 10000,
                    greetingTimeout: 10000,
                    socketTimeout: 20000
                })
                try {
                    const receipt = await transport.sendMail({
                        from: transportConfig.fromAddress,
                        to: user.email,
                        subject: message.title.replace(/[\r\n]/g, ' '),
                        text: [message.title, message.url].filter(Boolean).join('\n\n'),
                        messageId: `<${attemptId}@xpert-notifications>`
                    })
                    return receipt.accepted?.length
                        ? { status: 'accepted' as const, messageId: String(receipt.messageId) }
                        : { status: 'failed' as const }
                } catch {
                    return { status: 'unknown' as const }
                } finally {
                    transport.close()
                }
            }
        }
    }
}
