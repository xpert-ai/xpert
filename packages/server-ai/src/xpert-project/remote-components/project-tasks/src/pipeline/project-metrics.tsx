import { Badge, Button, Card, CardContent, Progress } from '@xpert-ai/shadcn-ui'
import { CircleHelp } from '@/icons/hugeicons'
import { type Copy, type Dashboard, cycleMetrics, elapsed, fmt, ratio } from './cycle-metrics'
import { LinkButton } from './metrics-ui'

export function ProjectMetrics({
    result,
    copy,
    inspect
}: {
    result: Dashboard
    copy: Copy
    inspect: (id?: string) => void
}) {
    const { t, locale } = copy
    const {
            data,
            dashboard: { cycles }
        } = result,
        metrics = cycleMetrics(cycles)
    const { business, needsYou } = data.current
    const names = new Map(data.byInstance.map((row) => [row.id, row.title]))
    const total = data.coverage.instances
    const open = cycles.filter((row) => ['pending', 'active', 'waiting', 'cancelling'].includes(row.state)).length
    const cancelled = cycles.filter((row) => row.state === 'cancelled').length
    const other = total - metrics.completed - open - cancelled
    const parts: [string, number, string][] = [
        [t.completed, metrics.completed, 'text-success'],
        [t.unfinished, open, 'text-primary/65'],
        [t.cancelled, cancelled, 'text-muted-foreground/40']
    ]
    if (other > 0) parts.push([t.otherStatus, other, 'text-warning'])
    return (
        <div className="grid gap-3 md:grid-cols-[minmax(17rem,0.85fr)_1.45fr]">
            <Card className="min-w-0 compact:[--card-spacing:--spacing(3)]">
                <CardContent className="flex flex-1 flex-col">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-semibold">
                            {t.portfolioState} · {total}
                        </h3>
                        <Badge variant="secondary">{t.snapshotNow}</Badge>
                    </div>
                    <div className="flex flex-1 flex-wrap items-center justify-evenly gap-4 py-4">
                        <div className="relative size-32">
                            <svg
                                aria-hidden="true"
                                viewBox="0 0 120 120"
                                className="size-full -rotate-90 fill-none stroke-current"
                                strokeWidth="11"
                            >
                                <circle className="text-muted" cx="60" cy="60" r="53" />
                                {parts.map(([label, n, color], i) => {
                                    const start = parts.slice(0, i).reduce((a, b) => a + b[1], 0)
                                    const size = (100 * n) / total,
                                        gap = n === total ? 0 : Math.min(1, size / 4)
                                    return n > 0 ? (
                                        <circle
                                            key={label}
                                            className={color}
                                            cx="60"
                                            cy="60"
                                            r="53"
                                            pathLength="100"
                                            strokeDasharray={[size - gap, 100 - size + gap].join(' ')}
                                            strokeDashoffset={(-start * 100) / total - gap / 2}
                                        />
                                    ) : null
                                })}
                            </svg>
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
                                <strong className="text-2xl font-semibold">
                                    {ratio(total ? metrics.completed / total : null, copy)}
                                </strong>
                                <span className="text-center text-xs text-muted-foreground">{t.finishRate}</span>
                            </div>
                        </div>
                        <div className="flex-1 space-y-4">
                            {parts.map(([label, value, color]) => (
                                <div key={label} className="flex items-center gap-2 text-xs">
                                    <i className={'size-2 shrink-0 rounded-full bg-current ' + color} />
                                    <span className="text-muted-foreground">{label}</span>
                                    <b className="ml-auto text-sm tabular-nums">{value}</b>
                                </div>
                            ))}
                        </div>
                    </div>
                    <div className="border-t pt-4 text-xs">
                        <div className="flex justify-between">
                            <span>{t.nodeDone}</span>
                            <strong>
                                {business.completed} / {business.total}
                            </strong>
                        </div>
                        <Progress
                            value={(100 * business.completed) / (business.total || 1)}
                            aria-valuenow={(100 * business.completed) / (business.total || 1)}
                            aria-label={t.nodeRate}
                            className="my-3 h-1.5 rounded-sm [&_[data-slot=progress-indicator]]:bg-success"
                        />
                        <div className="flex flex-wrap justify-between gap-1 text-muted-foreground">
                            <span>
                                {t.needsYou} {needsYou}
                            </span>
                            <span>
                                {t.nodeRate} {ratio(business.total ? business.completed / business.total : null, copy)}
                            </span>
                        </div>
                    </div>
                </CardContent>
            </Card>
            <Card className="min-w-0 compact:[--card-spacing:--spacing(3)]">
                <CardContent className="flex flex-1 flex-col">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                        <h3 className="font-semibold">{t.compareTitle}</h3>
                        <span className="text-xs text-muted-foreground">
                            {fmt(t.cycleSamples, { n: metrics.completed, m: metrics.timed.length })}
                        </span>
                    </div>
                    <div className="my-5 grid grid-cols-3 divide-x text-xs text-muted-foreground [&_strong]:mt-1.5 [&_strong]:block [&_strong]:text-base sm:[&_strong]:text-lg [&_strong]:font-semibold [&_strong]:text-foreground">
                        <div className="pr-1">
                            {t.meanCycle}
                            <strong>{elapsed(metrics.mean, copy, true)}</strong>
                        </div>
                        <div className="px-2 sm:px-3">
                            {t.p95Cycle}
                            <strong>{elapsed(metrics.p95, copy, true)}</strong>
                        </div>
                        <div className="pl-2 sm:pl-3" title={t.firstExplain}>
                            {t.firstRound} <CircleHelp className="inline size-3.5" />
                            <strong>{ratio(metrics.first, copy)}</strong>
                        </div>
                    </div>
                    <div className="max-h-44 flex-1 space-y-2 overflow-auto">
                        {metrics.timed.slice(0, 6).map((row, i) => (
                            <Button
                                variant="ghost"
                                size="sm"
                                type="button"
                                key={row.id}
                                title={names.get(row.id)}
                                onClick={() => inspect(row.id)}
                                className={
                                    'grid px-0 min-h-6 w-full cursor-pointer grid-cols-[minmax(4rem,32%)_1fr_minmax(5rem,auto)] items-center gap-2 rounded-md text-left text-xs hover:bg-muted focus-visible:outline-offset-[-2px] ' +
                                    (!i ? 'font-semibold text-primary' : '')
                                }
                            >
                                <span className="truncate">{names.get(row.id) ?? t.unavailableMetric}</span>
                                <Progress
                                    value={(100 * row.ms) / (metrics.maximum || 1)}
                                    aria-valuenow={(100 * row.ms) / (metrics.maximum || 1)}
                                    aria-label={names.get(row.id)}
                                    aria-valuetext={elapsed(row.ms, copy)}
                                    className={
                                        'h-3 rounded-sm ' +
                                        (i ? '[&_[data-slot=progress-indicator]]:bg-primary/45' : '')
                                    }
                                />
                                <span className="text-right font-medium tabular-nums">{elapsed(row.ms, copy)}</span>
                            </Button>
                        ))}
                        {!metrics.timed.length && (
                            <p className="py-5 text-center text-xs text-muted-foreground">{t.emptyCycle}</p>
                        )}
                    </div>
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                        <span>
                            {fmt(t.reworkHint, {
                                avg:
                                    metrics.reworkMean == null
                                        ? t.unavailableMetric
                                        : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
                                              metrics.reworkMean
                                          ),
                                num: metrics.reworked
                            })}
                        </span>
                        <LinkButton onClick={() => inspect()}>{t.instancesLink}</LinkButton>
                    </div>
                </CardContent>
            </Card>
        </div>
    )
}
