import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import { ChevronLeft, ChevronRight } from '@/icons/hugeicons'
import {
    checkpointIndexSchema,
    checkpointDataSchema,
    type CheckpointData,
    type CheckpointIndex,
    type CheckpointMark
} from '../../../checkpoint.schema'
import { readItem } from './use-trail'
import { usePanePoll } from './pane-poll'
import { seconds } from './trace-model'
import { ChoiceSelect } from './view-controls'
import type { TraceSelection } from './trace-details'
import { checkpointAt } from './checkpoint-model'
import { StateFields, StateDiff, CopyValue, useStateFilter } from './checkpoint-state'
import { Messages, useMessageFilter } from './checkpoint-messages'

// The replay clock advances 20 times per second. Render the payload only at snapshot boundaries.
const StateTree = React.memo(StateFields)
const MessageList = React.memo(Messages)
const Comparison = React.memo(StateDiff)

type Props = TraceSelection & { tab: 'snapshot' | 'messages' | 'state'; fallback?: React.ReactNode }

// Key this component by turn + execution. All cached data belongs to this one authorized lane.
export function CheckpointInspector({ scope, row, time, model, l, stepTo, tab, fallback }: Props) {
    const indexPoll = usePanePoll()
    const snapshotPoll = usePanePoll()
    const cp = l.cp
    const statePrefs = useStateFilter()
    const messagePrefs = useMessageFilter()
    const executionId = row.lane
    const query = useMemo(
        () => ({ ...scope, executionId, operation: 'traceCheckpoints' }),
        [executionId, scope.conversationId, scope.messageId, scope.projectId, scope.threadId]
    )
    const [index, setIndex] = useState<CheckpointIndex>()
    const [failed, fail] = useState(false)
    const [revision, retry] = useState(0)
    const [manual, pick] = useState<{ id: string; row: string; at?: number }>()
    const [data, setData] = useState<{ id: string; item: CheckpointData; previous?: CheckpointData }>()
    const cache = useRef(new Map<string, Promise<CheckpointData>>())
    useEffect(() => {
        let current = true
        const load = async () => {
            try {
                const list = await readItem(checkpointIndexSchema, query)
                if (!current) return
                if (list.executionId !== executionId) throw Error()
                setIndex(list)
                fail(false)
                if (model.live) indexPoll.schedule(load, 2000)
            } catch {
                if (current) {
                    setIndex(undefined)
                    fail(true)
                    cache.current.clear()
                    setData(undefined)
                }
            }
        }
        indexPoll.schedule(load)
        return () => {
            current = false
            indexPoll.cancel()
        }
    }, [query, model.live, revision, indexPoll])
    const marks = index?.marks ?? []
    const chosen = manual?.row === row.id && manual.at === time ? marks.findIndex((m) => m.id === manual.id) : -1
    const event = row.events[0]?.event
    const cursor =
        chosen >= 0
            ? chosen
            : checkpointAt(marks, time, event?.step, row.kind === 'agent' ? undefined : (row.end ?? row.start))
    const mark = marks[cursor]
    const previous = marks[cursor - 1]
    const [unavailable, missing] = useState<string>()
    useEffect(() => {
        if (!mark) return
        let current = true
        const get = (id: string) => {
            let pending = cache.current.get(id)
            if (!pending) {
                pending = readItem(checkpointDataSchema, { ...query, checkpointId: id }).then((snapshot) => {
                    if (snapshot.id !== id || snapshot.executionId !== executionId) throw Error()
                    return snapshot
                })
                cache.current.set(id, pending)
                const oldest = cache.current.keys().next().value
                if (cache.current.size > 6 && oldest) cache.current.delete(oldest)
            }
            return pending
        }
        missing(undefined)
        // A seek can cross many checkpoints in one gesture. Never render the old payload for a new cursor.
        snapshotPoll.schedule(() => {
            void Promise.all([get(mark.id), previous ? get(previous.id) : undefined])
                .then(([item, prior]) => {
                    if (current) setData({ id: item.id, item, previous: prior })
                })
                .catch(() => {
                    if (current) {
                        missing(mark.id)
                        cache.current.clear()
                        setData(undefined)
                    }
                })
        }, 30)
        return () => {
            current = false
            snapshotPoll.cancel()
        }
    }, [query, mark?.id, previous?.id, revision, snapshotPoll])

    function navigate(next?: CheckpointMark) {
        if (!next) return
        const at = model.replayable ? Math.max(model.origin, Math.min(next.at, model.last)) : undefined
        pick({ id: next.id, row: row.id, at })
        stepTo(row.id, at)
    }
    const lane = model.spans.get(executionId)
    const label = (i: number) => cp.step + ' ' + (marks[i]?.step ?? '#' + (i + 1))
    const error = (
        <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            {cp.denied}
            <Button variant="outline" size="sm" onClick={() => retry((n) => n + 1)}>
                {cp.retry}
            </Button>
        </div>
    )
    if (!marks.length)
        return (
            <div className="min-h-0 flex-1 overflow-auto px-4 py-2 text-xs text-muted-foreground">
                {failed ? error : index ? cp.missing : cp.loading}
                {(failed || index) && fallback}
            </div>
        )
    const visible = mark && data?.id === mark.id && data.previous?.id === previous?.id ? data : undefined
    const info = mark
        ? [index?.namespace, mark.id, new Date(mark.at).toLocaleTimeString()].filter(Boolean).join(' · ')
        : ''
    const view = visible ? { values: visible.item.values, before: visible.previous?.values, l } : undefined
    return (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="checkpoint-inspector">
            <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-1 border-b bg-muted/25 px-3 py-1 text-xs tabular-nums">
                <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    aria-label={cp.prev}
                    title={cp.prev}
                    disabled={cursor <= 0}
                    onClick={() => navigate(previous)}
                >
                    <ChevronLeft />
                </Button>
                <ChoiceSelect
                    label={l.eventKinds.checkpoint}
                    className="h-7 min-w-24 text-xs"
                    choices={marks.map((m, i) => ({ value: m.id, label: label(i) }))}
                    value={mark?.id ?? ''}
                    onChange={(id) => navigate(marks.find((m) => m.id === id))}
                />
                <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    aria-label={cp.next}
                    title={cp.next}
                    disabled={cursor === marks.length - 1}
                    onClick={() => navigate(marks[cursor + 1])}
                >
                    <ChevronRight />
                </Button>
                <span className="text-muted-foreground">
                    {cursor + 1}/{marks.length}
                </span>
                {mark && (
                    <span className="text-muted-foreground" title={cp.timestamp + ' · ' + info}>
                        · {seconds(Math.max(0, mark.at - model.origin))}
                    </span>
                )}
                <span className="ml-auto min-w-0 max-w-[36%] truncate" title={[lane?.name, info].join(' · ')}>
                    {lane?.name}
                </span>
                {mark && <CopyValue label={cp.checkpointId} value={mark.id} />}
            </div>
            <div
                className="min-h-0 flex-1 overflow-auto px-3 pb-1.5 text-sm"
                key={tab}
                data-testid="checkpoint-content"
                data-checkpoint-id={visible?.id}
            >
                {!mark ? (
                    <span className="text-xs text-muted-foreground">{cp.early}</span>
                ) : unavailable === mark.id ? (
                    error
                ) : !view ? (
                    <span className="text-xs text-muted-foreground">{cp.loading}</span>
                ) : (
                    <>
                        {(index?.truncated || visible?.item.truncated || visible?.previous?.truncated) && (
                            <p className="mb-1 text-xs text-amber-700 dark:text-amber-400">{cp.clipped}</p>
                        )}
                        {tab === 'snapshot' ? (
                            <StateTree {...view} prefs={statePrefs} />
                        ) : tab === 'messages' ? (
                            <MessageList {...view} prefs={messagePrefs} />
                        ) : (
                            <Comparison {...view} />
                        )}
                        <div className="mt-2 break-all text-xs text-muted-foreground">
                            {cp.safe} · {info}
                        </div>
                    </>
                )}
            </div>
        </div>
    )
}
