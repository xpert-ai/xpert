import { resolveI18nText } from '@xpert-ai/contracts'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Calendar, ChevronLeft, ChevronRight, RotateCw, X } from '@/icons/hugeicons'
import {
    Button,
    Badge,
    Select,
    SelectTrigger,
    SelectValue,
    SelectContent,
    SelectItem,
    ToggleGroup,
    ToggleGroupItem,
    cn
} from '@xpert-ai/shadcn-ui'
import { saveTaskViewState, type Graph } from '../bridge'
import { useExecutionHistory } from '../execution-data'
import { useViewVisible } from '../view-visibility'
import { readPipeline } from './bridge'
import { pipelineExecutions } from './executions'
import { pipelineTexts } from './i18n'
import { fmt } from './cycle-metrics'
import { timelineTexts } from './agent-time-i18n'
import {
    concurrency,
    hasLiveInterval,
    pendingRetry,
    activityDays,
    grouped,
    metrics,
    overlaps,
    pageSize,
    periods,
    periodWindow,
    projectExecutions,
    retryGap,
    bounds,
    type Row,
    type Grouping,
    type Period
} from './agent-time'
import { Summary, Axis, Legend, ExecutionRow, duration, timeRange } from './agent-time-chart'
import { useTimelineClock } from './agent-time-clock'
import { ExecutionDetail } from './agent-time-detail'

