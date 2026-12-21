import {
    Activity,
    ChartNoAxesCombined,
    CheckCircle2,
    CircleAlert,
    CircleDashed,
    CirclePause,
    CircleX,
    Layers,
    RotateCw
} from '@/icons/hugeicons'
import { Card, CardContent, Tooltip, TooltipTrigger, TooltipContent, cn } from '@xpert-ai/shadcn-ui'
import { AssigneeAvatar } from '../assignee'
import { CodingToolIcon } from '../../../../../shared/coding-tools/coding-tool-icon'
import { codingToolBrand } from '../../../../../shared/coding-tools/branding'
import {
    timed,
    retryGap,
    pendingRetry,
    ms,
    metrics,
    type Row,
    type Interval,
    type Grouping,
    type concurrency
} from './agent-time'
import { elapsed, fmt, ratio, stamp, type Copy } from './cycle-metrics'
import type { TimelineLabels } from './agent-time-i18n'
import type { ReactNode } from 'react'

export type Display = Copy & { l: TimelineLabels }
type Peak = ReturnType<typeof concurrency>
export function duration(n: number, copy: Copy) {
    return n > 0 && n < 1000 ? n.toLocaleString(copy.locale) + ' ms' : elapsed(n, copy)
}
export function timeRange(w: Interval, locale: string, seconds = true) {
    const a = new Date(w.start),
        b = new Date(w.end)
    const format = (v: Date, day: boolean) =>
        new Intl.DateTimeFormat(locale, {
            ...(day ? { month: '2-digit', day: '2-digit' } : {}),
            hour: '2-digit',
            minute: '2-digit',
            ...(seconds ? { second: '2-digit' } : {}),
            hourCycle: 'h23'
        }).format(v)
    return format(a, true) + ' – ' + format(b, a.toDateString() !== b.toDateString())
}
export function Hint({ tip, children }: { tip: ReactNode; children: ReactNode }) {
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <span
                    tabIndex={0}
                    className="inline-flex min-w-0 items-center gap-1.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    {children}
                </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">{tip}</TooltipContent>
        </Tooltip>
    )
}
export function Summary({ rows, peak, copy }: { rows: Row[]; peak: Peak; copy: Display }) {
    const { l, locale } = copy
    const data = metrics(rows)
    const items = [
        {
            Icon: Activity,
            label: l.records,
            value: rows.length,
            tip: l.recordsTip,
            note: data.delegations
                ? fmt(l.includes, { n: data.delegations, type: data.provider ? data.provider + ' ' : '' })
                : fmt(l.tasks, { n: data.tasks })
        },
        {
            Icon: CheckCircle2,
            label: l.success,
            value: ratio(data.rate, copy),
            tip: l.successTip,
            note:
                fmt(l.counts, { n: data.success, m: data.failed }) +
                (data.cancelled ? fmt(l.cancelCount, { n: data.cancelled }) : '')
        },
        {
            Icon: RotateCw,
            label: l.retry,
            value: data.retries,
            tip: l.retryTip,
            note: fmt(l.retryCount, { n: data.recovered })
        },
        {
            Icon: Layers,
            label: l.peak,
            value: peak.max || '—',
            tip: l.peakTip,
            note: peak.max ? fmt(l.first, { at: stamp(new Date(peak.at).toISOString(), locale) }) : l.missing
        }
    ]
    return (
        <Card className="gap-0 bg-muted/55 py-2 shadow-none ring-0 compact:py-1.5" data-execution-summary="">
            <CardContent className="grid grid-cols-2 gap-y-1.5 px-0 @min-[40rem]:grid-cols-4 compact:gap-y-1">
                {items.map(({ Icon, label, value, note, tip }, i) => (
                    <div
                        key={label}
                        className={cn(
                            'flex min-w-0 items-center justify-center px-1.5 text-xs font-medium text-muted-foreground',
                            i % 2 === 1 ? 'border-l' : i > 0 ? '@min-[40rem]:border-l' : ''
                        )}
                    >
                        <Hint
                            tip={
                                <>
                                    <strong className="block font-semibold">{note}</strong>
                                    {tip}
                                </>
                            }
                        >
                            <Icon className="hidden size-3.5 shrink-0 text-primary @min-[24rem]:block" />
                            <span className="truncate">{label}</span>
                            <strong className="shrink-0 text-base font-semibold leading-5 text-foreground tabular-nums compact:text-sm">
                                {value}
                            </strong>
                        </Hint>
                    </div>
                ))}
            </CardContent>
        </Card>
    )
}
const grid =
    'grid grid-cols-[minmax(0,34%)_minmax(0,1fr)_5.25rem] @min-[36rem]:grid-cols-[minmax(0,30%)_minmax(0,1fr)_9rem] @min-[54rem]:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_10rem] @min-[76rem]:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_11rem]'
