// Keep the persisted key stable. Only a process session and its exact claim can authorize a producer.
import z from 'zod'

export const RUN_OWNER_KEY = 'chatkitRunLease'
const ownerSchema = z
    .object({
        version: z.literal(2),
        ownerId: z.string().uuid(),
        executionId: z.string().min(1),
        claimId: z.string().uuid()
    })
    .strict()
/** Durable binding of a process session (ownerId) to one execution segment (claimId) on a Thread. */
export type ThreadRunOwner = z.infer<typeof ownerSchema>

/** Call invalidRunBinding when the caller must distinguish a malformed claim from an unbound Thread. */
export function readRunOwner(metadata?: Record<string, unknown>): ThreadRunOwner | null {
    const value = ownerSchema.safeParse(metadata?.[RUN_OWNER_KEY])
    return value.success ? value.data : null
}

export function hasRunBinding(metadata?: Record<string, unknown>): boolean {
    return !!metadata && Object.prototype.hasOwnProperty.call(metadata, RUN_OWNER_KEY)
}

export function invalidRunBinding(metadata?: Record<string, unknown>): boolean {
    return hasRunBinding(metadata) && !readRunOwner(metadata)
}

/** An execution may resume on the same process, so matching its ID alone would admit stale callbacks. */
export function sameOwner(left: ThreadRunOwner, right?: ThreadRunOwner | null) {
    return left.ownerId === right?.ownerId && left.executionId === right.executionId && left.claimId === right.claimId
}

export function clearRunOwner(thread: { metadata?: Record<string, unknown> }) {
    const { [RUN_OWNER_KEY]: _owner, ...metadata } = thread.metadata ?? {}
    thread.metadata = metadata
}

/**
 * Only consider a durably requested stop for the current execution.
 * `recover` follows confirmed process loss. `force` handles an overdue stop even on a live process.
 * An undefined result leaves settlement to the current producer or a later scan.
 */
export function stopRecoveryAction(
    thread: {
        runControl?: { state: string; executionId: string } | null
        metadata?: Record<string, unknown>
        runtimeContinuationBlockedAt?: Date | null
    },
    revoked = false
): 'recover' | 'force' | undefined {
    if (thread.runControl?.state !== 'terminating') return
    const owner = readRunOwner(thread.metadata)
    if (invalidRunBinding(thread.metadata) || (owner && owner.executionId !== thread.runControl.executionId)) return
    if (owner && revoked) return 'recover'
    if (thread.runtimeContinuationBlockedAt && Date.now() - thread.runtimeContinuationBlockedAt.getTime() >= 10_000) {
        return 'force'
    }
}

/** Correlate a display snapshot with the exact producer segment. The execution ID is tracked separately. */
export function displayOwner(owner: ThreadRunOwner) {
    return 'v2.' + owner.ownerId + '.' + owner.claimId
}
