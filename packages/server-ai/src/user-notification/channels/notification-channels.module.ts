import { SmtpNotificationChannel } from './smtp-notification.channel'
import { DiscoveryModule } from '@nestjs/core'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { IntegrationModule } from '@xpert-ai/server-core'
import { NotificationChannelRegistry } from '@xpert-ai/plugin-sdk'
import { NotificationChannels } from './notification-channels.service'

@Module({
    imports: [CqrsModule, DiscoveryModule, IntegrationModule],
    providers: [NotificationChannelRegistry, NotificationChannels, SmtpNotificationChannel],
    exports: [NotificationChannels]
})
export class NotificationChannelsModule {}
