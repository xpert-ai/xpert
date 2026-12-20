import type { Graph } from '../bridge'
import { attemptTimes, type Attempt } from '../model'
import { executionProviderLabel } from '../execution-provider'
import type { TimelineLabels } from './agent-time-i18n'
import { attemptState } from './cycle-metrics'

const minute = 60000
export const pageSize = 12
export type Interval = { start: number; end: number }
export type Grouping = 'byActor' | 'byPipeline' | 'byTask'
export const periods = ['recent', 'hour', 'day', 'week', 'all'] as const
export type Period = (typeof periods)[number]
export type Status = ReturnType<typeof attemptState> | 'cancelling'
export type Row = {
    attempt: Attempt
    actorKey: string
    actor: string
    avatar?: Graph['tasks'][number]['assigneeAvatar']
    task: string
    parent?: string
    pipe?: string
    title: string
    kind: 'delegate' | 'service' | 'agent'
    status: Status
    retry: boolean
    delegatedSpan: boolean
    openEnded: boolean
    start: number | null
    end: number | null
    previous?: Row
    next?: Row
}
export function ms(value?: string | null) {
    const n = value ? Date.parse(value) : NaN
    return Number.isFinite(n) ? n : null
}
export function timed(r: Row): r is Row & Interval {
    return r.start !== null && r.end !== null && r.end >= r.start
}
export const chronological = (a: Row, b: Row) =>
    (a.start ?? Infinity) - (b.start ?? Infinity) ||
    a.attempt.attempt - b.attempt.attempt ||
    a.attempt.id.localeCompare(b.attempt.id)

type Delegation = NonNullable<Attempt['delegations']>[number]
// A child can occur both in a parent's delegation list and on its own task page.
// Use persisted identities, never task titles or similarities between timestamps.
export function projectExecutions(graph: Pick<Graph, 'tasks' | 'executions'>, labels: TimelineLabels, now: number) {
    const tasks = new Map(graph.tasks.map((t) => [t.id, t]))
    const avatars = new Map<string, Row['avatar']>()
    for (const task of graph.tasks) {
        if (task.assigneeXpertId && task.assigneeAvatar) avatars.set(task.assigneeXpertId, task.assigneeAvatar)
    }
    const children = new Map<string, { parent: Attempt; child: Delegation }>()
    const unique = new Map<string, Attempt>()
    const key = (a: Attempt) =>
        a.invocationId
            ? 'inv:' + a.invocationId
            : a.agentExecutionId
              ? 'native:' + a.agentExecutionId
              : 'attempt:' + a.id
    for (const a of graph.executions) {
        if (!unique.has(key(a))) unique.set(key(a), a)
        for (const child of a.delegations ?? [])
            children.set(child.invocationId, { parent: unique.get(key(a))!, child })
    }
    for (const { child } of children.values()) if (!unique.has(key(child))) unique.set(key(child), child)
    const byAttempt = new Map(graph.executions.map((a) => [a.id, unique.get(key(a))]))
    const byTask = new Map<string, Map<number, Row>>()
    const rows: Row[] = []
    for (const a of unique.values()) {
        const task = tasks.get(a.taskId)
        const link = a.invocationId ? children.get(a.invocationId) : undefined
        const parent = link?.parent ?? (a.timelineParent ? byAttempt.get(a.timelineParent.parentAttemptId) : undefined)
        const registered = link?.child.createdAt ?? (parent ? a.timelineParent?.registeredAt : undefined)
        const source = parent ? tasks.get(parent.taskId) : task
        const pipe = source?.pipelineInstanceId ?? undefined
        const clock = attemptTimes(a)
        // A terminal task outcome is authoritative even if its native runtime only
        // reported 'interrupted' or never returned an observation. Never promote
        // unsettled cancellation to a terminal state.
        const status: Status =
            a.invocationStatus === 'cancelling'
                ? 'cancelling'
                : a.status === 'cancelled' || a.status === 'failed'
                  ? a.status
                  : attemptState(a)
        const delegatedSpan = !!parent && ms(clock.start) === null && ms(registered) !== null
        const start = ms(clock.start) ?? ms(registered)
        // A reported finish wins even if the status projection is still catching up.
        const openEnded = status === 'running' && !clock.end && !link?.child.runtimeCompletedAt && !a.completedAt
        const end = ms(clock.end) ?? ms(link?.child.runtimeCompletedAt) ?? (openEnded ? now : null)
        const service = a.runtimeProvider === 'pipeline-service' || !!a.runtimeServiceRef
        const tool =
            !service && a.runtimeProvider !== 'xpert-task' && (a.invocationId || parent || a.runtimeToolId)
                ? executionProviderLabel(a)
                : undefined
        const assistant = !parent && !tool && !service ? a.xpertId : undefined
        const actor =
            tool ||
            a.executorName ||
            (assistant && assistant === task?.assigneeXpertId && task.assigneeName) ||
            (service ? labels.service : executionProviderLabel(a)) ||
            labels.agent
        const actorKey = assistant
            ? 'assistant:' + assistant
            : (service ? 'service:' : tool || parent ? 'tool:' : 'unknown:') + actor
        const row: Row = {
            attempt: a,
            actorKey,
            actor,
            avatar: assistant ? avatars.get(assistant) : undefined,
            task: task?.title || link?.child.taskTitle || labels.fallback,
            parent: parent?.id,
            pipe,
            title: pipe ? source?.pipelineInstanceTitle || labels.pipeline : labels.standalone,
            kind: parent ? 'delegate' : service ? 'service' : 'agent',
            status,
            retry: a.pipelineAttemptKind === 'technical_retry',
            delegatedSpan,
            openEnded,
            start,
            end
        }
        rows.push(row)
        const attempts = byTask.get(a.taskId) ?? new Map<number, Row>()
        attempts.set(a.attempt, row)
        byTask.set(a.taskId, attempts)
    }
    for (const row of rows) {
        const previous = byTask.get(row.attempt.taskId)?.get(row.attempt.attempt - 1)
        if (previous) {
            row.previous = previous
            previous.next = row
        }
    }
    distinguishActors(rows)
    return rows.sort(chronological)
}

