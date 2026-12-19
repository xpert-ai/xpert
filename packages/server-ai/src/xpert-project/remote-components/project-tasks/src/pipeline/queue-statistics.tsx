import type { PipelineQueueStatistics } from '@xpert-ai/contracts'
import { ListOrdered } from '@/icons/hugeicons'
import { type Copy, fmt, ratio } from './cycle-metrics'
import { queueComposition, waitDuration } from './wait-metrics'
import { WaitBars, WaitCard, WaitNote } from './wait-ui'

export function PipelineQueueMetrics({ data, locale, t }: { data?: PipelineQueueStatistics } & Copy) {
    if (!data) return null
    const copy = { t, locale }
    const { total, bySource, coverage } = data
    const parts = queueComposition(total)
    const { dispatchWait: timing } = total
    const number = new Intl.NumberFormat(locale)
    return (
        <WaitCard
            icon={<ListOrdered />}
            title={t.queueStatistics}
            scope={t.queueStatisticsScope + ' ' + t.queueUndated + ' ' + number.format(coverage.missingCreatedAt)}
            help={fmt(t.waitScope, { title: t.queueStatistics })}
            pending={total.queued}
            pendingLabel={t.queuePending}
            footer={
                <>
                    {bySource.map(({ source, metrics }) => (
                        <span key={source}>
                            {source === 'managed_operation' ? t.queueManaged : t.queueProvider}{' '}
                            <strong className="ml-1 font-medium text-foreground">{number.format(metrics.total)}</strong>
                        </span>
                    ))}
                    {coverage.missingCreatedAt > 0 && (
                        <WaitNote warning>
                            {t.queueUndated} {number.format(coverage.missingCreatedAt)}
                        </WaitNote>
                    )}
                    <span className="sm:ml-auto">
                        {t.queueOldest}{' '}
                        <strong className="ml-1 font-medium">{waitDuration(total.pendingWait.oldestMs, copy)}</strong>
                    </span>
                </>
            }
        >
            <div className="flex min-w-0 flex-wrap items-center gap-5 compact:gap-4">
                {parts ? (
                    <div className="relative size-28 shrink-0 compact:size-24">
                        <svg
                            viewBox="0 0 108 108"
                            className="size-full -rotate-90 fill-none stroke-current"
                            strokeWidth="10"
                            aria-hidden
                        >
                            <circle cx="54" cy="54" r="48" className="text-muted-foreground/25" />
                            <circle
                                cx="54"
                                cy="54"
                                r="48"
                                pathLength="100"
                                strokeDasharray={parts.dispatched * 100 + ' 100'}
                                className="text-primary"
                            />
                            <circle
                                cx="54"
                                cy="54"
                                r="48"
                                pathLength="100"
                                strokeDasharray={parts.queued * 100 + ' 100'}
                                strokeDashoffset={-parts.dispatched * 100}
                                className="text-warning"
                            />
                        </svg>
                        <div className="absolute inset-0 flex flex-col items-center justify-center">
                            <strong className="text-lg font-semibold tracking-tight text-primary compact:text-base">
                                {ratio(parts.dispatched, copy)}
                            </strong>
                            <span className="text-xs text-muted-foreground">{t.queueShare}</span>
                        </div>
                    </div>
                ) : (
                    <span className="text-xs text-muted-foreground">
                        {total.total ? t.unavailableMetric : t.queueEmpty}
                    </span>
                )}
                <dl className="min-w-36 flex-1 space-y-2 text-xs">
                    {[
                        { label: t.queueRecorded, count: total.total, mark: '' },
                        { label: t.queueDispatched, count: total.dispatched, mark: 'bg-primary' },
                        ...(total.queued ? [{ label: t.queuePending, count: total.queued, mark: 'bg-warning' }] : []),
                        { label: t.queueUnavailable, count: total.unavailable, mark: 'bg-muted-foreground/25' }
                    ].map(({ label, count, mark }) => (
                        <div key={label} className="flex items-center justify-between gap-2">
                            <dt
                                className={
                                    'inline-flex items-center gap-2 ' + (mark ? 'text-muted-foreground' : 'font-medium')
                                }
                            >
                                {mark && <span className={'size-2 shrink-0 rounded-sm ' + mark} aria-hidden />}
                                {label}
                            </dt>
                            <dd className="text-sm font-semibold">{number.format(count)}</dd>
                        </div>
                    ))}
                </dl>
            </div>
            <WaitBars
                copy={copy}
                series={[
                    { label: t.queueMedian, ms: timing.medianMs },
                    { label: t.queueMean, ms: timing.meanMs },
                    { label: t.queueP95, ms: timing.p95Ms }
                ]}
            />
        </WaitCard>
    )
}
