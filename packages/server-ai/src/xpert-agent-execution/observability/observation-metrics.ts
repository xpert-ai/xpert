import type {
    ExecutionObservationRecord,
    ExecutionObservationSegment,
    ExecutionObservationSummary
} from '@xpert-ai/contracts'
import { emptyObservationDisplayCounts } from '@xpert-ai/contracts'

export type ObservationFact = Pick<
    ExecutionObservationRecord,
    | 'id'
    | 'assistantId'
    | 'conversationId'
    | 'status'
    | 'createdAt'
    | 'completedAt'
    | 'elapsedTimeMs'
    | 'activity'
    | 'assessment'
>

export function observationDisplayCounts(records: ObservationFact[]) {
    const counts = emptyObservationDisplayCounts()
    for (const record of records) counts[record.assessment.state]++
    return counts
}

/** Lifecycle envelopes are not active-resource intervals: interruptions/resumes have no complete historical ledger. */
export function observationInterval(record: ObservationFact, from: number, to: number, asOf: number) {
    const start = Date.parse(record.createdAt)
    const assessment = record.assessment
    const end = assessment.endAt ? Date.parse(assessment.endAt) : null
    if (end === null || end < start || start >= to || start > asOf || end < from || (end === from && start < from))
        return null
    return { start: Math.max(start, from), end: Math.min(end, to, asOf) }
}

/** Unknown endpoints contribute only their creation point, never an invented open interval. */
export function observationMatchesWindow(record: ObservationFact, from: number, to: number, asOf: number) {
    if (record.assessment.endAt) return observationInterval(record, from, to, asOf) !== null
    const start = Date.parse(record.createdAt)
    return start >= from && start < to && start <= asOf
}

export function observationOverlap(
    records: ObservationFact[],
    from: number,
    to: number,
    asOf: number
): ExecutionObservationSegment[] {
    const changes = new Map<number, ReturnType<typeof emptyObservationDisplayCounts>>()
    for (const record of records) {
        const interval = observationInterval(record, from, to, asOf)
        if (!interval || interval.end <= interval.start) continue
        const state = record.assessment.state
        for (const [time, delta] of [
            [interval.start, 1],
            [interval.end, -1]
        ]) {
            const change = changes.get(time) ?? emptyObservationDisplayCounts()
            change[state] += delta
            changes.set(time, change)
        }
    }
    const times = [...changes.keys()].sort((a, b) => a - b)
    const segments: ExecutionObservationSegment[] = []
    const counts = emptyObservationDisplayCounts()
    for (let index = 0; index < times.length - 1; index++) {
        const change = changes.get(times[index])!
        for (const state of Object.keys(counts) as Array<keyof typeof counts>) counts[state] += change[state]
        const count = Object.values(counts).reduce((total, value) => total + value, 0)
        if (count <= 0) continue
        const start = new Date(times[index]).toISOString(),
            end = new Date(times[index + 1]).toISOString()
        const previous = segments.at(-1)
        if (
            previous?.count === count &&
            previous.end === start &&
            JSON.stringify(previous.displayStatuses) === JSON.stringify(counts)
        )
            previous.end = end
        else segments.push({ start, end, count, displayStatuses: { ...counts } })
    }
    return segments
}

export function emptyObservationUsage(): ExecutionObservationSummary['usage'] {
    return {
        records: 0,
        totalTokens: null,
        unpricedRecords: 0,
        currencies: [],
        basis: 'direct_execution_ledger',
        coveredExecutions: 0
    }
}

export function summarizeObservations(
    records: ObservationFact[],
    from: number,
    to: number,
    asOf: number,
    observedAt: string
): ExecutionObservationSummary {
    const statuses: ExecutionObservationSummary['statuses'] = {
        running: 0,
        success: 0,
        error: 0,
        pending: 0,
        timeout: 0,
        interrupted: 0,
        unknown: 0
    }
    const durations: number[] = []
    let knownIntervals = 0,
        unknownEnds = 0
    for (const record of records) {
        statuses[record.status]++
        if (observationInterval(record, from, to, asOf)) knownIntervals++
        if (!record.assessment.endAt) unknownEnds++
        if (
            ['success', 'error', 'timeout'].includes(record.status) &&
            record.elapsedTimeMs !== null &&
            record.elapsedTimeMs >= 0
        )
            durations.push(record.elapsedTimeMs)
    }
    durations.sort((a, b) => a - b)
    const quantile = (ratio: number) =>
        durations.length ? durations[Math.max(0, Math.ceil(durations.length * ratio) - 1)] : null
    const overlap = observationOverlap(records, from, to, asOf)
    const finished = statuses.success + statuses.error + statuses.timeout
    return {
        total: records.length,
        assistants: new Set(records.map((r) => r.assistantId)).size,
        conversations: new Set(records.map((r) => r.conversationId).filter(Boolean)).size,
        statuses,
        displayStatuses: observationDisplayCounts(records),
        successRate: finished ? statuses.success / finished : null,
        p50ElapsedMs: quantile(0.5),
        p95ElapsedMs: quantile(0.95),
        durationSamples: durations.length,
        peakOverlap: overlap.reduce((peak, segment) => Math.max(peak, segment.count), 0),
        overlap,
        knownIntervals,
        unknownEnds,
        timingBasis: 'record_lifecycle',
        phaseCoverage: 'unavailable',
        observedAt,
        asOf: new Date(asOf).toISOString(),
        usage: emptyObservationUsage()
    }
}
