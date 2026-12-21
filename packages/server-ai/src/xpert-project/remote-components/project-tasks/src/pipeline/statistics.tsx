import { useMemo, useState, type ReactNode } from 'react'
import {
    Activity,
    BarChart3,
    CheckCircle2,
    CircleCheck,
    Clock3,
    Info,
    Play,
    RotateCcw,
    TriangleAlert,
    UserRound
} from '@/icons/hugeicons'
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
    Progress,
    Tooltip,
    TooltipContent,
    TooltipTrigger
} from '@xpert-ai/shadcn-ui'
import type { PipelineGraph } from './bridge'
import { executionProviderLabel } from '../execution-provider'
import { AssigneeAvatar } from '../assignee'
import { PipelineModelUsage } from './model-usage'
import { PipelineModelBudget } from './model-budget'
import { dialogClass, MetricsTabs } from './metrics-ui'
import { RunOverview } from './run-overview'
import { stageData, directTime, ratio, seconds, stamp, attemptState, type Copy } from './cycle-metrics'

function SummaryMetric({
    icon,
    label,
    value,
    hint
}: {
    icon: ReactNode
    label: string
    value: ReactNode
    hint?: ReactNode
}) {
    const content = (
        <span className="flex min-w-0 items-center gap-2 rounded-lg bg-background/75 px-3 py-2.5 ring-1 ring-border/60">
            <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                {icon}
            </span>
            <span className="min-w-0">
                <span className="block truncate text-xs text-muted-foreground">{label}</span>
                <strong className="mt-0.5 block text-base font-semibold tabular-nums">{value}</strong>
            </span>
        </span>
    )
    if (!hint) return content
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <span tabIndex={0} className="block min-w-0 outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {content}
                </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">{hint}</TooltipContent>
        </Tooltip>
    )
}

