import { BadRequestException, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import {
    NotificationChannelRegistry,
    type NotificationChannelContext,
    type NotificationInboundEvidence
} from '@xpert-ai/plugin-sdk'
import {
    ExternalIdentityBinding,
    IntegrationService,
    ResolveExecutionIdentityCommand,
    runWithExecutionIdentity
} from '@xpert-ai/server-core'
import { getConfig } from '@xpert-ai/server-config'
import type { NotificationChannelForm, NotificationChannelSettings, PrivateDecisionReply } from '@xpert-ai/contracts'
import { digest, type Recipient } from '../notification-delivery.utils'
import { t } from 'i18next'

@Injectable()
export class NotificationChannels {
    constructor(
        private readonly db: DataSource,
        private readonly integrations: IntegrationService,
        private readonly registry: NotificationChannelRegistry,
        private readonly commands: CommandBus
    ) {}

    async asRecipient<T>(scope: Recipient, work: () => Promise<T>): Promise<T> {
        const identity = await this.commands.execute(new ResolveExecutionIdentityCommand({ ...scope, kind: 'user' }))
        return runWithExecutionIdentity(identity, work)
    }
    private context(scope: Recipient): NotificationChannelContext {
        return {
            recipient: Object.freeze({ ...scope }),
            integrations: async (provider) =>
                (await this.integrations.availableForUsage({ provider, usage: 'invoke' })).map(({ id, name }) => ({
                    id,
                    name
                })),
            integration: async (id, provider) => {
                const value = await this.integrations.readForUsage(id, 'invoke', scope)
                return value?.provider === provider ? value : null
            },
            identity: async (provider) => {
                const binding = await this.db.getRepository(ExternalIdentityBinding).findOneBy({
                    tenantId: scope.tenantId,
                    userId: scope.userId,
                    provider
                })
                return binding
                    ? {
                          id: binding.id,
                          subjectId: binding.subjectId,
                          updatedAt: binding.updatedAt,
                          profile: binding.profile
                      }
                    : null
            }
        }
    }
    async forms(scope: Recipient, declared?: string[]): Promise<NotificationChannelForm[]> {
        const keys = declared ?? this.registry.listRegistrations(scope.organizationId).map((r) => r.type)
        return Promise.all(
            keys.map(async (channel) => {
                const provider = this.registry.findByName(channel, scope.organizationId)
                const missing: NotificationChannelForm = {
                    channel,
                    label: provider?.label ?? { en_US: channel, zh_Hans: channel },
                    configVersion: provider?.configVersion ?? 1,
                    available: false,
                    defaults: {},
                    fields: []
                }
                if (!provider) return missing
                try {
                    return { ...missing, ...(await provider.form(this.context(scope))) }
                } catch {
                    return missing
                }
            })
        )
    }
    async normalize(
        scope: Recipient,
        channel: string,
        settings: NotificationChannelSettings
    ): Promise<NotificationChannelSettings> {
        const provider = this.registry.findByName(channel, scope.organizationId)
        if (!provider) throw this.invalid()
        try {
            const config = await provider.normalize(this.context(scope), settings.config, settings.configVersion)
            return { enabled: settings.enabled, configVersion: provider.configVersion, config }
        } catch {
            throw this.invalid()
        }
    }
    invalid() {
        return new BadRequestException({
            code: 'NOTIFICATION_CHANNEL_CONFIGURATION_INVALID',
            message: t('server-ai:Error.NOTIFICATION_CHANNEL_CONFIGURATION_INVALID')
        })
    }
    async resolve(scope: Recipient, channel: string, settings: NotificationChannelSettings) {
        if (!settings.enabled) return null
        const provider = this.registry.findByName(channel, scope.organizationId)
        if (!provider) return null
        const config = await provider.normalize(this.context(scope), settings.config, settings.configVersion)
        const target = await provider.resolve(this.context(scope), config)
        if (!target) return null
        const source = this.registry.getSource(provider)
        // Replacing a channel with a different plugin cannot redirect a queued delivery or approve its old card.
        return {
            ...target,
            fingerprint: digest([
                source.kind,
                source.scopeKey,
                source.kind === 'plugin' ? source.pluginName : channel,
                target.fingerprint
            ])
        }
    }
    inbound(
        scope: Recipient | { organizationId: string },
        evidence: NotificationInboundEvidence,
        reply: PrivateDecisionReply
    ) {
        return (
            this.registry
                .listRegistrations(scope.organizationId)
                .find(
                    ({ strategy, source }) =>
                        source.kind === 'plugin' &&
                        source.pluginName === evidence.plugin &&
                        strategy.acceptsInbound?.(evidence, reply)
                )?.type ?? null
        )
    }
    link(notificationId: string) {
        const url = new URL('/chat', getConfig().clientBaseUrl)
        url.searchParams.set('notification', notificationId)
        return url.toString()
    }
}
