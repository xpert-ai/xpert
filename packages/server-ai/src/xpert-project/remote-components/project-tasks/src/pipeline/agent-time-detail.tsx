import { useEffect, useState } from 'react'
import { ArrowUpRight, ChevronUp } from '@/icons/hugeicons'
import { Button, Badge } from '@xpert-ai/shadcn-ui'
import { hasViewAction } from '../bridge'
import { viewPermissions } from '../permissions'
import { openTaskExecution } from '../execution-navigation'
import { ModelAvatar } from './model-usage'
import { readPipeline } from './bridge'
import { pipelineExecutions } from './executions'
import { fmt, interval } from './cycle-metrics'
import { retryGap, timed, overlaps, type Row } from './agent-time'
import { Hint, timeRange, duration, type Display } from './agent-time-chart'

type Round = Awaited<ReturnType<typeof readPipeline>>
function RoundUsage({ row, copy, round }: { row: Row; copy: Display; round?: Round }) {
    const { l, locale } = copy
    const [fetched, setFetched] = useState<Round>()
    useEffect(() => {
        if (round || !row.pipe || !hasViewAction('pipeline-graph')) return
        let active = true
        void readPipeline(row.pipe)
            .then((data) => {
                if (active) setFetched(data)
            })
            .catch(() => undefined)
        return () => {
            active = false
        }
    }, [row.pipe, round])
    const data = round ?? fetched
    const usage = data?.statistics?.modelUsage
    if (
        !data ||
        data.instance.id !== row.pipe ||
        !usage?.calls ||
        data.statistics?.executionScope !== 'round' ||
        !pipelineExecutions(data).some((a) => a.id === (row.parent ?? row.attempt.id))
    )
        return null
    return (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Hint tip={l.usageTip}>{fmt(l.usage, { n: data.round.sequence })}</Hint>
            {usage.totalTokens != null && (
                <span className="font-medium text-foreground">{usage.totalTokens.toLocaleString(locale)} Tokens</span>
            )}
            <span>{fmt(l.calls, { n: usage.calls })}</span>
            {usage.byModel.map((m) => (
                <Badge variant="secondary" key={JSON.stringify([m.provider, m.model])}>
                    <ModelAvatar model={m} locale={locale} small /> {m.model}
                </Badge>
            ))}
        </div>
    )
}
export function ExecutionDetail({
    row,
    rows,
    copy,
    round,
    jump,
    onTask,
    onError,
    onFocus,
    onClose
}: {
    row: Row
    rows: Row[]
    copy: Display
    round?: Round
    jump: (r: Row) => void
    onTask?: () => void
    onError: (message: string) => void
    onFocus?: () => void
    onClose: () => void
}) {
    const { l, locale, t } = copy
    const { attempt: a, previous, next } = row
    const task = interval(a.startedAt, a.completedAt)
    const gap = retryGap(row) ?? (previous ? retryGap(previous) : null)
    const parent = rows.find((r) => r.attempt.id === row.parent)
    const children = rows.filter((r) => r.parent === a.id)
    const parallel =
        timed(row) && !row.parent
            ? rows.find(
                  (other) =>
                      other !== row &&
                      !other.parent &&
                      other.pipe === row.pipe &&
                      other.attempt.taskId !== a.taskId &&
                      overlaps(other, row)
              )
            : undefined
    const link = (r: Row, title: string) => (
        <Button size="xs" variant="link" className="max-w-full px-0" key={r.attempt.id} onClick={() => jump(r)}>
            <span className="truncate">{title}</span>
            <ArrowUpRight />
        </Button>
    )
    return (
        <section
            aria-label={l.details}
            className="space-y-2.5 border-t bg-muted/35 px-4 py-3 text-xs compact:space-y-2 compact:py-2"
        >
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                    <div className="font-medium wrap-anywhere">
                        {row.actor} · {row.task} · {fmt(l.attempt, { n: a.attempt })}
                    </div>
                    <p className="text-muted-foreground wrap-anywhere">{row.title}</p>
                </div>
                <Button size="icon-xs" variant="ghost" aria-label={l.close} onClick={onClose}>
                    <ChevronUp />
                </Button>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 tabular-nums">
                <span className="flex flex-wrap gap-1.5">
                    <span className="text-muted-foreground">{row.delegatedSpan ? l.delegatedSpan : l.runtime}</span>
                    {timed(row) ? timeRange(row, locale) + ' · ' + duration(row.end - row.start, copy) : l.clockMissing}
                </span>
                {task && (
                    <span className="flex flex-wrap gap-1.5">
                        <span className="text-muted-foreground">{l.workSpan}</span>
                        {timeRange(task, locale) + ' · ' + duration(task.ms, copy)}
                    </span>
                )}
            </div>
            {row.delegatedSpan && <p className="text-muted-foreground">{l.delegateNote}</p>}
            {row.status === 'failed' && (
                <p className="flex items-start gap-2 text-destructive">
                    <span className="shrink-0 font-medium">{l.errorTitle}</span>
                    <span className="whitespace-pre-wrap wrap-anywhere">
                        {a.error || l.noReason}
                        {a.runtimeStatus === 'unknown' ? ' · ' + l.noRuntime : ''}
                    </span>
                </p>
            )}
            {gap && <p className="text-warning">{fmt(l.gapText, { time: duration(gap.end - gap.start, copy) })}</p>}
            <RoundUsage row={row} copy={copy} round={round} />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {previous && link(previous, l.prior)}
                {next && link(next, fmt(l.following, { n: next.attempt.attempt }))}
                {parent && link(parent, l.parent + ' · ' + parent.actor)}
                {children.map((r) => link(r, r.actor + ' · ' + l.delegate + ' #' + r.attempt.attempt))}
                {parallel && link(parallel, l.parallel + ' · ' + parallel.actor)}
                {onFocus && (
                    <Button size="xs" variant="link" className="px-0" onClick={onFocus}>
                        {l.focus}
                    </Button>
                )}
                {onTask && (
                    <Button size="xs" variant="outline" onClick={onTask}>
                        {l.openTask}
                    </Button>
                )}
                {(a.invocationId || a.agentExecutionId) && viewPermissions.can('execution.open') && (
                    <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                            void openTaskExecution(a.id, t.navigationError).catch((err) =>
                                onError(err instanceof Error ? err.message : t.navigationError)
                            )
                        }
                    >
                        {l.open}
                        <ArrowUpRight />
                    </Button>
                )}
            </div>
        </section>
    )
}