export type TimelineFocus = { instanceId: string; roundId?: string; lane?: string }
type Round = Awaited<ReturnType<typeof readPipeline>>
type Filters = { date?: string; period: Period; pipe: string; actor: string; state: string }
const defaults: Filters = { period: 'recent', pipe: '*', actor: '*', state: '*' }
const groupOptions = ['byActor', 'byPipeline', 'byTask'] as const
function Picker({
    value,
    options,
    label,
    hint,
    change,
    calendar = false
}: {
    value: string
    options: Map<string, string>
    label: string
    hint?: string
    change: (v: string) => void
    calendar?: boolean
}) {
    return (
        <Select value={value} onValueChange={change}>
            <SelectTrigger
                aria-label={label}
                title={hint}
                className={cn(
                    'w-full min-w-0 text-xs @min-[55rem]:w-36 compact:h-7 [&_[data-slot=select-value]]:truncate',
                    calendar && 'col-span-2 @min-[36rem]:col-span-1 @min-[55rem]:w-fit'
                )}
            >
                {calendar && <Calendar className="size-3.5 text-muted-foreground" />}
                <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-[min(24rem,70vh)] max-w-[min(26rem,90vw)]">
                {[...options].map(([k, name]) => (
                    <SelectItem key={k} value={k}>
                        {name}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}
export function ExecutionTimeline({
    graph,
    focus,
    locale,
    updatedAt,
    syncFailed,
    onTask,
    onError
}: {
    graph: Graph
    focus?: TimelineFocus
    locale: string
    updatedAt: string | null
    syncFailed: boolean
    onTask: (id: string) => void
    onError: (err: string) => void
}) {
    const visible = useViewVisible()
    const l = timelineTexts(locale),
        t = pipelineTexts(locale),
        copy = { locale, l, t }
    const [scope, setScope] = useState(focus)
    const [round, setRound] = useState<Round>()
    const [failure, setFailure] = useState<string>()
    const [refresh, setRefresh] = useState(0)
    const [filters, setFilters] = useState<Filters>(
        focus ? { ...defaults, period: 'all', pipe: focus.instanceId } : defaults
    )
    const [group, setGroup] = useState<Grouping>('byActor')
    const [page, setPage] = useState(0)
    const [selected, setSelected] = useState<string>()
    const list = useRef<HTMLDivElement>(null)
    const region = useRef<HTMLDivElement>(null)
    const ids = useMemo(() => graph.tasks.filter((task) => task.executionCount !== 0).map((t) => t.id), [graph.tasks])
    const history = useExecutionHistory(graph, ids, setFailure, refresh)
    const records = history.graph.executions
    const observed = useMemo(
        () => projectExecutions({ tasks: graph.tasks, executions: records }, l, Date.now()),
        [graph.tasks, records, l]
    )
    const active = observed.some((r) => r.openEnded || pendingRetry(r))
    const { now, fresh } = useTimelineClock(active, visible, updatedAt, syncFailed)
    const rows = useMemo(
        () => (active ? observed.map((r) => (r.openEnded ? { ...r, end: now } : r)) : observed),
        [active, observed, now]
    )
    useEffect(() => {
        if (!scope || !visible) return
        let active = true
        void readPipeline(scope.instanceId, scope.roundId)
            .then((data) => {
                if (!active) return
                if (
                    data.projectId !== graph.projectId ||
                    data.instance.id !== scope.instanceId ||
                    (scope.roundId && data.roundId !== scope.roundId)
                )
                    throw new Error(l.scopeError)
                setRound(data)
            })
            .catch(() => {
                if (active) setFailure(l.scopeError)
            })
        return () => {
            active = false
        }
    }, [scope, refresh, graph.projectId, graph.cursor, visible, l])
    const scoped = useMemo(() => {
        if (!scope) return rows
        if (!round) return []
        const attempts = pipelineExecutions(
            round,
            round.nodes.filter((n) => !scope.lane || n.projection.laneKey === scope.lane)
        )
        const direct = new Set(attempts.map((a) => a.id))
        return rows.filter((r) => direct.has(r.parent ?? r.attempt.id))
    }, [scope, round, rows])
    const { pipe, actor, state, period } = filters
    const pipelines = new Map([['*', l.pipelines]])
    const actors = new Map([['*', l.actors]])
    const states = new Map([
        ['*', l.states],
        ['retry', l.filterRetry]
    ])
    for (const row of rows) {
        pipelines.set(row.pipe ?? '-', row.title)
        actors.set(row.actorKey, row.actor)
        states.set(row.status, l[row.status])
    }
    if (scope && round) pipelines.set(scope.instanceId, round.instance.title)
    const base = scoped.filter((r) => pipe === '*' || (r.pipe ?? '-') === pipe)
    const recent = bounds(base, true, now)
    const times = new Map<string, string>(
        periods.map((p) => [p, p === 'recent' && recent ? timeRange(recent, locale, false) : l[p]])
    )
    const days = activityDays(rows)
    const dayFormat = new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' })
    for (const [key, day] of days) times.set(key, fmt(l.dayOf, { date: dayFormat.format(day.start) }))
    const activeDay = filters.date ? days.get(filters.date) : undefined
    const window = activeDay ?? (period === 'recent' ? recent : periodWindow(period, base, now))
    const filtered = base.filter(
        (r) =>
            (!window || overlaps(r, window)) &&
            (actor === '*' || r.actorKey === actor) &&
            (state === '*' || (state === 'retry' ? r.retry : state === r.status))
    )
    const domain = window ?? bounds(filtered, false, now) ?? { start: now - 60000, end: now }
    const peak = concurrency(filtered, domain)
    const marker = fresh && hasLiveInterval(filtered, domain, now) ? now : undefined
    const stale = !fresh && filtered.some((r) => r.openEnded || pendingRetry(r))
    const ordered = grouped(filtered, group)
    const current = Math.min(page, Math.max(0, Math.ceil(ordered.length / pageSize) - 1))
    const first = current * pageSize,
        items = ordered.slice(first, first + pageSize)
    const visibleIds = new Set(ordered.map((r) => r.attempt.id))
    const retry = items.find((r) => r.status === 'failed' && r.next?.retry && visibleIds.has(r.next.attempt.id))
    const gap = retry ? retryGap(retry) : null
    const missing = metrics(filtered).unmeasured
    const showAll = () => {
        setScope(undefined)
        setRound(undefined)
        saveTaskViewState({ pipelineMode: 'stage' })
    }
    function update(patch: Partial<Filters>) {
        if (patch.pipe !== undefined) showAll()
        setFilters((f) => ({ ...f, ...(patch.period ? { date: undefined } : {}), ...patch }))
        setSelected(undefined)
        setPage(0)
    }
    function jump(row: Row) {
        // Linked attempts retain the observed row while a live row advances.
        const matches = (candidate: Row) => candidate.attempt.id === row.attempt.id
        const i = ordered.findIndex(matches)
        if (i === -1) {
            update({ ...defaults, period: 'all' })
            setPage(Math.floor(grouped(rows, group).findIndex(matches) / pageSize))
        } else setPage(Math.floor(i / pageSize))
        setSelected(row.attempt.id)
    }
    useEffect(() => {
        if (selected) {
            const el = list.current?.querySelector<HTMLElement>('[data-agent-record][aria-expanded=true]')
            el?.focus({ preventScroll: true })
            el?.nextElementSibling?.scrollIntoView({ block: 'nearest' })
        }
    }, [selected, current])
    const close = () => {
        list.current
            ?.querySelector<HTMLElement>('[data-agent-record][aria-expanded=true]')
            ?.focus({ preventScroll: true })
        setSelected(undefined)
    }
    if (failure)
        return (
            <div role="alert" className="m-auto space-y-2 p-3 text-center text-sm">
                <p>{failure}</p>
                <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                        setFailure(undefined)
                        setRefresh((v) => v + 1)
                    }}
                >
                    {l.refresh}
                </Button>
                {scope && (
                    <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                            update(defaults)
                            setFailure(undefined)
                            setRefresh((v) => v + 1)
                        }}
                    >
                        {l.clear}
                    </Button>
                )}
            </div>
        )
    if (!history.ready || (scope && !round))
        return (
            <p role="status" className="m-auto text-sm text-muted-foreground">
                {t.loading}
            </p>
        )
    return (
        <div
            ref={region}
            role="region"
            aria-label={t.timeline}
            className="@container min-h-0 flex-1 overflow-auto overscroll-contain"
            onKeyDown={(e) => {
                if (e.key === 'Escape' && selected && !e.defaultPrevented) close()
            }}
        >
            <div className="space-y-3 p-3 @min-[54rem]:px-4 compact:space-y-2 compact:py-2">
                <div className="grid min-w-0 grid-cols-2 items-center gap-2 @min-[36rem]:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))] @min-[55rem]:flex @min-[55rem]:flex-wrap">
                    <Picker
                        label={l.period}
                        value={activeDay && filters.date ? filters.date : period}
                        hint={!activeDay && period === 'recent' ? l.recentTip : undefined}
                        options={times}
                        calendar
                        change={(p) => {
                            if (p === 'recent' || p === 'hour' || p === 'day' || p === 'week' || p === 'all')
                                update({ period: p })
                            else if (days.has(p)) update({ date: p })
                        }}
                    />
                    <Picker
                        label={l.pipelines}
                        hint={pipelines.get(pipe)}
                        value={pipe}
                        options={pipelines}
                        change={(pipe) => update({ pipe })}
                    />
                    <Picker label={l.actors} value={actor} options={actors} change={(actor) => update({ actor })} />
                    <Picker label={l.states} value={state} options={states} change={(state) => update({ state })} />
                    <Button
                        className="min-w-0 justify-self-end @min-[55rem]:ml-auto"
                        variant="outline"
                        size="sm"
                        onClick={() => update({ ...defaults, period: 'all' })}
                    >
                        {fmt(l.allRows, { n: rows.length })}
                        <ArrowUpRight />
                    </Button>
                </div>
                {scope && round && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="shrink-0">{l.scopeLabel}</span>
                        <span className="truncate">{round.instance.title}</span>
                        <Badge variant="secondary">{fmt(l.scope, { n: round.round.sequence })}</Badge>
                        {scope.lane && (
                            <span className="truncate">
                                {resolveI18nText(
                                    round.definition.lanes.find((lane) => lane.key === scope.lane)?.label,
                                    locale
                                ) ?? scope.lane}
                            </span>
                        )}
                        <Button variant="ghost" size="xs" onClick={() => update(defaults)}>
                            <X />
                            {l.clear}
                        </Button>
                    </div>
                )}
                {stale && (
                    <p role="status" className="text-xs text-muted-foreground">
                        {l.stale}
                    </p>
                )}
                <Summary rows={filtered} peak={peak} copy={copy} />
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <ToggleGroup
                        type="single"
                        value={group}
                        aria-label={l.group}
                        className="min-w-0 rounded-lg bg-muted p-1"
                        onValueChange={(v) => {
                            if (v === 'byActor' || v === 'byPipeline' || v === 'byTask') {
                                setGroup(v)
                                setPage(0)
                                setSelected(undefined)
                            }
                        }}
                    >
                        {groupOptions.map((g) => (
                            <ToggleGroupItem
                                key={g}
                                size="sm"
                                value={g}
                                className="h-7 rounded-md px-2 text-xs font-medium text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm compact:h-6"
                            >
                                {l[g]}
                            </ToggleGroupItem>
                        ))}
                    </ToggleGroup>
                    <Legend
                        copy={copy}
                        hasRunning={filtered.some((r) => r.status === 'running')}
                        hasRetry={filtered.some((r) => r.retry || pendingRetry(r))}
                    />
                </div>
                {items.length ? (
                    <div ref={list} className="overflow-clip rounded-lg border">
                        <Axis marker={marker} group={group} w={domain} peak={peak} copy={copy} />
                        {items.map((r, i) => {
                            const id = r.attempt.id,
                                previous = items[i - 1]
                            const expanded = selected === id
                            const parent = r.parent ? rows.find((p) => p.attempt.id === r.parent) : undefined
                            return (
                                <Fragment key={id}>
                                    {group === 'byPipeline' && (!previous || previous.pipe !== r.pipe) && (
                                        <div
                                            className="truncate border-t bg-muted/45 px-3 py-1.5 text-xs font-medium"
                                            title={r.title}
                                        >
                                            {r.title}
                                        </div>
                                    )}
                                    <ExecutionRow
                                        r={r}
                                        w={domain}
                                        marker={marker}
                                        stale={stale}
                                        copy={copy}
                                        expanded={expanded}
                                        adjacent={!!parent && parent === previous && group !== 'byTask'}
                                        parent={parent}
                                        group={group}
                                        onClick={() => (expanded ? close() : jump(r))}
                                    />
                                    {expanded && (
                                        <ExecutionDetail
                                            row={r}
                                            rows={rows}
                                            copy={copy}
                                            round={round}
                                            onError={onError}
                                            onClose={close}
                                            jump={jump}
                                            onFocus={
                                                r.pipe && pipe !== r.pipe
                                                    ? () => update({ ...defaults, pipe: r.pipe, period: 'all' })
                                                    : undefined
                                            }
                                            onTask={
                                                graph.tasks.some((task) => task.id === r.attempt.taskId)
                                                    ? () => onTask(r.attempt.taskId)
                                                    : undefined
                                            }
                                        />
                                    )}
                                </Fragment>
                            )
                        })}
                    </div>
                ) : (
                    <div className="grid min-h-44 place-content-center justify-items-center gap-3 rounded-lg border text-sm text-muted-foreground">
                        <p>{rows.length ? l.empty : l.noRecords}</p>
                        {!!rows.length && (
                            <Button size="sm" variant="outline" onClick={() => update(defaults)}>
                                {l.locate}
                            </Button>
                        )}
                    </div>
                )}
                {retry?.next && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs compact:py-1.5">
                        <RotateCw className="size-4 text-warning" />
                        <span>
                            {fmt(retry.attempt.attempt === 1 ? l.retryNote : l.failedAttempt, {
                                name: retry.actor,
                                n: retry.attempt.attempt
                            })}
                        </span>
                        {gap && <span>· {fmt(l.gapText, { time: duration(gap.end - gap.start, copy) })}</span>}
                        {retry.next.status === 'succeeded' && (
                            <span className="text-success">{fmt(l.recovered, { n: retry.next.attempt.attempt })}</span>
                        )}
                        <Button size="xs" variant="link" className="ml-auto" onClick={() => jump(retry)}>
                            {l.reason}
                            <ArrowUpRight />
                        </Button>
                    </div>
                )}
                {(missing > 0 || ordered.length > pageSize) && (
                    <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground">
                        {missing > 0 && <span className="mr-auto">{fmt(l.unknownTime, { n: missing })}</span>}
                        {ordered.length > pageSize && (
                            <>
                                <span>
                                    {fmt(l.pagination, {
                                        start: first + 1,
                                        end: first + items.length,
                                        n: ordered.length
                                    })}
                                </span>
                                <Button
                                    size="icon-sm"
                                    variant="outline"
                                    disabled={!current}
                                    aria-label={l.previous}
                                    onClick={() => {
                                        setSelected(undefined)
                                        setPage(current - 1)
                                        region.current?.scrollTo(0, 0)
                                    }}
                                >
                                    <ChevronLeft />
                                </Button>
                                <Button
                                    size="icon-sm"
                                    variant="outline"
                                    disabled={first + items.length >= ordered.length}
                                    aria-label={l.next}
                                    onClick={() => {
                                        setSelected(undefined)
                                        setPage(current + 1)
                                        region.current?.scrollTo(0, 0)
                                    }}
                                >
                                    <ChevronRight />
                                </Button>
                            </>
                        )}
                    </div>
                )}
            </div>
        </div>
    )
}
