import { useEffect, useState } from 'react'
import { ChartNoAxesCombined, RefreshCw, Info } from '@/icons/hugeicons'
import {
    Table,
    TableBody,
    TableHeader,
    TableHead,
    TableRow,
    TableCell,
    Button,
    Dialog,
    DialogTrigger,
    DialogContent,
    Select,
    SelectTrigger,
    SelectValue,
    SelectContent,
    SelectItem
} from '@xpert-ai/shadcn-ui'
import { dateTime } from '../i18n'
import { readPipelineAnalytics } from './bridge'
import { PipelineModelUsage, DeliveryUsage } from './model-usage'
import { PipelineQueueMetrics } from './queue-statistics'
import { PipelineHumanWaitMetrics } from './human-wait-statistics'
import { elapsed, fmt, interval, ratio, seconds, type Dashboard, type Copy } from './cycle-metrics'
import { MetricsTabs, Metric, LinkButton, dialogClass } from './metrics-ui'
import { ProjectMetrics } from './project-metrics'

export function PipelineAnalytics({ locale, t, projectTitle }: Copy & { projectTitle?: string }) {
    const [open, setOpen] = useState(false),
        [days, setDays] = useState('1'),
        [refresh, setRefresh] = useState(0),
        [tab, setTab] = useState(0),
        [focus, setFocus] = useState('')
    const [result, setResult] = useState<Dashboard | null>(null),
        [error, setError] = useState(false)
    useEffect(() => {
        if (!open) return
        let current = true
        const to = new Date(),
            from = new Date(to.getTime() - Number(days) * 86400_000)
        setResult(null)
        setError(false)
        void readPipelineAnalytics({ from: from.toISOString(), to: to.toISOString() })
            .then((r) => {
                if (current) setResult(r)
            })
            .catch(() => {
                if (current) setError(true)
            })
        return () => {
            current = false
        }
    }, [open, days, refresh])
    const inspect = (id = '') => {
        setFocus(id)
        setTab(3)
    }
    const data = result?.data,
        copy = { locale, t }
    return (
        <Dialog
            open={open}
            onOpenChange={(value) => {
                setOpen(value)
                if (!value) {
                    setTab(0)
                    setFocus('')
                    setResult(null)
                }
            }}
        >
            <DialogTrigger asChild>
                <Button variant="outline" size="sm">
                    <ChartNoAxesCombined />
                    {t.projectAnalytics}
                </Button>
            </DialogTrigger>
            <DialogContent className={dialogClass}>
                <MetricsTabs
                    title={t.projectAnalytics}
                    subtitle={[projectTitle, t.allPipelines].filter(Boolean).join('   /   ')}
                    icon={<ChartNoAxesCombined />}
                    tabs={[t.projectTab, t.queueTab, t.modelTab, t.instanceTab]}
                    tab={tab}
                    setTab={(n) => {
                        setFocus('')
                        setTab(n)
                    }}
                >
                    {result && tab === 0 && <ProjectMetrics result={result} copy={copy} inspect={inspect} />}

                    <div
                        className={
                            'mb-3 flex flex-wrap items-center justify-between gap-2 ' +
                            (tab === 0 ? 'mt-6 compact:mt-4' : '')
                        }
                    >
                        <h3 className="font-semibold">{t.execSection}</h3>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            {data && (
                                <span>
                                    {dateTime(data.window.from, locale)} → {dateTime(data.window.to, locale)}
                                </span>
                            )}
                            <Select value={days} onValueChange={setDays}>
                                <SelectTrigger
                                    className="w-fit min-w-28 text-foreground"
                                    aria-label={t.analyticsWindow}
                                >
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {[
                                        ['1', t.latestDay],
                                        ['7', t.latestWeek],
                                        ['30', t.latestMonth]
                                    ].map(([value, label]) => (
                                        <SelectItem key={value} value={value}>
                                            {label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={t.refresh}
                                onClick={() => setRefresh((r) => r + 1)}
                            >
                                <RefreshCw />
                            </Button>
                        </div>
                    </div>
                    {error ? (
                        <p role="alert" className="text-destructive">
                            {t.actionFailed}
                        </p>
                    ) : !data || !result ? (
                        <p className="py-12 text-center text-muted-foreground" role="status">
                            {t.loading}
                        </p>
                    ) : (
                        <>
                            {tab !== 0 && tab !== 2 && (
                                <p className="text-xs leading-5 text-muted-foreground">{t.projectAnalyticsScope}</p>
                            )}
                            {(tab === 0 || tab === 1) && <WindowMetrics copy={copy} result={result} />}
                            {tab === 0 && (
                                <div className="mt-4 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                                    <span className="flex items-start gap-1.5">
                                        <Info className="size-3.5 shrink-0" />
                                        {fmt(t.timeHint, { count: data.coverage.attemptsWithoutStartTime })}
                                    </span>
                                    <LinkButton onClick={() => setTab(1)}>{t.queueLink}</LinkButton>
                                </div>
                            )}
                            {(data.coverage.sharedAcrossInstances > 0 ||
                                data.coverage.instancesWithoutCurrentRound > 0) && (
                                <p className="mt-2 text-xs text-muted-foreground">
                                    {t.analyticsOverlap} {data.coverage.sharedAcrossInstances} · {t.analyticsIncomplete}{' '}
                                    {data.coverage.instancesWithoutCurrentRound}
                                </p>
                            )}
                            {tab === 1 && (
                                <>
                                    <PipelineQueueMetrics data={data.queue} locale={locale} t={t} />
                                    <PipelineHumanWaitMetrics data={data.humanWait} locale={locale} t={t} />
                                </>
                            )}
                            {tab === 2 && (
                                <>
                                    <PipelineModelUsage
                                        usage={data.modelUsage}
                                        locale={locale}
                                        t={t}
                                        scopeNote={t.analyticsUsageScope}
                                    />
                                    <DeliveryUsage result={result} copy={copy} />
                                </>
                            )}
                            {tab === 3 && <Instances result={result} copy={copy} focus={focus} />}
                        </>
                    )}
                </MetricsTabs>
            </DialogContent>
        </Dialog>
    )
}
function WindowMetrics({ result, copy }: { result: Dashboard; copy: Copy }) {
    const {
            data: {
                executions: { attempts: a, timing },
                modelUsage: u
            }
        } = result,
        { t, locale } = copy
    return (
        <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-5">
            <Metric
                label={t.runtimeSuccess}
                value={ratio(a.successRate, copy)}
                note={
                    <span className="flex flex-wrap gap-x-2">
                        <span className="text-success">{fmt(t.successCount, { count: a.succeeded })}</span>
                        <span className="text-destructive">{fmt(t.failCount, { count: a.failed })}</span>
                        {a.cancelled > 0 && (
                            <span>
                                {t.cancelled} {a.cancelled}
                            </span>
                        )}
                    </span>
                }
            />
            <Metric label={t.attempts} value={a.total + t.unitTimes} note={fmt(t.endedCount, { count: a.terminal })} />
            <Metric label={t.retryMetric} value={a.retries + t.unitTimes} note={t.retryExplain} />
            <Metric
                label={t.durationP95}
                value={seconds(timing.p95Ms, copy)}
                note={fmt(t.sampleCount, { count: timing.samples })}
            />
            <Metric
                label={t.tokensLabel}
                value={
                    u?.totalTokens == null
                        ? t.unavailableMetric
                        : new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 2 }).format(
                              u.totalTokens
                          )
                }
                note={u && fmt(t.callCount, { count: u.calls })}
            />
        </div>
    )
}
function Instances({ result, copy, focus }: { result: Dashboard; copy: Copy; focus: string }) {
    const { t } = copy
    const cycles = new Map(result.dashboard.cycles.map((c) => [c.id, c]))
    const rows = [...result.data.byInstance].sort((a, b) => Number(b.id === focus) - Number(a.id === focus))
    return (
        <div className="mt-4 overflow-x-auto">
            <Table className="w-full min-w-[40rem] text-left text-xs tabular-nums">
                <TableHeader className="bg-muted/60 text-muted-foreground">
                    <TableRow>
                        {[
                            t.title,
                            t.statusLabel,
                            t.elapsedTotal,
                            t.businessCompletion,
                            t.attempts,
                            t.runtimeSuccess
                        ].map((title) => (
                            <TableHead key={title} className="p-3 font-medium">
                                {title}
                            </TableHead>
                        ))}
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {rows.map((r) => {
                        const clock = cycles.get(r.id)?.clock
                        const status = (
                            [
                                'pending',
                                'active',
                                'waiting',
                                'cancelling',
                                'completed',
                                'failed',
                                'cancelled',
                                'superseded'
                            ] as const
                        ).find((key) => key === r.runState)
                        return (
                            <TableRow
                                key={r.id}
                                className={
                                    'border-b last:border-0 [&_td]:p-3 compact:[&_td]:p-2 ' +
                                    (focus === r.id ? 'bg-primary/10' : '')
                                }
                            >
                                <TableCell className="max-w-72 break-words font-medium">{r.title}</TableCell>
                                <TableCell>{status ? t[status] : t.unknown}</TableCell>
                                <TableCell>{elapsed(interval(clock?.startedAt, clock?.endedAt)?.ms, copy)}</TableCell>
                                <TableCell>
                                    {r.current.business.completed} / {r.current.business.total}
                                </TableCell>
                                <TableCell>{r.executions.attempts.total}</TableCell>
                                <TableCell>{ratio(r.executions.attempts.successRate, copy)}</TableCell>
                            </TableRow>
                        )
                    })}
                </TableBody>
            </Table>
            {!rows.length && <p className="p-6 text-center text-muted-foreground">{t.empty}</p>}
        </div>
    )
}
