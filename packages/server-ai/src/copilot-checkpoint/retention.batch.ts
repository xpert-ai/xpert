import { QueryFailedError } from 'typeorm'
import { t } from 'i18next'

// Row limits alone allow a batch to contain gigabytes of TOAST data.
export const CHECKPOINT_RETENTION_BATCH_BYTES = 64 * 1024 * 1024

export interface CheckpointRetentionPayloadSize {
    id: string
    payloadBytes: string
}

export function selectRetentionBatch(ids: string[], sizes: CheckpointRetentionPayloadSize[]): string[] {
    const bytesById = new Map(sizes.map((row) => [row.id, Number(row.payloadBytes)]))
    const selected: string[] = []
    let bytes = 0
    for (const id of ids) {
        const size = bytesById.get(id)
        // A concurrently removed checkpoint is no longer a deletion candidate.
        if (size === undefined) continue
        if (!Number.isSafeInteger(size) || size < 0) {
            throw new RangeError(
                t('server-ai:Error.InvalidCheckpointRetentionPayloadSize', {
                    defaultValue: 'Invalid checkpoint retention payload size'
                })
            )
        }
        if (selected.length && bytes + size > CHECKPOINT_RETENTION_BATCH_BYTES) break
        selected.push(id)
        bytes += size
        // Attempt a single oversized checkpoint rather than starving every later row.
        if (bytes >= CHECKPOINT_RETENTION_BATCH_BYTES) break
    }
    return selected
}

export function isRetentionStatementTimeout(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) return false
    const cause: unknown = error.driverError
    return (
        typeof cause === 'object' &&
        cause !== null &&
        'code' in cause &&
        cause.code === '57014' &&
        'message' in cause &&
        cause.message === 'canceling statement due to statement timeout'
    )
}
