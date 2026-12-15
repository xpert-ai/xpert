import { ExceedingLimitException } from '../../core/errors'
import type { ModelUsageDeliveryStatus } from './model-usage-delivery-receipt.entity'
import { mismatch } from './model-usage-settlement-input'

// A live caller must still stop at a quota limit. An outbox also needs the durable outcome of this report.
export class ModelUsageLimitException extends ExceedingLimitException {
    constructor(
        message: string,
        readonly settlementStatus: ModelUsageDeliveryStatus | 'ignored'
    ) {
        super(message)
    }
}

export async function usageAcknowledgement(delivery: Promise<unknown>): Promise<'completed' | 'review'> {
    const status = await delivery.catch((error: unknown) => {
        if (error instanceof ModelUsageLimitException) return error.settlementStatus
        throw error
    })
    if (status !== 'completed' && status !== 'review') throw mismatch()
    return status
}