const right =
    'flex min-w-0 py-1 @min-[36rem]:py-0 flex-col items-end justify-center gap-x-2 px-2 text-xs @min-[36rem]:flex-row @min-[36rem]:items-center @min-[36rem]:justify-between @min-[36rem]:px-3'
const pattern =
    '[background-image:repeating-linear-gradient(120deg,transparent_0,transparent_4px,var(--background)_4px,var(--background)_5px)]'
export function Legend({ copy, hasRunning, hasRetry }: { copy: Display; hasRunning: boolean; hasRetry: boolean }) {
    const { l } = copy
    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5">
            {hasRunning && (
                <span>
                    <i className="relative inline-flex h-2 w-4 items-center justify-end overflow-hidden rounded-sm bg-primary pr-0.5">
                        <i className="execution-stripes absolute inset-0" />
                        <i className="relative size-1 rounded-sm bg-background" />
                    </i>
                    {l.running}
                </span>
            )}
            <span>
                <i className="h-2 w-4 rounded-sm bg-success" />
                {l.succeeded}
            </span>
            <span>
                <i className={cn('h-2 w-4 rounded-sm bg-destructive', pattern)} />
                {l.failed}
            </span>
            {hasRetry && (
                <span>
                    <i className="w-4 border-t-2 border-dashed border-warning" />
                    {l.gap}
                </span>
            )}
        </div>
    )
}
const pct = (t: number, w: Interval) => Math.min(100, Math.max(0, ((t - w.start) * 100) / (w.end - w.start)))
const scale = (v: Interval, w: Interval) => {
    const from = pct(v.start, w),
        to = pct(v.end, w)
    return { left: from + '%', width: to - from + '%' }
}
const ticks = Array.from({ length: 7 }, (_, i) => i)
const tickClass = (i: number) =>
    i === 0 || i === 6 ? '' : i === 3 ? 'hidden @min-[36rem]:block' : 'hidden @min-[54rem]:block'
const followTime = 'motion-safe:transition-[left] motion-safe:duration-1000 motion-safe:ease-linear'

