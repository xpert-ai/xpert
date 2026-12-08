import type { ProjectPipelineCompletionReceipt, ProjectPipelineOperationReceipt } from '@xpert-ai/contracts'
import { pipelineDigest } from '../persistence/pipeline-identity'

type Observation = {
    receipt: ProjectPipelineOperationReceipt | null
    completion: ProjectPipelineCompletionReceipt | null
}

/** Persisted progress, rather than lease generations, controls polling across workers and restarts. */
export function pipelineObservationSchedule(
    previous: Observation & { unchangedObservations: number },
    next: Observation,
    now: Date,
    random = Math.random
) {
    const unchanged =
        pipelineDigest({ receipt: previous.receipt, completion: previous.completion }) === pipelineDigest(next)
    const unchangedObservations = unchanged ? Math.min(previous.unchangedObservations + 1, 16) : 0
    const cap = next.receipt?.status === 'unknown' || next.completion?.status === 'pending' ? 300_000 : 60_000
    const delay = Math.min(cap, 5_000 * 2 ** unchangedObservations)
    // Bound jitter below the cap and keep the first observation responsive.
    const jittered = unchangedObservations ? Math.round(delay * (0.8 + random() * 0.2)) : delay
    return { unchangedObservations, nextCheckAt: new Date(now.getTime() + jittered) }
}
