import React, { useEffect, useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import { Bot, Clock, GitBranch, Network, Play, TriangleAlert, CircleCheck, CircleAlert } from '@/icons/hugeicons'
import type { TrailGraph } from '@xpert-ai/contracts'
import { isLiveTurn, isReply, type ReplyStep, type TurnAction, type TurnSummary } from './turn-summary'
import { seconds } from './trace-model'
import type { TraceLabels } from './trace-labels'

export type TurnControls = {
    labels: TraceLabels
    summary: (step: ReplyStep) => Promise<TurnSummary>
    open: (step: ReplyStep, action: TurnAction) => void
}

// Use one observer per visible list, not one query for every turn in the discussion.
export function useVisibleTurns(
    open: boolean,
    list: React.RefObject<HTMLDivElement>,
    lanes: ReadonlySet<string>,
    episodes: ReadonlySet<string>,
    graph: TrailGraph
) {
    const [visible, setVisible] = useState(new Set<string>())
    useEffect(() => {
        if (!open || !list.current) return
        const observer = new IntersectionObserver(
            (entries) => {
                setVisible((previous) => {
                    const next = new Set(previous)
                    for (const entry of entries) {
                        const id = entry.target.getAttribute('data-turn')
                        if (id) entry.isIntersecting ? next.add(id) : next.delete(id)
                    }
                    return next
                })
            },
            { root: list.current }
        )
        list.current.querySelectorAll('[data-turn]').forEach((row) => observer.observe(row))
        return () => observer.disconnect()
    }, [open, list, lanes, episodes, graph])
    return visible
}

export function TurnActions({
    step,
    controls,
    compact = false,
    embedded = false,
    visible = true
}: {
    step: ReplyStep
    controls: TurnControls
    compact?: boolean
    embedded?: boolean
    visible?: boolean
}) {
    const { labels: l, open, summary } = controls
    const key = JSON.stringify([step.threadId, step.messageId, step.executionId, step.status])
    const [loaded, setLoaded] = useState<{ key: string; source: TurnControls['summary']; value: TurnSummary }>()
    const info = loaded?.key === key && loaded.source === summary ? loaded.value : undefined
    const live = isLiveTurn(step)
    const failed = step.status === 'error'
    const reply = isReply(step)
    const resolved = embedded && !!info && !live
    useEffect(() => {
        if (!visible || !reply || resolved) return
        let active = true
        const load = () =>
            void summary(step).then((value) => {
                if (active) setLoaded({ key, source: summary, value })
            })
        const timer = setTimeout(load, compact ? 120 : 0)
        return () => {
            active = false
            clearTimeout(timer)
        }
    }, [step, key, summary, visible, reply, compact, resolved])
    if (
        embedded &&
        (!reply || info?.state === 'no_execution' || (!step.executionId && (!info || info.state === 'unavailable')))
    )
        return null
    const state = !reply ? l.waitingLink : info ? l[info.state] : l.checkRecording
    const canReplay = !!info?.replayable
    const status = (
        <span
            className={`inline-flex shrink-0 items-center gap-1 ${failed ? 'text-destructive' : live ? 'text-primary' : 'text-muted-foreground'}`}
        >
            {live ? (
                <span className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse" />
            ) : failed ? (
                <CircleAlert className="size-3.5" aria-hidden />
            ) : step.status === 'success' ? (
                <CircleCheck className="size-3.5 text-emerald-600" aria-hidden />
            ) : null}
            {l[step.status]}
        </span>
    )
    const iconOnly = compact && !embedded
    const actions = reply && info?.state !== 'no_execution' && (step.executionId || info) && (
        <div
            className={
                embedded
                    ? 'flex flex-wrap items-center gap-1'
                    : compact
                      ? 'ml-auto flex shrink-0 items-center gap-0.5'
                      : 'mt-3 flex flex-wrap items-center gap-1.5'
            }
        >
            <Button
                size={iconOnly ? 'icon-sm' : 'sm'}
                variant={iconOnly ? 'ghost' : 'outline'}
                className={embedded ? 'h-6 gap-1 px-1.5 text-xs' : undefined}
                aria-label={l.tree}
                title={l.tree}
                onClick={() => open(step, 'tree')}
            >
                <GitBranch aria-hidden />
                {!iconOnly && l.tree}
            </Button>
            <Button
                size={iconOnly ? 'icon-sm' : 'sm'}
                variant={iconOnly ? 'ghost' : 'outline'}
                className={embedded ? 'h-6 gap-1 px-1.5 text-xs' : undefined}
                aria-label={live ? l.liveCollab : l.collaboration}
                title={live ? l.liveCollab : l.collaboration}
                onClick={() => open(step, 'collaboration')}
            >
                <Network aria-hidden />
                {!iconOnly && (live ? l.liveCollab : l.collaboration)}
            </Button>
            {failed && (
                <Button
                    size={iconOnly ? 'icon-sm' : 'sm'}
                    variant="ghost"
                    className="text-destructive"
                    aria-label={l.showError}
                    title={l.showError}
                    onClick={() => open(step, 'error')}
                >
                    <TriangleAlert aria-hidden />
                    {!iconOnly && l.showError}
                </Button>
            )}
            {(!embedded || canReplay) && (
                <Button
                    size="sm"
                    variant={compact ? 'secondary' : 'default'}
                    className={compact ? 'h-6 gap-1 px-2 text-xs' : undefined}
                    title={canReplay ? l.playback : state}
                    aria-label={l.playback}
                    disabled={!canReplay}
                    onClick={() => open(step, 'replay')}
                >
                    <Play aria-hidden />
                    {l.playback}
                </Button>
            )}
        </div>
    )
    return (
        <div
            className={embedded ? 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 pt-1.5' : 'min-w-0'}
            role="group"
            aria-label={l.turnActions}
        >
            {!compact && (
                <div className="mb-1.5 flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {step.order != null && (
                        <span className="font-medium text-foreground">
                            {l.turn.replace('{n}', String(step.order + 1))}
                        </span>
                    )}
                    {status}
                    {info?.duration != null && (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="size-3.5" aria-hidden />
                            {seconds(info.duration)}
                        </span>
                    )}
                    {info?.runs && (
                        <span className="inline-flex items-center gap-1">
                            <Bot className="size-3.5" aria-hidden />
                            {info.runs === 1 ? l.singleRun : l.runCount.replace('{n}', String(info.runs))}
                        </span>
                    )}
                </div>
            )}
            {!compact && (
                <div className="mb-2 line-clamp-2 break-words text-sm font-semibold" title={step.title}>
                    {step.title || l.noTitle}
                </div>
            )}
            <div
                className={`flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground ${compact ? 'flex-wrap' : ''}`}
            >
                {compact && status}
                {compact && info?.duration != null && <span className="tabular-nums">{seconds(info.duration)}</span>}
                <span
                    title={info?.state === 'snapshotOnly' ? l.snapshotHint : state}
                    className={`min-w-0 truncate ${canReplay ? 'font-medium text-foreground' : ''}`}
                >
                    {state}
                </span>
                {iconOnly && actions}
            </div>
            {(!compact || embedded) && actions}
        </div>
    )
}
