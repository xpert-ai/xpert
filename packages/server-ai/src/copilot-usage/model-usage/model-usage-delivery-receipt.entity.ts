import type { CopilotModelUsageRecordingScope } from '../copilot-usage.types'
import { TenantBaseEntity } from '@xpert-ai/server-core'
import { Column, Entity, Index } from 'typeorm'

export type ModelUsageDeliveryStatus = 'pending' | 'completed' | 'review'

export type ModelUsageReview = {
    metricKey: string
    reason: 'unpriced' | 'missing_exchange_rate' | 'missing_entitlement'
}

export type ModelUsageBillingSnapshot = CopilotModelUsageRecordingScope & {
    metricKeys: string[]
    review?: ModelUsageReview[]
}

@Entity('model_usage_delivery_receipt')
@Index('UQ_model_usage_delivery_receipt_request', ['tenantId', 'providerScopeId', 'requestId'], { unique: true })
@Index('IDX_model_usage_receipt_retry', ['retryAt'], { where: `"status" = 'pending' AND "retryAt" IS NOT NULL` })
export class ModelUsageDeliveryReceipt extends TenantBaseEntity {
    @Column({ type: 'varchar', length: 191 })
    providerScopeId: string

    @Column({ type: 'varchar', length: 191 })
    requestId: string

    @Column({ type: 'varchar', length: 64 })
    payloadFingerprint: string

    @Column({ type: 'varchar', length: 20, default: 'pending' })
    status: ModelUsageDeliveryStatus

    @Column({ type: 'timestamptz', nullable: true })
    userRollupDeliveredAt?: Date | null

    @Column({ type: 'timestamptz', nullable: true })
    organizationRollupDeliveredAt?: Date | null

    @Column({ type: 'boolean', default: false })
    userTokenLimitExceeded: boolean

    @Column({ type: 'boolean', default: false })
    organizationTokenLimitExceeded: boolean

    @Column({ type: 'timestamptz', nullable: true })
    completedAt?: Date | null

    // Legacy token receipts have no billing snapshot or retry date. Never infer a payer for them.
    @Column({ type: 'jsonb', nullable: true })
    billing?: ModelUsageBillingSnapshot | null

    @Column({ type: 'timestamptz', nullable: true })
    retryAt?: Date | null

    @Column({ type: 'int', default: 0 })
    attempts: number

    @Column({ type: 'boolean', default: false })
    membershipLimitExceeded: boolean
}
