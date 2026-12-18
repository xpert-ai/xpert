import type { TrailGraph, TrailStatus, TrailStep } from '@xpert-ai/contracts'
import type { TracePage, TraceEvent } from '../../../../../xpert-agent-execution/trace/trace.schema'
export type { TracePage, TraceEvent }
export type Span = {
    id: string
    parent?: string
    lane: string
    name: string
    kind: TraceEvent['kind'] | 'agent' | 'answer'
    start?: number
    end?: number
    duration?: number
    first?: number
    status: TrailStatus
    step?: TrailStep
    events: { index: number; event: TraceEvent }[]
    uncertain?: boolean
    outcome?: string
}
export const seconds = (ms: number) => (ms > 0 && ms < 100 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' s')
function timestamp(value?: string) {
    if (value && Number.isFinite(Date.parse(value))) return Date.parse(value)
}
export const emptyTrace: TracePage = { access: false, armed: false, events: [], cursor: 0, gap: false, more: false }
export function appendPage(old: TracePage, page: TracePage): TracePage {
    return {
        ...page,
        gap: page.gap || (page.access && !page.reset && old.gap),
        timings: page.timings ?? old.timings,
        events: !page.access || page.reset ? page.events : old.events.concat(page.events)
    }
}
export function executionModel(graph: TrailGraph, page: TracePage, agentName: string, missing: string) {
    const timings = new Map(page.timings?.map((t) => [t.id, t]))
    const spans = new Map<string, Span>()
    const root = graph.lanes.find((l) => l.primary)?.id
    for (const lane of graph.lanes) {
        const time = timings.get(lane.id)
        spans.set(lane.id, {
            id: lane.id,
            name: lane.title || (lane.primary ? agentName : missing),
            lane: lane.id,
            parent: lane.parentId ?? undefined,
            status: lane.status,
            kind: 'agent',
            start: time?.start,
            end: time?.end,
            duration: lane.elapsedMs,
            events: [],
            uncertain: !!lane.parentId && !lane.spawnStepId,
            outcome: lane.outcome?.message ?? lane.outcome?.status
        })
    }
    for (const step of graph.steps) {
        if (!spans.has(step.laneId)) continue
        spans.set(step.id, {
            id: step.id,
            name: step.title || step.activity,
            lane: step.laneId,
            parent: step.laneId,
            status: step.status,
            kind: step.kind === 'message' ? 'answer' : 'tool',
            start: timestamp(step.startedAt),
            end: timestamp(step.endedAt),
            step,
            events: []
        })
    }
    const ids = new Map<string, string>()
    page.events.forEach((e, index) => {
        if (!e.executionId || !root) return
        const lane = spans.get(e.executionId)?.lane ?? root
        const id = e.kind === 'graph' && e.executionId === root ? root : 'run:' + e.id
        ids.set(e.id, id)
        const parent = e.parent ? ids.get(e.parent) : undefined
        const item: Span = spans.get(id) ?? {
            id,
            parent: parent && spans.get(parent)?.lane === lane ? parent : lane,
            lane,
            kind: e.kind,
            name: e.name,
            status: 'running',
            events: []
        }
        item.events.push({ event: e, index })
        item.start ??= e.at
        if (e.phase === 'first') item.first = e.at
        else if (e.phase !== 'start') {
            if (id !== root || timings.get(root)?.end === undefined) item.end = e.at
            if (id !== root) item.status = e.phase === 'cancelled' ? 'interrupted' : e.phase
        }
        spans.set(id, item)
    })
    // Lost owners cannot emit final trace events. Bound open spans by their interrupted lane only.
    if (!graph.live) {
        for (const span of spans.values()) {
            const lane = spans.get(span.lane)
            if (span.status === 'running' && lane?.status === 'interrupted') {
                span.status = 'interrupted'
                span.end ??= lane.end
            }
        }
    }
    // Only use a recorded delegation step. Never infer dependencies by agent name or timestamp.
    for (const lane of graph.lanes) {
        const step = lane.spawnStepId ? spans.get(lane.spawnStepId) : undefined
        const child = spans.get(lane.id)
        if (step?.step && child && step.lane === child.parent) child.parent = step.id
    }
    const rows = [...spans.values()]
    const marks = rows
        .flatMap((item) => [item.start, item.end, ...item.events.map((e) => e.event.at)])
        .filter((v): v is number => v != null)
    const times = [...new Set(marks)].sort((a, b) => a - b)
    const origin = times[0] ?? 0
    const last = times.at(-1) ?? origin
    const replayable =
        page.access &&
        page.events.some((event) => !!event.executionId) &&
        last > origin &&
        !graph.coverage.includes('historical')
    const byParent = new Map<string, Span[]>()
    for (const item of rows) {
        const parent = item.parent ?? ''
        const list = byParent.get(parent) ?? []
        list.push(item)
        byParent.set(parent, list)
    }
    for (const group of byParent.values()) group.sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity))
    const flat: { row: Span; depth: number }[] = []
    const visited = new Set<string>()
    const walk = (parent: string, depth: number) => {
        for (const row of byParent.get(parent) ?? []) {
            if (visited.has(row.id)) continue
            visited.add(row.id)
            flat.push({ row, depth })
            if (depth < 128) walk(row.id, depth + 1)
        }
    }
    walk('', 0)
    return { spans, flat, root, byParent, origin, last, times, replayable, live: graph.live, events: page.events }
}
export type TraceModel = ReturnType<typeof executionModel>
// An agent lane can have model/node events without its own graph span.
// Leave direct span indices untouched for the input/output and state APIs.
export function eventsAt(model: TraceModel, row: Span, time?: number) {
    if (row.kind !== 'agent') return row.events.filter(({ event }) => time == null || event.at <= time)
    return model.events.flatMap((event, index) =>
        event.executionId === row.id && (time == null || event.at <= time) ? [{ event, index }] : []
    )
}
export function phaseAt(row: Span, time?: number): TrailStatus {
    if (time === undefined) return row.status
    if (row.start === undefined) return 'unknown'
    if (time < row.start) return 'pending'
    if (row.end === undefined || time < row.end) return 'running'
    return row.status
}
export function durationAt(row: Span, time?: number) {
    if (time === undefined && row.duration != null) return row.duration
    if (row.start == null || (time != null && time < row.start)) return
    const end = time == null ? row.end : Math.min(time, row.end ?? time)
    if (end != null && end >= row.start) return end - row.start
}
export function diagnostics(model: TraceModel) {
    const items = model.flat.map(({ row }) => row).filter((row) => row.parent)
    const slowest = items
        .filter((i) => i.kind !== 'agent' && durationAt(i) != null)
        .sort((a, b) => durationAt(b)! - durationAt(a)!)[0]
    const latest = items.filter((i) => i.kind === 'agent' && i.end != null).sort((a, b) => b.end! - a.end!)[0]
    const models = items.filter((i) => i.kind === 'model')
    const usage = models.flatMap((i) => i.events.flatMap(({ event }) => event.tokens ?? []))
    return {
        slowest,
        latest,
        models: models.length,
        usage: usage.length,
        tokens: usage.reduce((a, b) => a + b, 0),
        errors: items.filter((i) => i.status === 'error')
    }
}