// Use the same display label in the picker, chart and detail view. Never show raw IDs.
function distinguishActors(rows: Row[]) {
    const keysByName = new Map<string, Set<string>>()
    for (const { actor, actorKey } of rows) {
        const keys = keysByName.get(actor) ?? new Set<string>()
        keys.add(actorKey)
        keysByName.set(actor, keys)
    }
    const names = new Map<string, string>()
    for (const [name, keys] of keysByName) {
        if (keys.size < 2) continue
        let ordinal = 0
        for (const key of [...keys].sort()) {
            let label: string
            do {
                label = name + ' (' + ++ordinal + ')'
            } while (keysByName.has(label))
            names.set(key, label)
        }
    }
    for (const row of rows) row.actor = names.get(row.actorKey) ?? row.actor
}

export function retryGap(r: Row) {
    if (!r.next?.retry || r.status !== 'failed') return null
    const start = ms(r.attempt.completedAt),
        end = ms(r.next.attempt.startedAt)
    return start !== null && end !== null && end >= start ? { start, end } : null
}
// A technical retry is pending only when the host has recorded a queued successor.
export function pendingRetry(r: Row) {
    return (
        r.status === 'failed' &&
        !!r.next?.retry &&
        r.next.status === 'queued' &&
        !r.next.attempt.startedAt &&
        ms(r.attempt.completedAt) !== null
    )
}

export function hasLiveInterval(rows: Row[], w: Interval, now: number) {
    return (
        now >= w.start &&
        now <= w.end &&
        rows.some(
            (r) => (r.openEnded && timed(r) && r.end === now) || (pendingRetry(r) && ms(r.attempt.completedAt)! < now)
        )
    )
}

