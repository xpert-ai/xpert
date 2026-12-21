import { Progress } from '@xpert-ai/shadcn-ui'
import { Clock3, RotateCcw, Activity, CheckCircle2, Info } from '@/icons/hugeicons'
import type { PipelineGraph } from './bridge'
import { elapsed, fmt, ratio, seconds, stageData, type Copy } from './cycle-metrics'
import { ClockRange, LinkButton, Metric, useClock } from './metrics-ui'
import { Waterfall } from './stage-waterfall'
export function RunOverview({
    graph,
    copy,
    inspect,
    rows
}: {
    graph: PipelineGraph
    copy: Copy
    inspect: (stage?: string) => void
    rows: ReturnType<typeof stageData>
}) {
    const time = useClock(graph.clock),
        { t } = copy
    const stats = graph.statistics!
    const business = stats.business ?? stats.work
    const a = stats.attempts
    const retry = rows.attempts.find((at) => at.pipelineAttemptKind === 'technical_retry')
    const task = graph.tasks.tasks.find((task) => task.id === retry?.taskId)
    return (
        <>
            <div className="grid grid-cols-2 gap-y-5 tabular-nums sm:grid-cols-[1.4fr_1fr_1fr_1fr] sm:divide-x [&>div]:min-w-0 [&>div]:px-2 sm:[&>div]:px-5 sm:[&>div:first-child]:pl-0 [&_dt]:flex [&_dt]:items-center [&_dt]:gap-1.5 [&_dt]:text-xs [&_dt]:font-medium [&_dt]:text-muted-foreground [&_dd]:my-2 [&_dd]:text-xl sm:[&_dd]:text-3xl compact:sm:[&_dd]:text-2xl [&_dd]:font-semibold [&_svg]:size-4">
                <div className="text-xs">
                    <dt title={t.wholeRun}>
                        <Clock3 />
                        {t.elapsedTotal}
                        <Info />
                    </dt>
                    <dd className="text-primary">{elapsed(time?.ms, copy, !graph.clock?.endedAt)}</dd>
                    <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                        <ClockRange clock={graph.clock} copy={copy} />
                    </div>
                </div>
                <div>
                    <dt>
                        <CheckCircle2 />
                        {t.nodeDone}
                    </dt>
                    <dd>
                        {business.completed}
                        <span className="text-lg text-muted-foreground"> / {business.total}</span>
                    </dd>
                    {business.total > 0 && (
                        <div aria-hidden className="mt-3 flex max-w-40 gap-0.5">
                            {business.total < 25 ? (
                                Array.from({ length: business.total }, (_, i) => (
                                    <span
                                        key={i}
                                        className={
                                            'h-1.5 flex-1 rounded-sm ' +
                                            (i < business.completed ? 'bg-success' : 'bg-muted')
                                        }
                                    />
                                ))
                            ) : (
                                <Progress
                                    aria-label={t.nodeDone}
                                    value={(business.completed / business.total) * 100}
                                    aria-valuenow={(business.completed / business.total) * 100}
                                    className="h-1.5 rounded-sm [&_[data-slot=progress-indicator]]:bg-success"
                                />
                            )}
                        </div>
                    )}
                </div>
                <div>
                    <dt>
                        <Activity />
                        {t.runtimeSuccess}
                    </dt>
                    <dd>{ratio(a.successRate, copy)}</dd>
                    <div className="flex flex-wrap gap-2 text-xs">
                        <span className="text-success">{fmt(t.successCount, { count: a.succeeded })}</span>
                        <span className="text-destructive">{fmt(t.failCount, { count: a.failed })}</span>
                        {a.cancelled > 0 && (
                            <span>
                                {t.cancelled} {a.cancelled}
                            </span>
                        )}
                    </div>
                </div>
                <div>
                    <dt>
                        <RotateCcw />
                        {t.retryMetric}
                    </dt>
                    <dd>
                        {a.retries}
                        <small className="ml-1 text-sm">{t.unitTimes}</small>
                    </dd>
                    <div className="truncate text-xs text-muted-foreground">
                        {a.retries === 1 ? (task?.assigneeName ?? task?.title ?? t.retryExplain) : t.retryExplain}
                    </div>
                </div>
            </div>
            <Waterfall stages={rows.stages} scale={time} copy={copy} inspect={inspect} />
            <div className="mb-3 mt-5 flex items-center justify-between">
                <h3 className="font-semibold">{t.directTitle}</h3>
                <LinkButton onClick={() => inspect()}>{t.directLink}</LinkButton>
            </div>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <Metric label={t.attempts} value={a.total + t.unitTimes} />
                <Metric label={t.durationTotal} value={seconds(stats.timing?.totalMs, copy)} />
                <Metric label={t.avgTime} value={seconds(stats.timing?.meanMs, copy)} />
                <Metric label={t.durationP95} value={seconds(stats.timing?.p95Ms, copy)} />
            </div>
            <p className="mt-3 flex items-start gap-2 text-xs leading-5 text-muted-foreground">
                <Info className="mt-0.5 size-4 shrink-0" />
                {t.cycleDisclaimer} {t.durationNote}
            </p>
        </>
    )
}
