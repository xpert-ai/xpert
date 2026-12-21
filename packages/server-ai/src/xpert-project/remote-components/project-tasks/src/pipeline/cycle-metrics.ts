import type { Attempt } from '../model'
import type { PipelineGraph, readPipelineAnalytics } from './bridge'
import { pipelineExecutions } from './executions'
import type { PipelineTexts } from './i18n'

export type Dashboard = Awaited<ReturnType<typeof readPipelineAnalytics>>
export type Cycle = Dashboard['dashboard']['cycles'][number]
export type Copy = { t: PipelineTexts; locale: string }
export function fmt(template: string, values: Record<string, string | number>) {
    return template.replace(/\{(\w+)\}/g, (key, name: string) => String(values[name] ?? key))
}
export function seconds(ms: number | null | undefined, { t, locale }: Copy) {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return t.unavailableMetric
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(ms / 1000) + t.unitSecond
}
export function elapsed(ms: number | null | undefined, copy: Copy, rounded = false) {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return copy.t.unavailableMetric
    const ticks = rounded ? Math.round(ms / 1000) * 10 : Math.round(ms / 100)
    const minutes = Math.floor(ticks / 600)
    return (minutes ? minutes + copy.t.unitMinute : '') + seconds((ticks % 600) * 100, copy)
}
export function ratio(n: number | null, copy: Copy) {
    return n == null
        ? copy.t.unavailableMetric
        : new Intl.NumberFormat(copy.locale, { style: 'percent', maximumFractionDigits: 1 }).format(n)
}
export function stamp(at: string | null | undefined, locale: string, day = false) {
    if (!at || !Number.isFinite(Date.parse(at))) return '—'
    return new Intl.DateTimeFormat(locale, {
        ...(day ? { month: '2-digit', day: '2-digit' } : {}),
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    }).format(new Date(at))
}
export function interval(from?: string | null, to?: string | null) {
    if (!from || !to) return null
    const start = Date.parse(from),
        end = Date.parse(to)
    return Number.isFinite(start) && Number.isFinite(end) && end >= start ? { start, end, ms: end - start } : null
}
export function totalTime(clock: PipelineGraph['clock'], now: number) {
    if (!clock) return null
    return interval(clock.startedAt, clock.endedAt ?? new Date(now).toISOString())
}
export function attemptState(a: Attempt) {
    switch (a.invocationStatus ?? a.runtimeStatus ?? a.status) {
        case 'success':
        case 'succeeded':
            return 'succeeded'
        case 'error':
        case 'failed':
        case 'timeout':
            return 'failed'
        case 'pending':
        case 'queued':
            return 'queued'
        case 'interrupted':
        case 'waiting':
            return 'waiting'
        case 'running':
            return 'running'
        case 'cancelled':
            return 'cancelled'
        default:
            return 'unknown'
    }
}
export function directTime(a: Attempt) {
    return ['succeeded', 'failed', 'cancelled'].includes(attemptState(a))
        ? interval(a.runtimeStartedAt, a.runtimeCompletedAt)
        : null
}
export function taskSpan(attempts: Attempt[]) {
    const times = attempts.map((a) => interval(a.startedAt, a.completedAt))
    if (!times.length || times.some((t) => !t)) return null
    const start = Math.min(...times.map((time) => time!.start)),
        end = Math.max(...times.map((time) => time!.end))
    return { start, end, ms: end - start }
}
export function stageData(graph: PipelineGraph) {
    const business = graph.nodes.filter(
        ({ projection: p }) =>
            ['work', 'external_wait', 'human_gate'].includes(p.kind) &&
            p.state.applicability === 'selected' &&
            (graph.historical || p.state.freshness === 'current')
    )
    const attempts = pipelineExecutions(graph, business).sort(
        (a, b) => (Date.parse(a.startedAt ?? '') || 0) - (Date.parse(b.startedAt ?? '') || 0)
    )
    const stages = [...graph.definition.stages]
        .sort((a, b) => a.order - b.order)
        .flatMap((stage) => {
            const nodes = business.filter((n) => n.projection.stageKey === stage.key)
            if (!nodes.length) return []
            const ids = new Set(nodes.flatMap((n) => n.executionIds ?? []))
            const rows = attempts.filter((a) => ids.has(a.id))
            const span = taskSpan(rows)
            const [a, b] = rows
            const gap =
                rows.length === 2 &&
                a.taskId === b.taskId &&
                a.pipelineAttemptKind === 'initial' &&
                attemptState(a) === 'failed' &&
                b.pipelineAttemptKind === 'technical_retry' &&
                attemptState(b) === 'succeeded'
                    ? interval(a.completedAt, b.startedAt)
                    : null
            return [{ ...stage, rows, span, gap }]
        })
    return { attempts, stages }
}
export function cycleMetrics(cycles: Cycle[]) {
    const completed = cycles.filter((c) => c.state === 'completed')
    const timed = completed
        .flatMap((c) => {
            const time = interval(c.clock?.startedAt, c.clock?.endedAt)
            return time ? [{ ...c, ...time }] : []
        })
        .sort((a, b) => b.end - a.end)
    const durations = timed.map((r) => r.ms).sort((a, b) => a - b)
    const counts = completed.flatMap((c) => (c.rounds && c.rounds >= 1 ? [c.rounds] : []))
    return {
        completed: completed.length,
        timed,
        maximum: durations.at(-1) ?? 0,
        mean: timed.length ? durations.reduce((s, n) => s + n, 0) / timed.length : null,
        p95: durations[Math.ceil(durations.length * 0.95) - 1] ?? null,
        first: counts.length ? counts.filter((n) => n === 1).length / counts.length : null,
        reworked: counts.filter((n) => n > 1).length,
        reworkMean: counts.length ? counts.reduce((s, n) => s + n - 1, 0) / counts.length : null
    }
}