export function bounds(rows: Row[], recent = false, now?: number): Interval | null {
    // Include queued retry waits in the viewport, never in measured durations or concurrency.
    const intervals = rows
        .filter(timed)
        .map((r) => (now !== undefined && pendingRetry(r) && now > r.end ? { start: r.start, end: now } : r))
        .sort((a, b) => b.end - a.end)
    if (!intervals.length) return null
    let start = intervals[0].start
    const end = intervals[0].end
    for (const r of intervals) {
        if (recent && (r.end < start - 3 * minute || r.end <= end - 60 * minute)) break
        start = Math.min(start, r.start)
    }
    // Automatic ranges are half-open. Include a point at the final tick without changing its duration.
    const until = intervals.some((r) => r.start === end) ? end + 1 : end
    const hi = Math.ceil(until / minute) * minute
    const lo = Math.floor(start / minute) * minute
    return { start: recent ? Math.max(hi - 60 * minute, lo) : lo, end: Math.max(hi, lo + minute) }
}
export function periodWindow(period: Period, rows: Row[], now: number) {
    if (period === 'recent') return bounds(rows, true, now)
    if (period === 'all') return null
    return { start: now - { hour: 1, day: 24, week: 168 }[period] * 60 * minute, end: now }
}
export const overlaps = (r: Row, w: Interval) => timed(r) && r.start < w.end && (r.end > w.start || r.start === w.start)
export function concurrency(rows: Row[], w: Interval) {
    const changes = new Map<number, number>()
    for (const r of rows) {
        if (!timed(r)) continue
        const left = Math.max(w.start, r.start),
            right = Math.min(w.end, r.end)
        if (right <= left) continue
        changes.set(left, (changes.get(left) ?? 0) + 1)
        changes.set(right, (changes.get(right) ?? 0) - 1)
    }
    let at = 0,
        max = 0,
        n = 0
    const steps = [{ time: w.start, n }]
    // Simultaneous starts and finishes share one boundary, never a spurious peak.
    for (const [time, delta] of Array.from(changes).sort(([a], [b]) => a - b)) {
        n += delta
        if (n > max) {
            max = n
            at = time
        }
        steps.push({ time, n })
    }
    steps.push({ time: w.end, n: 0 })
    return { at, max, steps }
}
export function metrics(rows: Row[]) {
    const count = (state: Status) => rows.filter((r) => r.status === state).length
    const success = count('succeeded'),
        failed = count('failed'),
        cancelled = count('cancelled')
    const terminal = success + failed + cancelled
    const retries = rows.filter((r) => r.retry)
    const children = rows.filter((r) => r.parent)
    const actors = new Set(children.map((r) => r.actorKey))
    return {
        success,
        failed,
        cancelled,
        rate: terminal ? success / terminal : null,
        retries: retries.length,
        recovered: retries.filter((r) => r.status === 'succeeded').length,
        delegations: children.length,
        provider: actors.size === 1 ? children[0].actor : '',
        tasks: new Set(rows.map((r) => r.attempt.taskId)).size,
        unmeasured: rows.filter((r) => !timed(r)).length
    }
}
export function grouped(rows: Row[], group: Grouping) {
    const key = (row: Row) =>
        group === 'byActor' ? row.actorKey : group === 'byTask' ? row.attempt.taskId : (row.pipe ?? '')
    const groups = new Map<string, Row[]>()
    for (const row of rows) {
        const id = key(row)
        const list = groups.get(id) ?? []
        list.push(row)
        groups.set(id, list)
    }
    return [...groups.values()].flat()
}

// Use local day boundaries, including short and long days at DST transitions.
export function activityDays(rows: Row[]) {
    const days = new Map<string, Interval>()
    for (const r of rows) {
        if (!timed(r)) continue
        const from = new Date(r.start)
        const start = from.setHours(0, 0, 0, 0)
        const end = from.setDate(from.getDate() + 1)
        days.set('date:' + start, { start, end })
    }
    return new Map([...days].sort((a, b) => b[1].start - a[1].start))
}
