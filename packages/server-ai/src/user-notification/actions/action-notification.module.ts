import { ActionDecisionService } from '../channels/action-decision.service'
import { NotificationChannelsModule } from '../channels/notification-channels.module'
import { ActionDeliveryService } from '../channels/action-delivery.service'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { ActionNotificationSources } from './action-notification.sources'
import { PublishActionNotificationHandler } from './commands/handlers/publish-action-notification.handler'
import { PendingActionNotificationsHandler } from './queries/pending-action-notifications.query'

@Module({
    imports: [CqrsModule, NotificationChannelsModule],
    providers: [
        ActionDecisionService,
        ActionDeliveryService,
        ActionNotificationSources,
        PublishActionNotificationHandler,
        PendingActionNotificationsHandler
    ],
    exports: [ActionDecisionService, ActionDeliveryService, ActionNotificationSources]
})
export class ActionNotificationModule {}
