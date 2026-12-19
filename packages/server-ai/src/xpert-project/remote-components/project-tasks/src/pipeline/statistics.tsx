import { useMemo, useState } from 'react'
import { BarChart3, CheckCircle2 } from '@/icons/hugeicons'
import {
    Table,
    TableBody,
    TableHeader,
    TableHead,
    TableRow,
    TableCell,
    Dialog,
    DialogContent,
    Button,
    Badge,
    Progress
} from '@xpert-ai/shadcn-ui'
import type { PipelineGraph } from './bridge'
import { executionProviderLabel } from '../execution-provider'
import { PipelineModelUsage } from './model-usage'
import { PipelineModelBudget } from './model-budget'
import { dialogClass, MetricsTabs } from './metrics-ui'
import { RunOverview } from './run-overview'
import { stageData, directTime, ratio, seconds, stamp, attemptState, type Copy } from './cycle-metrics'

export function PipelineStatistics({
    graph,
    locale,
    t,
    tab,
    setTab
}: { graph: PipelineGraph; tab: number | null; setTab: (n: number | null) => void } & Copy) {
    const [filter, setFilter] = useState('')
    const copy = { t, locale },
        stats = graph.statistics
    const rows = useMemo(() => (tab == null ? null : stageData(graph)), [graph, tab == null])
    const inspect = (stage?: string) => {
        setFilter(stage ?? '')
        setTab(1)
    }
    const duration = (ms: number | null) => seconds(ms, copy),
        rate = (n: number | null) => ratio(n, copy)
    if (!stats || !rows || tab === null) return null
    const visible = filter ? (rows.stages.find((stage) => stage.key === filter)?.rows ?? []) : rows.attempts
    const max = Math.max(1, ...rows.attempts.map((a) => directTime(a)?.ms ?? 0))
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) {
                    setTab(null)
                    setFilter('')
                }
            }}
        >
            <DialogContent className={dialogClass}>
                <MetricsTabs
                    title={t.statistics}
                    subtitle={graph.instance.title + '   /   ' + t.round + ' ' + graph.round.sequence}
                    icon={<BarChart3 />}
                    tag={
                        <Badge
                            variant="secondary"
                            className={graph.runState === 'completed' ? 'bg-success/10 text-success' : ''}
                        >
                            {graph.runState === 'completed' && <CheckCircle2 />}
                            {t[graph.runState]}
                        </Badge>
                    }
                    tabs={[t.runOverview, t.directDetails, t.modelTab]}
                    tab={tab}
                    setTab={(value) => {
                        setFilter('')
                        setTab(value)
                    }}
                >
                    {stats.executionScope === 'linked_task_history' && (
                        <p className="mb-4 text-xs text-muted-foreground">{t.executionHistoryScope}</p>
                    )}
                    {tab === 0 ? (
                        <RunOverview graph={graph} copy={copy} rows={rows} inspect={inspect} />
                    ) : tab === 1 ? (
                        <div className="space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="font-semibold">
                                    {t.attempts} · {visible.length}
                                </h3>
                                <div className="flex flex-wrap gap-1">
                                    {[{ key: '', label: t.allRows }, ...rows.stages].map((stage) => (
                                        <Button
                                            key={stage.key}
                                            size="sm"
                                            variant={filter === stage.key ? 'secondary' : 'ghost'}
                                            aria-pressed={filter === stage.key}
                                            onClick={() => setFilter(stage.key)}
                                        >
                                            {stage.label}
                                        </Button>
                                    ))}
                                </div>
                            </div>
                            <div className="overflow-x-auto rounded-xl border">
                                <Table className="w-full min-w-[41rem] text-left text-xs tabular-nums">
                                    <TableHeader className="bg-muted/50 text-muted-foreground">
                                        <TableRow>
                                            {[
                                                t.actualExecutors,
                                                t.executionType,
                                                t.statusLabel,
                                                t.executionStart,
                                                t.executionDuration
                                            ].map((label) => (
                                                <TableHead className="px-3 py-3 font-medium" key={label}>
                                                    {label}
                                                </TableHead>
                                            ))}
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {visible.map((a) => {
                                            const task = graph.tasks.tasks.find((task) => task.id === a.taskId)
                                            const state = attemptState(a),
                                                ms = directTime(a)?.ms
                                            return (
                                                <TableRow
                                                    key={a.id}
                                                    className="border-t [&_td]:px-3 [&_td]:py-3 compact:[&_td]:py-2"
                                                >
                                                    <TableCell
                                                        className="max-w-48 truncate font-medium"
                                                        title={task?.title}
                                                    >
                                                        {a.executorName ||
                                                            task?.assigneeName ||
                                                            task?.title ||
                                                            t.executorUnknown}
                                                    </TableCell>
                                                    <TableCell
                                                        className={
                                                            a.pipelineAttemptKind === 'technical_retry'
                                                                ? 'text-warning'
                                                                : ''
                                                        }
                                                    >
                                                        {a.pipelineAttemptKind === 'technical_retry'
                                                            ? t.retryMetric
                                                            : a.pipelineAttemptKind === 'initial'
                                                              ? t.initialTry
                                                              : t.unclassifiedAttempts}
                                                    </TableCell>
                                                    <TableCell
                                                        className={
                                                            state === 'failed'
                                                                ? 'text-destructive'
                                                                : state === 'succeeded'
                                                                  ? 'text-success'
                                                                  : ''
                                                        }
                                                    >
                                                        {t[state]}
                                                    </TableCell>
                                                    <TableCell
                                                        title={[a.runtimeStartedAt, a.runtimeCompletedAt].join(' → ')}
                                                    >
                                                        {stamp(a.runtimeStartedAt, locale)} →{' '}
                                                        {stamp(a.runtimeCompletedAt, locale)}
                                                    </TableCell>
                                                    <TableCell>
                                                        <div className="flex items-center gap-2">
                                                            {ms != null && (
                                                                <Progress
                                                                    aria-label={t.executionDuration}
                                                                    aria-valuetext={seconds(ms, copy)}
                                                                    value={(ms / max) * 100}
                                                                    aria-valuenow={(ms / max) * 100}
                                                                    className={
                                                                        'h-1.5 w-20 rounded-sm ' +
                                                                        (state === 'failed'
                                                                            ? '[&_[data-slot=progress-indicator]]:bg-warning'
                                                                            : '')
                                                                    }
                                                                />
                                                            )}
                                                            {seconds(ms, copy)}
                                                        </div>
                                                    </TableCell>
                                                </TableRow>
                                            )
                                        })}
                                    </TableBody>
                                </Table>
                                {!visible.length && <p className="p-4 text-muted-foreground">{t.noAttempts}</p>}
                            </div>
                            <p className="text-xs leading-5 text-muted-foreground">
                                {t.stageScope} {t.statisticsScope} {t.timingCoverage} {stats.timing?.samples ?? 0} /{' '}
                                {stats.attempts.total}
                            </p>
                            {stats.attempts.additionalAttempts !== undefined && (
                                <>
                                    <dl className="my-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
                                        {[
                                            [t.additionalAttempts, stats.attempts.additionalAttempts],
                                            [t.confirmedRetries, stats.attempts.retries],
                                            [
                                                t.unclassifiedAttempts,
                                                stats.attempts.unclassifiedAttempts ?? t.unavailableMetric
                                            ]
                                        ].map(([label, value]) => (
                                            <div key={label}>
                                                <dt className="text-xs text-muted-foreground">{label}</dt>
                                                <dd className="mt-1 font-medium tabular-nums">{value}</dd>
                                            </div>
                                        ))}
                                    </dl>
                                    <p className="text-xs text-muted-foreground">{t.retryCountsHint}</p>
                                </>
                            )}
                            <h3 className="mb-2 mt-6 text-sm font-medium">{t.actualExecutors}</h3>
                            <div className="overflow-x-auto">
                                <Table className="w-full text-left text-sm">
                                    <TableHeader className="border-b text-xs text-muted-foreground">
                                        <TableRow>
                                            <TableHead className="py-2 font-medium">{t.actualExecutors}</TableHead>
                                            <TableHead className="p-2 font-medium">{t.runtimeSuccess}</TableHead>
                                            <TableHead className="py-2 text-right font-medium">{t.duration}</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {stats.byExecutor?.map((group, index) => {
                                            const task = group.xpertId
                                                ? graph.tasks.tasks.find(
                                                      (task) => task.assigneeXpertId === group.xpertId
                                                  )
                                                : null
                                            const serviceAttempt = group.serviceRef
                                                ? graph.tasks.executions.find(
                                                      (attempt) => attempt.runtimeServiceRef === group.serviceRef
                                                  )
                                                : null
                                            const serviceTask =
                                                serviceAttempt &&
                                                graph.tasks.tasks.find((task) => task.id === serviceAttempt.taskId)
                                            const name =
                                                task?.assigneeName ??
                                                group.agentKey ??
                                                serviceTask?.title ??
                                                t.executorUnknown
                                            const provider =
                                                group.provider === 'pipeline-service'
                                                    ? t.serviceExecutor
                                                    : (executionProviderLabel({
                                                          runtimeProvider: group.provider ?? undefined,
                                                          runtimeToolId: group.toolId ?? undefined
                                                      }) ?? t.providerUnknown)
                                            return (
                                                <TableRow key={index} className="border-b last:border-0">
                                                    <TableCell className="max-w-64 py-3 pr-2">
                                                        <p className="truncate" title={name}>
                                                            {name}
                                                        </p>
                                                        <p
                                                            className="truncate text-xs text-muted-foreground"
                                                            title={provider}
                                                        >
                                                            {provider}
                                                        </p>
                                                    </TableCell>
                                                    <TableCell className="p-2 tabular-nums">
                                                        {rate(group.attempts.successRate)}
                                                        <p className="text-xs text-muted-foreground">
                                                            {group.attempts.total} {t.attempts}
                                                        </p>
                                                    </TableCell>
                                                    <TableCell className="py-3 text-right tabular-nums">
                                                        {duration(group.timing.meanMs)}
                                                        <p className="text-xs text-muted-foreground">
                                                            {group.timing.samples} / {group.attempts.total}
                                                        </p>
                                                    </TableCell>
                                                </TableRow>
                                            )
                                        })}
                                    </TableBody>
                                </Table>
                            </div>
                            {!stats.byExecutor?.length && (
                                <p className="py-4 text-sm text-muted-foreground">{t.noAttempts}</p>
                            )}
                        </div>
                    ) : (
                        <>
                            <PipelineModelUsage usage={stats.modelUsage} locale={locale} t={t} />

                            <PipelineModelBudget budget={stats.nativeModelBudget} locale={locale} t={t} />
                        </>
                    )}
                </MetricsTabs>
            </DialogContent>
        </Dialog>
    )
}