function GridLines({ position }: { position?: number }) {
    return (
        <>
            {ticks.map((i) => (
                <i
                    key={i}
                    aria-hidden
                    className={cn('absolute inset-y-0 border-l border-border/60', tickClass(i))}
                    style={{ left: (i * 100) / 6 + '%' }}
                />
            ))}
            {position !== undefined && (
                <i
                    aria-hidden
                    data-execution-now=""
                    className={cn(
                        'pointer-events-none absolute inset-y-0 z-10 border-l border-dashed border-primary/65',
                        followTime
                    )}
                    style={{ left: position + '%' }}
                />
            )}
        </>
    )
}
export function Axis({
    w,
    peak,
    copy,
    group,
    marker
}: {
    marker?: number
    w: Interval
    peak: Peak
    copy: Display
    group: Grouping
}) {
    const { l, locale } = copy
    const position = marker === undefined ? undefined : pct(marker, w)
    const step = peak.steps
        .map((p) => 'H ' + pct(p.time, w) * 10 + ' V ' + (30 - (28 * p.n) / (peak.max || 1)))
        .join(' ')
    const format = new Intl.DateTimeFormat(
        locale,
        w.end - w.start > 86400000
            ? {
                  month: '2-digit',
                  day: '2-digit',
                  ...(w.end - w.start < 3 * 86400000 ? { hour: '2-digit', hourCycle: 'h23' } : {})
              }
            : {
                  hour: '2-digit',
                  minute: '2-digit',
                  ...(w.end - w.start < 360000 ? { second: '2-digit' } : {}),
                  hourCycle: 'h23'
              }
    )
    return (
        <>
            <div className={cn(grid, 'bg-muted/45 text-xs font-medium text-muted-foreground')}>
                <div className="flex items-center px-2 py-2.5 @min-[36rem]:px-3 compact:py-2">
                    {group === 'byTask' ? l.task : l.actor}
                    <span className="hidden whitespace-pre @min-[36rem]:inline">
                        {' / ' + (group === 'byTask' ? l.actor : l.task)}
                    </span>
                </div>
                <div className="relative tabular-nums">
                    {ticks.map((i) => (
                        <span
                            key={i}
                            className={cn(
                                'absolute top-1/2 -translate-y-1/2 whitespace-nowrap',
                                tickClass(i),
                                position !== undefined &&
                                    Math.abs((i * 100) / 6 - position) < (i === 0 || i === 6 ? 13 : 9) &&
                                    'invisible',
                                i === 6 ? '-translate-x-full' : i > 0 ? '-translate-x-1/2' : ''
                            )}
                            style={{ left: (i * 100) / 6 + '%' }}
                        >
                            {format.format(w.start + (i * (w.end - w.start)) / 6)}
                        </span>
                    ))}
                    {position !== undefined && (
                        <span
                            data-execution-now-label=""
                            className={cn(
                                'absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-sm bg-primary px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-primary-foreground compact:px-1 compact:py-0',
                                followTime
                            )}
                            style={{ left: 'clamp(1.25rem, ' + position + '%, calc(100% - 1.25rem))' }}
                        >
                            {l.now}
                        </span>
                    )}
                </div>
                <div className={right}>
                    <span className="hidden @min-[36rem]:inline">{l.status}</span>
                    {l.duration}
                </div>
            </div>
            <div className={cn(grid, 'border-t text-xs text-muted-foreground')}>
                <div className="flex items-center gap-2 px-2 @min-[36rem]:px-3">
                    <ChartNoAxesCombined className="hidden size-4 @min-[36rem]:block" />
                    {l.concurrency}
                </div>
                <div className="relative h-11 compact:h-9">
                    <GridLines position={position} />
                    <svg
                        viewBox="0 0 1000 32"
                        preserveAspectRatio="none"
                        aria-hidden
                        className="absolute inset-0 size-full text-primary"
                    >
                        <path
                            d={`M 0 30 ${step}`}
                            fill="currentColor"
                            fillOpacity=".12"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            vectorEffect="non-scaling-stroke"
                        />
                    </svg>
                </div>
                <div className={right}>
                    <span>{l.peak}</span>
                    <strong className="text-foreground">{peak.max || '—'}</strong>
                </div>
            </div>
        </>
    )
}
function ExecutorIcon({ row }: { row: Row }) {
    const { runtimeProvider: provider, runtimeToolId: toolId } = row.attempt
    const size =
        'flex size-5 shrink-0 items-center justify-center rounded-md @min-[32rem]:size-7 compact:@min-[32rem]:size-6'
    if (row.kind === 'service') {
        return (
            <span className={cn(size, 'bg-muted text-muted-foreground')} aria-hidden>
                <Layers className="size-4" />
            </span>
        )
    }
    if (row.kind === 'delegate' || toolId || codingToolBrand({ provider })) {
        return (
            <span className={cn(size, 'bg-muted text-foreground')} data-slot="coding-agent-icon">
                <CodingToolIcon provider={provider} toolId={toolId} className="size-5 @min-[32rem]:size-6" decorative />
            </span>
        )
    }
    return <AssigneeAvatar avatar={row.avatar} className={cn(size, 'text-base compact:text-sm')} />
}

