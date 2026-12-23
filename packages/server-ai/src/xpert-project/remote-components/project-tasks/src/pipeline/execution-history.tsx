import { Bot, ChevronRight, History } from '@/icons/hugeicons'
import { Button, Popover, PopoverContent, PopoverTrigger, cn } from '@xpert-ai/shadcn-ui'
import { DelegatedExecutionList } from '../delegated-executions'
import { executionDuration, executionSummary, formatExecutionDuration } from '../execution-summary'
import type { openTaskExecution } from '../execution-navigation'
import { dateTime, executionCountLabel, type Texts } from '../i18n'
import { attemptTimes, type Attempt } from '../model'
import { viewPermissions } from '../permissions'
import { fmt } from './cycle-metrics'

type HistoryProps = {
    title: string
    attempts: Attempt[]
    taskTitles?: ReadonlyMap<string, string>
    locale: string
    t: Texts
    busy: string | null
    onOpen: (attempt: Attempt) => Promise<void>
    onError: (message: string) => void
    returnPosition?: (attempt: Attempt) => Parameters<typeof openTaskExecution>[3]
}

function ExecutionHistory({
    title,
    attempts,
    taskTitles,
    locale,
    t,
    busy,
    onOpen,
    onError,
    returnPosition
}: HistoryProps) {
    const groups = new Map<string, Attempt[]>()
    for (const attempt of [...attempts].reverse()) {
        const group = groups.get(attempt.taskId) ?? []
        group.push(attempt)
        groups.set(attempt.taskId, group)
    }
    const allowed = viewPermissions.can('execution.open')
    return (
        <>
            <h3 className="text-sm font-semibold">{fmt(t.historyCount, { count: attempts.length })}</h3>
            {[...groups].map(([taskId, records]) => (
                <section key={taskId} className="min-w-0 space-y-1">
                    <h4 className="text-xs font-medium wrap-anywhere text-muted-foreground">
                        {taskTitles?.get(taskId) ?? title}
                    </h4>
                    {records.map((attempt) => {
                        const summary = executionSummary(attempt, t)
                        const canOpen = allowed && !!(attempt.invocationId || attempt.agentExecutionId)
                        const { start, end } = attemptTimes(attempt)
                        const duration = executionDuration(attempt, Date.now())
                        return (
                            <Button
                                key={attempt.id}
                                type="button"
                                variant="ghost"
                                className="h-auto w-full justify-start gap-2 px-2 py-2 text-left whitespace-normal"
                                aria-disabled={!canOpen || !!busy}
                                aria-busy={busy === attempt.id}
                                title={canOpen ? t.open : allowed ? t.unavailable : t.readOnlyHint}
                                onClick={() => {
                                    if (canOpen && !busy) void onOpen(attempt)
                                }}
                            >
                                <span
                                    aria-hidden
                                    className={cn('size-2 shrink-0 rounded-full ring-2', summary.color)}
                                />
                                <span className="min-w-0 flex-1 space-y-1 wrap-anywhere">
                                    <span className="block text-xs font-medium">
                                        {fmt(t.attemptNumber, { number: attempt.attempt })} · {summary.label}
                                    </span>
                                    <span className="block text-xs font-normal text-muted-foreground tabular-nums">
                                        {dateTime(start, locale)}
                                        {end && <> → {dateTime(end, locale, true)}</>}
                                        {duration != null && <> · {formatExecutionDuration(duration, locale)}</>}
                                    </span>
                                    {summary.businessResult && (
                                        <span className="block text-xs">
                                            {t.outcome} · {summary.businessResult}
                                        </span>
                                    )}
                                    {attempt.error && (
                                        <span className="line-clamp-2 text-xs font-normal text-destructive">
                                            {attempt.error}
                                        </span>
                                    )}
                                </span>
                                {canOpen && <ChevronRight className="size-4 text-muted-foreground" aria-hidden />}
                            </Button>
                        )
                    })}
                </section>
            ))}
            <DelegatedExecutionList
                attempts={attempts}
                locale={locale}
                onError={onError}
                returnPosition={returnPosition}
            />
        </>
    )
}

export function ExecutionHistoryPopover({
    lane,
    hiddenCount,
    ...props
}: HistoryProps & { lane: boolean; hiddenCount: number }) {
    const { attempts, title, t } = props
    const count = attempts.length
    const label = fmt(t.showHistory, { title, count })
    const Icon = attempts.some((a) => a.agentExecutionId || a.delegations?.length) ? Bot : History
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-6 min-w-6 gap-0.5 px-0.5 text-[11px] font-medium text-muted-foreground tabular-nums"
                    aria-label={label}
                    title={hiddenCount ? fmt(t.earlierExecutions, { count: hiddenCount }) : label}
                    onClick={(event) => event.stopPropagation()}
                >
                    {hiddenCount < 10 && <Icon className="size-3.5" aria-hidden />}
                    {lane
                        ? executionCountLabel(count, props.locale, true)
                        : hiddenCount > 0 && <span>+{executionCountLabel(hiddenCount, props.locale, false)}</span>}
                </Button>
            </PopoverTrigger>
            <PopoverContent
                aria-label={label}
                collisionPadding={8}
                className="max-h-[min(30rem,70dvh,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain p-3 data-closed:hidden"
                onClick={(event) => event.stopPropagation()}
            >
                <ExecutionHistory {...props} />
            </PopoverContent>
        </Popover>
    )
}
