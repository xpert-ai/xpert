import React, { useEffect, useRef, useState } from 'react'
import {
    Activity,
    Bot,
    Check,
    ChevronDown,
    ChevronRight,
    ChevronUp,
    Database,
    PanelRight,
    Rows2,
    Search,
    Workflow,
    Wrench,
    X
} from '@/icons/hugeicons'
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from '@xpert-ai/shadcn-ui'
import { diagnostics, durationAt, phaseAt, seconds, type Span } from './trace-model'
import { TraceDetails, type TraceSelection } from './trace-details'

type Props = Omit<TraceSelection, 'row'> & {
    selected?: string
    choose: (id: string) => void
    close: () => void
    callsOpen: boolean
    onCallsOpenChange: (open: boolean) => void
    toggleDock?: () => void
    bottom: boolean
    size: number
    resize: (n: number) => void
}
const icons = {
    agent: Bot,
    node: Workflow,
    model: Activity,
    graph: Workflow,
    tool: Wrench,
    answer: Bot,
    checkpoint: Database
}
export function TraceActivity(props: Props) {
    const { model: m, l, selected, choose, time, bottom, close, resize, size } = props
    const [collapsed, fold] = useState(new Set<string>())
    const [filter, search] = useState('')
    const initialSize = useRef(45)
    const [analysis, analyze] = useState(false)
    const [limit, show] = useState(150)
    const match = filter.trim().toLocaleLowerCase()
    const hidden = new Set<string>()
    const rows = m.flat.filter(({ row }) => {
        if (match) return row.name.toLocaleLowerCase().includes(match)
        if (row.parent && (hidden.has(row.parent) || collapsed.has(row.parent))) {
            hidden.add(row.id)
            return false
        }
        return true
    })
    const active = selected ? m.spans.get(selected) : undefined
    const showCalls = props.callsOpen || !active
    const toggleLabel = showCalls ? l.collapseCalls : l.expandCalls
    const list = useRef<HTMLDivElement>(null)
    const item = useRef<HTMLButtonElement>(null)
    const drag = useRef<{ at: number; size: number }>()
    useEffect(() => {
        if (!active) return
        fold((old) => {
            const next = new Set(old)
            let id = active.parent
            const seen = new Set<string>()
            while (id && !seen.has(id)) {
                seen.add(id)
                next.delete(id)
                id = m.spans.get(id)?.parent
            }
            return next
        })
        show((n) => Math.max(n, m.flat.findIndex((n) => n.row === active) + 1))
    }, [selected])
    useEffect(() => {
        if (!showCalls || !list.current || !item.current) return
        // Do not let selection scroll the outer panel or the host workbench.
        const scroller = list.current
        const reveal = () => {
            if (!item.current) return
            const bounds = scroller.getBoundingClientRect()
            const row = item.current.getBoundingClientRect()
            if (row.top < bounds.top) scroller.scrollTop += row.top - bounds.top
            else if (row.bottom > bounds.bottom) scroller.scrollTop += row.bottom - bounds.bottom
        }
        const observer = new ResizeObserver(reveal)
        observer.observe(list.current)
        return () => observer.disconnect()
    }, [selected, limit, collapsed, match, showCalls])
    const summary = analysis ? diagnostics(m) : undefined
    return (
        <aside
            data-testid="trace-activity"
            role="region"
            aria-label={l.list}
            className={`trace-panel relative z-20 flex min-h-0 min-w-0 shrink-0 flex-col bg-card text-card-foreground ${bottom ? 'border-t' : 'border-l'}`}
            style={bottom ? { height: size + '%' } : { width: 'min(' + size + 'px, 54%)' }}
        >
            <div
                role="separator"
                tabIndex={0}
                aria-label={l.resize}
                aria-valuemin={bottom ? 25 : 308}
                aria-valuemax={bottom ? 72 : 800}
                aria-valuenow={size}
                aria-orientation={bottom ? 'horizontal' : 'vertical'}
                className={`absolute z-30 touch-none hover:bg-primary/25 focus-visible:bg-primary/30 ${bottom ? 'inset-x-0 -top-1 h-2 cursor-row-resize' : 'inset-y-0 -left-1 w-2 cursor-col-resize'}`}
                onPointerDown={(e) => {
                    drag.current = { at: bottom ? e.clientY : e.clientX, size }
                    e.currentTarget.setPointerCapture(e.pointerId)
                }}
                onLostPointerCapture={() => (drag.current = undefined)}
                onPointerMove={(e) => {
                    if (drag.current)
                        resize(
                            drag.current.size +
                                (drag.current.at - (bottom ? e.clientY : e.clientX)) *
                                    (bottom
                                        ? 100 / (e.currentTarget.parentElement?.parentElement?.clientHeight || 600)
                                        : 1)
                        )
                }}
                onKeyDown={(e) => {
                    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
                        e.preventDefault()
                        resize(size + (['ArrowLeft', 'ArrowUp'].includes(e.key) ? 1 : -1) * (bottom ? 4 : 24))
                    }
                }}
            />
            <header className="flex shrink-0 items-center gap-1 border-b px-3 py-1.5">
                <h3 className="mr-auto whitespace-nowrap text-sm font-semibold">
                    {l.list} <span className="font-normal text-muted-foreground">{m.flat.length}</span>
                </h3>
                <Button
                    variant={analysis ? 'secondary' : 'ghost'}
                    size="sm"
                    aria-pressed={analysis}
                    onClick={() => analyze(!analysis)}
                >
                    <Activity />
                    {l.diagnosis}
                </Button>
                {bottom && (
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        title={size >= 70 ? l.restoreSize : l.enlarge}
                        aria-label={size >= 70 ? l.restoreSize : l.enlarge}
                        onClick={() => {
                            if (size >= 70) resize(initialSize.current)
                            else {
                                initialSize.current = size
                                resize(72)
                            }
                        }}
                    >
                        {size >= 70 ? <ChevronDown /> : <ChevronUp />}
                    </Button>
                )}
                <Button
                    variant="ghost"
                    size="icon-sm"
                    className={props.toggleDock ? 'inline-flex' : 'hidden'}
                    title={bottom ? l.right : l.dock}
                    aria-label={bottom ? l.right : l.dock}
                    onClick={props.toggleDock}
                >
                    {bottom ? <PanelRight /> : <Rows2 />}
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={l.closePanel} onClick={close}>
                    <X />
                </Button>
            </header>
            <div className="trace-body flex min-h-0 flex-1 flex-col overflow-auto">
                {summary && (
                    <div className="flex max-h-28 shrink-0 flex-wrap gap-x-4 gap-y-1 overflow-auto border-b bg-muted/30 px-4 py-2 text-xs">
                        {(
                            [
                                [l.slowest, summary.slowest],
                                [l.latestBranch, summary.latest]
                            ] as const
                        ).map(
                            ([label, row]) =>
                                row && (
                                    <button
                                        className="max-w-full truncate hover:underline"
                                        title={row.name}
                                        key={label}
                                        onClick={() => choose(row.id)}
                                    >
                                        {label} · {row.name} {durationAt(row) != null && seconds(durationAt(row)!)}
                                    </button>
                                )
                        )}
                        {summary.models > 0 && (
                            <span>
                                {l.usage} {summary.usage}/{summary.models}{' '}
                                {summary.usage > 0 && ' · ' + summary.tokens + ' Tokens'}
                            </span>
                        )}
                        {summary.errors.map((row) => (
                            <button
                                key={row.id}
                                className="max-w-full truncate text-destructive hover:underline"
                                title={row.name}
                                onClick={() => choose(row.id)}
                            >
                                {l.error} · {row.name}
                            </button>
                        ))}
                        {!summary.errors.length && !summary.models && !summary.slowest && !summary.latest && (
                            <span>{l.none}</span>
                        )}
                    </div>
                )}
                <div className={`trace-columns flex min-w-0 flex-1 ${bottom ? 'flex-row' : 'flex-col'}`}>
                    <Collapsible
                        open={showCalls}
                        onOpenChange={props.onCallsOpenChange}
                        disabled={!active}
                        className={`trace-calls flex min-h-0 min-w-0 flex-col ${!active ? 'flex-1' : bottom ? 'w-[clamp(18rem,38%,46%)] border-r' : 'h-[46%] border-b'}`}
                    >
                        <div className="flex shrink-0 items-center gap-2 px-2 py-1">
                            <CollapsibleTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    aria-label={toggleLabel}
                                    title={toggleLabel}
                                    className="trace-calls-toggle shrink-0 gap-1.5 px-2 text-sm font-semibold"
                                >
                                    {showCalls ? <ChevronDown /> : <ChevronRight />}
                                    <span>{l.calls}</span>
                                </Button>
                            </CollapsibleTrigger>
                            {showCalls && (
                                <label className="ml-auto flex min-w-0 max-w-44 items-center gap-1 rounded-md bg-muted/50 px-2 py-1">
                                    <Search className="size-3.5 shrink-0 text-muted-foreground" />
                                    <input
                                        className="min-w-0 bg-transparent text-xs outline-none"
                                        placeholder={l.query}
                                        aria-label={l.query}
                                        value={filter}
                                        onChange={(e) => search(e.target.value)}
                                    />
                                </label>
                            )}
                        </div>
                        <CollapsibleContent className="min-h-0 flex-1">
                            <div
                                ref={list}
                                className="h-full overflow-auto px-2 pb-2"
                                onScroll={(e) => {
                                    const t = e.currentTarget
                                    if (t.scrollHeight - t.scrollTop - t.clientHeight < 80) show((n) => n + 100)
                                }}
                            >
                                {rows.slice(0, limit).map(({ row, depth }) => {
                                    const Icon = icons[row.kind],
                                        expanded = !collapsed.has(row.id),
                                        status = phaseAt(row, time),
                                        duration = durationAt(row, time)
                                    return (
                                        <div
                                            data-trace-row={row.id}
                                            key={row.id}
                                            className={`flex items-center rounded-md text-sm ${row.id === selected ? 'bg-primary/10 text-primary' : 'hover:bg-muted'}`}
                                            style={{
                                                paddingLeft: match ? 0 : `min(${Math.min(7, depth) * 12}px, 16%)`
                                            }}
                                        >
                                            {m.byParent.has(row.id) && !match ? (
                                                <button
                                                    className="grid size-6 shrink-0 place-items-center"
                                                    aria-label={expanded ? l.collapse : l.expand}
                                                    aria-expanded={expanded}
                                                    onClick={() =>
                                                        fold((old) => {
                                                            const next = new Set(old)
                                                            if (expanded) next.add(row.id)
                                                            else next.delete(row.id)
                                                            return next
                                                        })
                                                    }
                                                >
                                                    {expanded ? (
                                                        <ChevronDown className="size-4" />
                                                    ) : (
                                                        <ChevronRight className="size-4" />
                                                    )}
                                                </button>
                                            ) : (
                                                <span className="w-6 shrink-0" />
                                            )}
                                            <button
                                                type="button"
                                                ref={selected === row.id ? item : undefined}
                                                aria-pressed={selected === row.id}
                                                title={row.name + ' · ' + l[status]}
                                                className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 pr-2 text-left"
                                                onClick={() => choose(row.id)}
                                            >
                                                <Icon className="size-4 shrink-0" />
                                                <span
                                                    className={`min-w-0 flex-1 ${selected === row.id ? 'line-clamp-2 break-all py-0.5' : 'truncate'}`}
                                                >
                                                    {row.name}
                                                </span>
                                                {status === 'error' ? (
                                                    <X aria-label={l.error} className="size-4 text-destructive" />
                                                ) : status === 'success' ? (
                                                    <Check aria-label={l.success} className="size-4 text-emerald-600" />
                                                ) : (
                                                    <span
                                                        className={`text-xs ${status === 'running' ? 'text-primary' : 'text-muted-foreground'}`}
                                                    >
                                                        {l[status]}
                                                    </span>
                                                )}
                                                {duration != null && (
                                                    <span className="min-w-12 text-right text-xs tabular-nums text-muted-foreground">
                                                        {seconds(duration)}
                                                    </span>
                                                )}
                                            </button>
                                        </div>
                                    )
                                })}
                                {!rows.length && <p className="p-3 text-xs text-muted-foreground">{l.empty}</p>}
                            </div>
                        </CollapsibleContent>
                    </Collapsible>
                    {active && <TraceDetails {...props} row={active} />}
                </div>
            </div>
        </aside>
    )
}
