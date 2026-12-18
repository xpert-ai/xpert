import { createHash } from 'node:crypto'
import type {
    ResourceCardActionRequest,
    ResourceCardActionResult,
    ResourceCardActionOutcome
} from '@xpert-ai/contracts'

export function digest(...values: unknown[]): string {
    const json = JSON.stringify(values, (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
            : value
    )
    return createHash('sha256').update(json).digest('hex')
}

export function result(
    request: ResourceCardActionRequest,
    outcome: ResourceCardActionOutcome
): ResourceCardActionResult {
    return {
        protocolVersion: 1,
        actionId: request.actionId,
        outcome,
        messageKey: 'resourceCard.actions.' + outcome,
        retryable: false,
        idempotencyKey: request.idempotencyKey
    }
}
