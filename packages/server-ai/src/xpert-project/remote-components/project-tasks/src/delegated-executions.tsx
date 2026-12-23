import { Terminal } from '@/icons/hugeicons'
import { fmt } from './pipeline/cycle-metrics'
import { viewPermissions } from './permissions'
import { useState } from 'react'
import { Button, Popover, PopoverTrigger, PopoverContent, cn } from '@xpert-ai/shadcn-ui'
import { CodingToolIcon } from '../../../../shared/coding-tools/coding-tool-icon'
import type { Attempt } from './model'
import { attemptTimes } from './model'
import { executionSummary } from './execution-summary'
import { executionProviderLabel } from './execution-provider'
import { openTaskExecution } from './execution-navigation'
import { texts, dateTime, executionCountLabel } from './i18n'

type Delegation = NonNullable<Attempt['delegations']>[number]
type Props = {
    attempts: Attempt[]
    locale: string
    onError: (message: string) => void
    returnPosition?: (attempt: Attempt) => Parameters<typeof openTaskExecution>[3]
}

export function delegatedExecutions(attempts: Attempt[]): Delegation[] {
    const unique = new Map<string, Delegation>()
    for (const parent of attempts) for (const child of parent.delegations ?? []) unique.set(child.invocationId, child)
    return [...unique.values()].sort(
        (a, b) =>
            (a.createdAt ?? a.runtimeStartedAt ?? '').localeCompare(b.createdAt ?? b.runtimeStartedAt ?? '') ||
            a.attempt - b.attempt ||
            a.id.localeCompare(b.id)
    )
}

export function DelegatedExecutionList({ attempts, locale, onError, returnPosition }: Props) {
    const t = texts(locale),
        children = delegatedExecutions(attempts)
    const [busy, setBusy] = useState<string | null>(null)
    if (!children.length) return null
    return (
        <section aria-label={fmt(t.codingHistory, { count: children.length })} className="min-w-0 space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground">
                {fmt(t.codingHistory, { count: children.length })}
            </h4>
            <ul className="divide-y">
                {children.map((child) => {
                    const summary = executionSummary(child, t),
                        times = attemptTimes(child)
                    return (
                        <li key={child.id} className="space-y-1.5 py-3 text-sm" data-delegated-execution={child.id}>
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0 space-y-1">
                                    <div className="flex items-center gap-1.5 font-medium">
                                        <CodingToolIcon
                                            toolId={child.runtimeToolId}
                                            provider={child.runtimeProvider}
                                            className="size-4 shrink-0"
                                            decorative
                                        />
                                        <span>
                                            {executionProviderLabel(child)} · #{child.attempt}
                                        </span>
                                    </div>
                                    <p className="break-words">{child.taskTitle}</p>
                                    <p className={cn(summary.failed ? 'text-destructive' : 'text-muted-foreground')}>
                                        {summary.label}
                                    </p>
                                </div>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={!viewPermissions.can('execution.open') || !!busy}
                                    title={viewPermissions.can('execution.open') ? undefined : t.readOnlyHint}
                                    className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                                    onClick={async (event) => {
                                        event.stopPropagation()
                                        setBusy(child.id)
                                        try {
                                            await openTaskExecution(
                                                child.id,
                                                t.openCodingExecutionFailed,
                                                'execution',
                                                returnPosition?.(child)
                                            )
                                        } catch (error) {
                                            onError(
                                                error instanceof Error ? error.message : t.openCodingExecutionFailed
                                            )
                                        } finally {
                                            setBusy(null)
                                        }
                                    }}
                                >
                                    {t.openCodingExecution}
                                </Button>
                            </div>
                            <p className="text-xs tabular-nums text-muted-foreground">
                                {dateTime(times.start, locale)} → {dateTime(times.end, locale)}
                            </p>
                            {child.error && (
                                <p className="whitespace-pre-wrap break-words text-xs text-destructive">
                                    {child.error}
                                </p>
                            )}
                        </li>
                    )
                })}
            </ul>
        </section>
    )
}

export function DelegatedExecutionPopover({ compact, lane, ...props }: Props & { compact?: boolean; lane?: boolean }) {
    const children = delegatedExecutions(props.attempts),
        t = texts(props.locale)
    if (!children.length) return null
    const latest = executionSummary(children[children.length - 1], t)
    const label = `${fmt(t.codingHistory, { count: children.length })} · ${latest.label}`
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    className={
                        compact
                            ? 'ml-auto h-6 shrink-0 gap-0.5 px-0.5 text-[11px] text-muted-foreground tabular-nums'
                            : 'h-6 min-w-0 shrink gap-1 px-1 text-[10px]'
                    }
                    aria-label={label}
                    title={label}
                    onClick={(event) => event.stopPropagation()}
                >
                    {compact ? (
                        <>
                            <Terminal className="size-3.5" aria-hidden />
                            {executionCountLabel(children.length, props.locale, !!lane)}
                        </>
                    ) : (
                        <span className="shrink-0">{fmt(t.cliCount, { count: children.length })}</span>
                    )}
                    <span className={cn('size-1.5 shrink-0 rounded-full', latest.color)} />
                    {!compact && <span className="truncate">{latest.label}</span>}
                </Button>
            </PopoverTrigger>
            <PopoverContent
                collisionPadding={8}
                className={cn(
                    'max-h-[min(32rem,70dvh,var(--radix-popover-content-available-height))] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto',
                    compact && 'overscroll-contain data-closed:hidden'
                )}
                onClick={(event) => event.stopPropagation()}
            >
                <DelegatedExecutionList {...props} />
            </PopoverContent>
        </Popover>
    )
}
