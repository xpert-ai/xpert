import { CheckpointInspector } from './checkpoint-inspector'
import React, { useEffect, useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import { ArrowUpRight, Copy, Check } from '@/icons/hugeicons'
import { tracePageSchema, type TraceQuery } from '../../../../../xpert-agent-execution/trace/trace.schema'
import { readItem } from './use-trail'
import { usePanePoll } from './pane-poll'
import { durationAt, eventsAt, phaseAt, seconds, type Span, type TraceEvent, type TraceModel } from './trace-model'
import type { TraceLabels } from './trace-labels'

export type TraceSelection = {
    model: TraceModel
    row: Span
    l: TraceLabels
    time?: number
    scope: Pick<TraceQuery, 'threadId' | 'conversationId' | 'messageId' | 'projectId'>
    inspect: boolean
    stepTo: (row: string, at?: number) => void
    locate: () => void
    seek: (at?: number) => void
}
type Tab = 'detail' | 'state' | 'events' | 'snapshot' | 'messages'
export function TraceDetails(props: TraceSelection) {
    const { model, row, l, time, scope, locate, seek, inspect } = props
    const detailPoll = usePanePoll()
    const [tab, setTab] = useState<Tab>('detail')
    const [copied, setCopied] = useState(false)
    const [failed, setFailed] = useState(false)
    const [details, setDetails] = useState<{ key: string; events: TraceEvent[] }>()
    const visible = row.events.filter((r) => time == null || r.event.at <= time)
    const events = tab === 'events' ? eventsAt(model, row, time) : []
    const indices = visible
        .filter((r) => r.event.phase !== 'first')
        .slice(-2)
        .map((r) => r.index)
    if (tab === 'state' && row.kind === 'checkpoint' && visible.length) {
        const origin = model.events.findIndex(
            (e) => e.kind === 'graph' && e.phase === 'start' && e.segment === visible[0].event.segment
        )
        if (origin >= 0) indices.unshift(origin)
    }
    const key = JSON.stringify([scope, row.id, indices, tab])
    const records = details?.key === key ? details.events : []
    useEffect(() => {
        let current = true
        setFailed(false)
        setCopied(false)
        setDetails(undefined)
        if (!indices.length || (tab !== 'detail' && tab !== 'state')) return
        detailPoll.schedule(() => {
            void readItem(tracePageSchema, {
                operation: tab === 'state' ? 'traceStateDiff' : 'traceDetail',
                ...scope,
                indices
            })
                .then((result) => {
                    if (!current) return
                    if (
                        !result.access ||
                        result.gap ||
                        result.events.some(
                            (e, i) => e.id !== model.events[indices[i]]?.id || e.at !== model.events[indices[i]]?.at
                        )
                    ) {
                        setFailed(true)
                        return
                    }
                    setDetails({ key, events: result.events })
                })
                .catch(() => {
                    if (current) setFailed(true)
                })
        })
        return () => {
            current = false
            detailPoll.cancel()
        }
    }, [key, detailPoll])
    const start = records.find((e) => e.phase === 'start')?.facts
    const end = records.find((e) => e.phase !== 'start')?.facts
    const fields = [...new Set([...Object.keys(start ?? {}), ...Object.keys(end ?? {})])]
    const status = phaseAt(row, time)
    const recorded = visible[0]?.event
    const last = visible.at(-1)?.event
    const duration = durationAt(row, time)
    const data = [
        [l.sourceAgent, row.parent && model.spans.get(row.parent)?.name],
        [l.callId, recorded?.id ?? row.step?.toolCallId ?? row.id],
        [l.start, row.start != null && seconds(row.start - model.origin)],
        [l.duration, duration != null && seconds(duration)],
        [l.stepNo, recorded?.step?.toString()],
        [l.subgraph, recorded?.namespace],
        [l.triggers, recorded?.triggers?.join(', ')],
        [l.segment, recorded?.segment],
        [
            l.first,
            row.first != null &&
                row.start != null &&
                (time == null || row.first <= time) &&
                seconds(row.first - row.start)
        ],
        ['Tokens', last?.tokens?.toString()],
        [l.error, last?.error],
        [l.input, status !== 'pending' && (row.step?.input ?? (start && JSON.stringify(start)))],
        [
            l.output,
            (time == null || status === 'success' || status === 'error') &&
                (row.step?.output ?? row.step?.preview ?? row.outcome ?? (end && JSON.stringify(end)))
        ]
    ].filter((pair) => !!pair[1])
    const legacy = (
        <div className="min-h-0 flex-1 overflow-auto px-4 py-2 text-sm" key={row.id + ':' + tab}>
            {failed && (
                <p role="status" className="text-xs text-muted-foreground">
                    {l.unavailable}
                </p>
            )}
            {tab === 'detail' && (
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
                    {data.map(([label, value]) => (
                        <React.Fragment key={String(label)}>
                            <dt className="text-muted-foreground">{label}</dt>
                            <dd className="whitespace-pre-wrap break-all font-mono text-xs leading-5">{value}</dd>
                        </React.Fragment>
                    ))}
                </dl>
            )}
            {tab === 'state' &&
                (fields.length && end ? (
                    <>
                        <table className="w-full table-fixed text-left text-sm">
                            <thead className="bg-muted/70 text-muted-foreground">
                                <tr>
                                    {[l.key, l.before, l.after].map((header) => (
                                        <th key={header} className="p-2 font-medium">
                                            {header}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {fields.map((field) => {
                                    const before = start?.[field],
                                        after = end[field]
                                    const changed = after !== undefined && after !== before
                                    return (
                                        <tr key={field} className="border-b font-mono">
                                            <td className="break-all p-2">{field}</td>
                                            <td className="break-all p-2">{String(before ?? '—')}</td>
                                            <td
                                                className={`break-all p-2 ${changed ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : ''}`}
                                            >
                                                {changed && before == null ? '+ ' : ''}
                                                {String(after ?? '—')}
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                        <p className="mt-2 text-xs text-muted-foreground">{l.partial}</p>
                    </>
                ) : (
                    <p className="text-muted-foreground">{indices.length && !details && !failed ? '…' : l.noDiff}</p>
                ))}
            {tab === 'events' &&
                (events.length ? (
                    events.map(({ event: e, index }) => (
                        <button
                            key={index}
                            className="flex w-full min-w-0 items-center gap-2 border-b py-2 text-left hover:bg-muted"
                            onClick={() => seek(e.at)}
                        >
                            <span className="min-w-12 shrink-0 tabular-nums text-muted-foreground">
                                {seconds(e.at - model.origin)}
                            </span>
                            <span className="shrink-0">
                                {l.eventKinds[e.kind]} · {l.phases[e.phase]}
                            </span>
                            {row.kind === 'agent' && (
                                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={e.name}>
                                    {e.name}
                                </span>
                            )}
                            {e.error && (
                                <span className="min-w-0 truncate text-destructive" title={e.error}>
                                    {e.error}
                                </span>
                            )}
                        </button>
                    ))
                ) : (
                    <span className="text-muted-foreground">{model.events.length ? l.noEvents : l.unrecorded}</span>
                ))}
        </div>
    )
    return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="trace-details">
            <div className="flex items-center gap-2 px-4 pt-2">
                <h3 className="min-w-0 flex-1 truncate text-base font-semibold" title={row.name}>
                    {row.name}
                </h3>
                <span className={status === 'error' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                    {l[status]}
                </span>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={l.copy}
                    title={l.copy}
                    onClick={async () => {
                        try {
                            await navigator.clipboard.writeText(JSON.stringify(Object.fromEntries(data), null, 2))
                            setCopied(true)
                        } catch {
                            setCopied(false)
                        }
                    }}
                >
                    {copied ? <Check /> : <Copy />}
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={l.source} title={l.source} onClick={locate}>
                    <ArrowUpRight />
                </Button>
            </div>
            <div className="flex min-w-0 shrink-0 items-center gap-0.5 overflow-x-auto border-b px-2">
                {(['detail', 'snapshot', 'messages', 'state', 'events'] as const).map((k) => (
                    <Button
                        key={k}
                        variant="ghost"
                        size="sm"
                        aria-pressed={tab === k}
                        className="h-8 shrink-0 rounded-none border-b-2 border-transparent px-2 text-xs text-muted-foreground aria-pressed:border-foreground aria-pressed:font-semibold aria-pressed:text-foreground"
                        onClick={() => setTab(k)}
                    >
                        {k === 'snapshot' ? l.cp.state : k === 'messages' ? l.cp.messages : l[k]}
                        {k === 'events' && events.length > 0 && (
                            <span aria-hidden className="text-xs tabular-nums text-muted-foreground">
                                {events.length}
                            </span>
                        )}
                    </Button>
                ))}
            </div>
            {tab === 'snapshot' || tab === 'messages' || tab === 'state' ? (
                inspect ? (
                    <CheckpointInspector
                        {...props}
                        key={JSON.stringify([scope, row.lane])}
                        tab={tab}
                        fallback={
                            tab === 'state' ? (
                                <>
                                    <p className="mt-2">{l.cp.recorded}</p>
                                    {legacy}
                                </>
                            ) : undefined
                        }
                    />
                ) : (
                    <p className="p-4 text-xs text-muted-foreground">{l.cp.denied}</p>
                )
            ) : (
                legacy
            )}
        </div>
    )
}
