// A lease proves process ownership, not checkpoint or message durability.
// Expiry ends an unfinalized run; it must never manufacture a resumable pause.
import z from 'zod'

export const RUN_LEASE_KEY = 'chatkitRunLease'
export const RUN_LEASE_MS = 90_000
const leaseSchema = z.object({ owner: z.string(), executionId: z.string(), expiresAt: z.string().datetime() })
export type ThreadRunLease = z.infer<typeof leaseSchema>

export function readRunLease(metadata?: Record<string, unknown>): ThreadRunLease | null {
    const result = leaseSchema.safeParse(metadata?.[RUN_LEASE_KEY])
    return result.success ? result.data : null
}

export function clearRunLease(thread: { metadata?: Record<string, unknown> }) {
    const { [RUN_LEASE_KEY]: _lease, ...metadata } = thread.metadata ?? {}
    thread.metadata = metadata
}

/** Only after durable cancellation, and never across a replacement execution. */
export function stopRecoveryAction(thread: {
    runControl?: { state: string; executionId: string } | null
    metadata?: Record<string, unknown>
    runtimeContinuationBlockedAt?: Date | null
}): 'recover' | 'force' | undefined {
    if (thread.runControl?.state !== 'terminating') return
    const lease = readRunLease(thread.metadata)
    if (lease && lease.executionId !== thread.runControl.executionId) return
    if (lease && Date.parse(lease.expiresAt) <= Date.now()) return 'recover'
    if (thread.runtimeContinuationBlockedAt && Date.now() - thread.runtimeContinuationBlockedAt.getTime() >= 10_000) {
        return 'force'
    }
}