export function ExecutionRow({
    r,
    w,
    marker,
    stale,
    copy,
    group,
    expanded,
    adjacent,
    parent,
    onClick
}: {
    r: Row
    w: Interval
    marker?: number
    stale: boolean
    copy: Display
    group: Grouping
    expanded: boolean
    adjacent: boolean
    parent?: Row
    onClick: () => void
}) {
    const { l, locale } = copy
    const { status, attempt } = r
    const failed = status === 'failed',
        success = status === 'succeeded',
        running = status === 'running'
    const waiting = status === 'waiting'
    const State = failed
        ? CircleAlert
        : success
          ? CheckCircle2
          : status === 'cancelled'
            ? CircleX
            : waiting
              ? CirclePause
              : CircleDashed
    const position = marker === undefined ? undefined : pct(marker, w)
    const live = r.openEnded && marker !== undefined && r.end === marker && timed(r)
    const waitingRetry = marker !== undefined && pendingRetry(r)
    const gap = waitingRetry ? { start: ms(attempt.completedAt)!, end: marker } : retryGap(r)
    const showGap = gap && gap.end > gap.start && gap.start < w.end && gap.end > w.start
    const name = group === 'byTask' ? r.task : r.actor
    const sub = group === 'byTask' ? r.actor : parent ? parent.actor + ' · ' + r.task : r.task
    const span = timed(r) ? duration(r.end - r.start, copy) : '—'
    return (
        <button
            type="button"
            data-agent-record=""
            aria-expanded={expanded}
            onClick={onClick}
            className={cn(
                grid,
                'group relative w-full cursor-pointer border-t text-left text-xs outline-none hover:bg-muted/45 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                expanded && 'bg-primary/5 ring-1 ring-inset ring-primary/30'
            )}
        >
            <span
                className={cn(
                    'flex min-w-0 items-center gap-1 px-1.5 py-2 @min-[32rem]:gap-2 @min-[36rem]:px-3 compact:py-1.5',
                    adjacent && '@min-[54rem]:pl-7'
                )}
            >
                <ExecutorIcon row={r} />
                <span className="block min-w-0">
                    <span className="flex flex-wrap items-center gap-x-1.5 font-medium">
                        <span className="truncate" title={name}>
                            {name}
                        </span>
                        {r.retry ? (
                            <span className="inline-flex items-center gap-0.5 text-warning">
                                <RotateCw className="size-3" />
                                {l.retryLabel} #{attempt.attempt}
                            </span>
                        ) : (
                            <span
                                className={cn(
                                    'font-normal text-muted-foreground',
                                    !r.parent && attempt.attempt === 1 && 'sr-only @min-[32rem]:not-sr-only'
                                )}
                            >
                                {r.parent ? l.delegate : r.kind === 'service' ? '' : '#' + attempt.attempt}
                            </span>
                        )}
                    </span>
                    <span className="hidden truncate text-xs text-muted-foreground @min-[36rem]:block" title={sub}>
                        {sub}
                    </span>
                </span>
            </span>
            <span className="relative min-w-0">
                <GridLines position={position} />
                {timed(r) ? (
                    <span
                        data-execution-bar={status}
                        data-execution-live={live || undefined}
                        title={
                            timeRange(r, locale) + ' · ' + (r.delegatedSpan ? l.delegatedSpan : l.runtime) + ' ' + span
                        }
                        className={cn(
                            'absolute top-1/2 z-10 h-3.5 min-w-1 -translate-y-1/2 overflow-hidden rounded-sm compact:h-3 motion-safe:transition-colors',
                            failed
                                ? cn('bg-destructive', pattern)
                                : success
                                  ? 'bg-success'
                                  : status === 'cancelled'
                                    ? 'bg-muted-foreground/55'
                                    : running
                                      ? 'bg-primary'
                                      : 'bg-warning',
                            live &&
                                'motion-safe:transition-[left,width,background-color] motion-safe:duration-1000 motion-safe:ease-linear',
                            stale && r.openEnded && 'opacity-60'
                        )}
                        style={scale(r, w)}
                    >
                        {live && <i aria-hidden className="execution-stripes absolute inset-y-0 right-0" />}
                    </span>
                ) : (
                    <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-muted-foreground">
                        {l.unmeasured}
                    </span>
                )}
                {live && (
                    <span
                        aria-hidden
                        data-execution-head=""
                        className={cn(
                            'pointer-events-none absolute top-1/2 z-20 size-3 -translate-x-1/2 -translate-y-1/2 rounded-sm bg-primary ring-2 ring-background compact:size-2.5',
                            followTime
                        )}
                        style={{ left: position + '%' }}
                    >
                        <i className="execution-pulse absolute inset-0 rounded-[inherit] bg-primary" />
                        <i className="absolute inset-1/4 rounded-[inherit] bg-background" />
                    </span>
                )}
                {showGap && (
                    <span
                        className={cn(
                            'absolute top-1/2 -translate-y-1/2 text-warning',
                            waitingRetry ? 'execution-retry h-0.5' : 'border-t-2 border-dashed'
                        )}
                        title={fmt(l.gapText, { time: duration(gap.end - gap.start, copy) })}
                        style={scale(gap, w)}
                    />
                )}
            </span>
            <span className={right}>
                <span
                    className={cn(
                        'inline-flex items-center gap-1 whitespace-nowrap',
                        failed
                            ? 'text-destructive'
                            : success
                              ? 'text-success'
                              : waiting
                                ? 'text-warning'
                                : running
                                  ? 'text-primary'
                                  : 'text-muted-foreground'
                    )}
                >
                    <State className="hidden size-3.5 @min-[36rem]:block" />
                    {stale && r.openEnded ? l.syncing : l[status]}
                </span>
                <span
                    className="whitespace-nowrap font-medium tabular-nums"
                    title={r.delegatedSpan ? l.delegateNote : undefined}
                >
                    {span}
                </span>
            </span>
        </button>
    )
}