function DiagnosticPill({
    icon,
    label,
    value,
    tone = 'neutral'
}: {
    icon: ReactNode
    label: string
    value: number
    tone?: 'neutral' | 'warning' | 'issue'
}) {
    const toneClass =
        tone === 'warning'
            ? 'border-warning/30 bg-warning/10 text-warning'
            : tone === 'issue'
              ? 'border-destructive/30 bg-destructive/10 text-destructive'
              : 'border-border bg-background/75 text-muted-foreground'
    return (
        <span className={'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ' + toneClass}>
            {icon}
            <span>{label}</span>
            <strong className="tabular-nums text-foreground">{value}</strong>
        </span>
    )
}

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
    const successBarClass = (successRate: number | null) => {
        if (successRate == null) return '[&_[data-slot=progress-indicator]]:bg-muted-foreground/40'
        if (successRate >= 0.9) return '[&_[data-slot=progress-indicator]]:bg-success'
        if (successRate >= 0.5) return '[&_[data-slot=progress-indicator]]:bg-warning'
        return '[&_[data-slot=progress-indicator]]:bg-destructive'
    }
    if (!stats || !rows || tab === null) return null
    const visible = filter ? (rows.stages.find((stage) => stage.key === filter)?.rows ?? []) : rows.attempts
    const max = Math.max(1, ...rows.attempts.map((a) => directTime(a)?.ms ?? 0))
    const totalAttempts = stats.attempts.total
    const repeatedAttempts = stats.attempts.additionalAttempts ?? 0
    const firstAttempts = Math.max(0, totalAttempts - repeatedAttempts)
    const measuredSamples = stats.timing?.samples ?? 0
    const unclassifiedAttempts = stats.attempts.unclassifiedAttempts ?? 0
    const firstShare = totalAttempts ? (firstAttempts / totalAttempts) * 100 : 0
    const repeatedShare = totalAttempts ? (repeatedAttempts / totalAttempts) * 100 : 0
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
                                <Table className="w-full min-w-0 text-left text-xs tabular-nums sm:min-w-[41rem]">
                                    <TableHeader className="bg-muted/50 text-muted-foreground">
                                        <TableRow>
                                            <TableHead className="px-3 py-3 font-medium">{t.actualExecutors}</TableHead>
                                            <TableHead className="px-3 py-3 font-medium">{t.executionType}</TableHead>
                                            <TableHead className="px-3 py-3 font-medium">{t.statusLabel}</TableHead>
                                            <TableHead className="hidden px-3 py-3 font-medium sm:table-cell">
                                                {t.executionStart}
                                            </TableHead>
                                            <TableHead className="hidden px-3 py-3 font-medium sm:table-cell">
                                                {t.executionDuration}
                                            </TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {visible.map((a) => {
                                            const task = graph.tasks.tasks.find((task) => task.id === a.taskId)
                                            const executorTask =
                                                (a.xpertId &&
                                                    graph.tasks.tasks.find(
                                                        (candidate) => candidate.assigneeXpertId === a.xpertId
                                                    )) ||
                                                task
                                            const state = attemptState(a),
                                                ms = directTime(a)?.ms
                                            return (
                                                <TableRow
                                                    key={a.id}
                                                    className="border-t [&_td]:px-3 [&_td]:py-3 compact:[&_td]:py-2"
                                                >
                                                    <TableCell className="max-w-56 font-medium" title={task?.title}>
                                                        <div className="flex min-w-0 items-center gap-2">
                                                            <AssigneeAvatar
                                                                avatar={executorTask?.assigneeAvatar}
                                                                className="size-6 rounded-md border"
                                                            />
                                                            <span className="truncate">
                                                                {a.executorName ||
                                                                    task?.assigneeName ||
                                                                    task?.title ||
                                                                    t.executorUnknown}
                                                            </span>
                                                        </div>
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
                                                        <div className="flex flex-col">
                                                            <span>{t[state]}</span>
                                                            <span className="text-[11px] text-muted-foreground sm:hidden">
                                                                {seconds(ms, copy)}
                                                            </span>
                                                        </div>
                                                    </TableCell>
                                                    <TableCell
                                                        className="hidden sm:table-cell"
                                                        title={[a.runtimeStartedAt, a.runtimeCompletedAt].join(' → ')}
                                                    >
                                                        {stamp(a.runtimeStartedAt, locale)} →{' '}
                                                        {stamp(a.runtimeCompletedAt, locale)}
                                                    </TableCell>
                                                    <TableCell className="hidden sm:table-cell">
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
                            <section className="rounded-xl border bg-muted/20 p-3 sm:p-4">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div className="flex min-w-0 items-start gap-2">
                                        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                                            <Activity className="size-4" aria-hidden />
                                        </span>
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-1.5">
                                                <h3 className="text-sm font-semibold">{t.executionSummary}</h3>
                                                <Tooltip>
                                                    <TooltipTrigger asChild>
                                                        <span
                                                            tabIndex={0}
                                                            className="inline-flex rounded-full text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                                        >
                                                            <Info
                                                                className="size-3.5"
                                                                aria-label={t.scopeDescription}
                                                            />
                                                        </span>
                                                    </TooltipTrigger>
                                                    <TooltipContent className="max-w-72">
                                                        {t.scopeDescription}
                                                    </TooltipContent>
                                                </Tooltip>
                                            </div>
                                            <p className="mt-1 text-xs text-muted-foreground">
                                                {t.executionSummaryHint}
                                            </p>
                                        </div>
                                    </div>
                                </div>
                                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                                    <SummaryMetric
                                        icon={<Activity className="size-4" aria-hidden />}
                                        label={t.currentRound}
                                        value={graph.round.sequence}
                                    />
                                    <SummaryMetric
                                        icon={<Play className="size-4" aria-hidden />}
                                        label={t.directExecutions}
                                        value={totalAttempts}
                                    />
                                    <SummaryMetric
                                        icon={<Clock3 className="size-4" aria-hidden />}
                                        label={t.measuredIntervals}
                                        value={`${measuredSamples} / ${totalAttempts}`}
                                        hint={t.durationHint}
                                    />
                                </div>
                                <div className="mt-4">
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                        <span className="inline-flex items-center gap-1.5 font-medium">
                                            <Activity className="size-3.5 text-muted-foreground" aria-hidden />
                                            {t.executionBreakdown}
                                        </span>
                                        <span className="tabular-nums text-muted-foreground">
                                            {totalAttempts} {t.attempts}
                                        </span>
                                    </div>
                                    <div
                                        className="mt-2 flex h-2 overflow-hidden rounded-full bg-muted"
                                        role="img"
                                        aria-label={`${t.executionBreakdown}: ${t.firstExecutions} ${firstAttempts}, ${t.repeatedExecutions} ${repeatedAttempts}`}
                                    >
                                        {firstShare > 0 && (
                                            <span className="bg-primary" style={{ width: `${firstShare}%` }} />
                                        )}
                                        {repeatedShare > 0 && (
                                            <span className="bg-warning" style={{ width: `${repeatedShare}%` }} />
                                        )}
                                    </div>
                                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                                        <span className="inline-flex items-center gap-1.5">
                                            <span className="size-2 rounded-full bg-primary" aria-hidden />
                                            {t.firstExecutions} {firstAttempts}
                                        </span>
                                        {repeatedAttempts > 0 && (
                                            <span className="inline-flex items-center gap-1.5">
                                                <span className="size-2 rounded-full bg-warning" aria-hidden />
                                                {t.repeatedExecutions} {repeatedAttempts}
                                            </span>
                                        )}
                                    </div>
                                </div>
                                {(repeatedAttempts > 0 || stats.attempts.retries > 0 || unclassifiedAttempts > 0) && (
                                    <div className="mt-3 flex flex-wrap items-center gap-2">
                                        {repeatedAttempts > 0 && (
                                            <DiagnosticPill
                                                icon={<RotateCcw className="size-3.5" aria-hidden />}
                                                label={t.additionalAttempts}
                                                value={repeatedAttempts}
                                                tone="warning"
                                            />
                                        )}
                                        {stats.attempts.retries > 0 && (
                                            <DiagnosticPill
                                                icon={<TriangleAlert className="size-3.5" aria-hidden />}
                                                label={t.confirmedRetries}
                                                value={stats.attempts.retries}
                                                tone="warning"
                                            />
                                        )}
                                        {unclassifiedAttempts > 0 && (
                                            <DiagnosticPill
                                                icon={<Info className="size-3.5" aria-hidden />}
                                                label={t.unclassifiedAttempts}
                                                value={unclassifiedAttempts}
                                                tone="issue"
                                            />
                                        )}
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <span
                                                    tabIndex={0}
                                                    className="inline-flex rounded-full text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                                >
                                                    <Info className="size-3.5" aria-label={t.retryCountsHint} />
                                                </span>
                                            </TooltipTrigger>
                                            <TooltipContent className="max-w-72">{t.retryCountsHint}</TooltipContent>
                                        </Tooltip>
                                    </div>
                                )}
                            </section>
                            <h3 className="mb-2 mt-6 text-sm font-medium">{t.actualExecutors}</h3>
                            <div className="overflow-x-auto">
                                <Table className="w-full table-fixed text-left text-sm sm:table-auto">
                                    <TableHeader className="border-b text-xs text-muted-foreground">
                                        <TableRow>
                                            <TableHead className="w-[38%] py-2 font-medium sm:w-auto">
                                                <span className="inline-flex items-center gap-1.5">
                                                    <UserRound className="size-3.5 text-muted-foreground" aria-hidden />
                                                    {t.actualExecutors}
                                                </span>
                                            </TableHead>
                                            <TableHead className="w-[42%] p-2 font-medium sm:w-auto">
                                                <span className="inline-flex items-center gap-1.5">
                                                    <CircleCheck
                                                        className="size-3.5 text-muted-foreground"
                                                        aria-hidden
                                                    />
                                                    {t.runtimeSuccess}
                                                </span>
                                            </TableHead>
                                            <TableHead
                                                aria-label={t.duration}
                                                className="w-[20%] py-2 text-right font-medium sm:w-auto"
                                            >
                                                <span className="inline-flex items-center gap-1.5">
                                                    <Clock3 className="size-3.5 text-muted-foreground" aria-hidden />
                                                    <span className="hidden sm:inline">{t.duration}</span>
                                                </span>
                                            </TableHead>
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
                                            const avatar = task?.assigneeAvatar ?? serviceTask?.assigneeAvatar
                                            const successRate = group.attempts.successRate
                                            return (
                                                <TableRow key={index} className="border-b last:border-0">
                                                    <TableCell className="max-w-64 py-3 pr-2">
                                                        <div className="flex min-w-0 items-center gap-2">
                                                            <AssigneeAvatar
                                                                avatar={avatar}
                                                                className="size-7 rounded-lg border"
                                                            />
                                                            <div className="min-w-0">
                                                                <p className="truncate" title={name}>
                                                                    {name}
                                                                </p>
                                                                <p
                                                                    className="truncate text-xs text-muted-foreground"
                                                                    title={provider}
                                                                >
                                                                    {provider}
                                                                </p>
                                                            </div>
                                                        </div>
                                                    </TableCell>
                                                    <TableCell className="p-2 tabular-nums">
                                                        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                                                            <Progress
                                                                aria-label={t.runtimeSuccess}
                                                                aria-valuetext={rate(successRate)}
                                                                value={successRate == null ? 0 : successRate * 100}
                                                                aria-valuenow={
                                                                    successRate == null ? undefined : successRate * 100
                                                                }
                                                                className={
                                                                    'h-2 min-w-0 flex-1 rounded-full ' +
                                                                    successBarClass(successRate)
                                                                }
                                                            />
                                                            <span className="w-10 shrink-0 text-right font-medium sm:w-12">
                                                                {rate(successRate)}
                                                            </span>
                                                        </div>
                                                        <p className="mt-1 text-xs text-muted-foreground">
                                                            {group.attempts.succeeded} / {group.attempts.terminal} ·{' '}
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
