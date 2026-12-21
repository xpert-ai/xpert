import type { PipelineHumanWaitStatistics, PipelineQueueStatistics } from '@xpert-ai/contracts'
import { elapsed, type Copy } from './cycle-metrics'

export function waitDuration(ms: number | null, copy: Copy) {
    if (ms == null || ms < 0 || !Number.isFinite(ms)) return copy.t.unavailableMetric
    if (ms > 0 && ms < 100) {
        return new Intl.NumberFormat(copy.locale, {
            style: 'unit',
            unit: 'millisecond',
            maximumFractionDigits: 1
        }).format(ms)
    }
    if (ms < 3600000) return elapsed(ms, copy)
    return new Intl.NumberFormat(copy.locale, { style: 'unit', unit: 'hour', maximumFractionDigits: 1 }).format(
        ms / 3600000
    )
}

export function queueComposition({ total, dispatched, queued, unavailable }: PipelineQueueStatistics['total']) {
    if (!total || dispatched + queued + unavailable !== total) return null
    return { dispatched: dispatched / total, queued: queued / total }
}

export function humanWaitSummary(data: PipelineHumanWaitStatistics) {
    const { observedNodeMs: total, observedUnionMs: unique, coverage } = data
    const incomplete = !!(
        data.censored ||
        coverage.missingEvents ||
        coverage.invalidEvents ||
        coverage.currentUntrackedNodes
    )
    const observed = coverage.observedWindowMs > 0 && total != null && unique != null && unique <= total
    const overlap = observed ? total - unique : null
    return {
        incomplete,
        observed,
        overlap,
        empty: observed && !incomplete && data.intervals === 0 && !data.ongoing && total === 0
    }
}
