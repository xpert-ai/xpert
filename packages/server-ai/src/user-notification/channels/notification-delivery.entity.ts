// One durable attempt per action, recipient and channel. Transport receipts never settle the action.
import { Column, Entity, Index } from 'typeorm'
import type { HumanDecision, NotificationChannel, NotificationDeliveryState } from '@xpert-ai/contracts'
import { NotificationTenantEntity } from '../notification-tenant.entity'

@Entity('action_notification_delivery')
@Index(['notificationId', 'channel'], { unique: true })
export class ActionNotificationDelivery extends NotificationTenantEntity {
    @Column({ type: 'uuid' }) notificationId: string
    @Column({ type: 'uuid' }) organizationId: string
    @Column({ type: 'uuid' }) userId: string
    @Column({ type: 'uuid' }) installationId: string
    @Column({ type: 'varchar' }) channel: NotificationChannel
    @Column({ type: 'int' }) settingsRevision: number
    @Column({ type: 'varchar' }) state: NotificationDeliveryState
    @Column({ type: 'uuid', nullable: true }) attemptId: string | null
    @Column({ type: 'timestamptz', nullable: true }) attemptedAt: Date | null
    @Column({ type: 'varchar', nullable: true }) targetDigest: string | null
    @Column({ type: 'uuid', nullable: true }) integrationId: string | null
    @Column({ type: 'varchar', nullable: true }) providerMessageId: string | null
    @Column({ type: 'varchar', nullable: true }) chatDigest: string | null
    @Column({ type: 'varchar', nullable: true }) decisionVersion: string | null
    @Column({ type: 'jsonb', nullable: true }) decision: HumanDecision | null
    @Column({ type: 'varchar', nullable: true }) reason: string | null
}
