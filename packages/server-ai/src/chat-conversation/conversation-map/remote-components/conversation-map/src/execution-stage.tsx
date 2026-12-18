import React, { useMemo, useState } from 'react'
import type { TrailGraph } from '@xpert-ai/contracts'
import { Button } from '@xpert-ai/shadcn-ui'
import { traceLabels } from './trace-labels'
import { executionModel, seconds, type TracePage } from './trace-model'
import { ExecutionCanvas } from './execution-canvas'
import { TraceReplay } from './trace-replay'
import { TraceActivity } from './trace-activity'
import type { TurnIntent } from './turn-summary'
import type { Prefs } from './bridge'

export function ExecutionStage({
    intent,
    visible,
    graph,
    page,
    projectId,
    locale,
    prefs,
    update,
    panel,
    open,
    close,
    locate
}: {
    visible: boolean
    intent: React.MutableRefObject<TurnIntent | undefined>
    graph: TrailGraph
    page: TracePage
    projectId?: string | null
    locale: string
    prefs: Prefs
    update: (patch: Partial<Prefs>) => void
    panel: boolean
    open: () => void
    close: () => void
    locate: () => void
}) {
    const l = useMemo(() => traceLabels(locale), [locale])
    const model = useMemo(() => executionModel(graph, page, l.main, l.unknownAgent), [graph, page, l])
    const [playing, setPlaying] = useState(false)
    React.useEffect(() => {
        if (!visible) setPlaying(false)
    }, [visible])
    const [selected, select] = useState<string>()
    const [replay, setReplay] = useState<{ time: number; cursor: number }>()
    const time = page.access && model.replayable ? replay?.time : undefined
    const [height, setHeight] = useState(45),
        [width, setWidth] = useState(418)
    const [collapsed, setCollapsed] = useState(new Set<string>())
    const collaboration = prefs.trailPresentation === 'collaboration'
    const stage = React.useRef<HTMLDivElement>(null)
    const [narrow, setNarrow] = useState(false)
    React.useLayoutEffect(() => {
        const frame = stage.current
        if (!frame) return
        const measure = () => setNarrow(frame.clientWidth < 640)
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(frame)
        return () => observer.disconnect()
    }, [])
    const bottom = narrow || prefs.trailPanel === 'debug' || (collaboration && prefs.trailPanel !== 'right')
    const choose = (id: string) => {
        select(id)
        open()
        setCollapsed((old) => {
            const next = new Set(old)
            let item = model.spans.get(id)
            const seen = new Set<string>()
            while (item?.parent && !seen.has(item.parent)) {
                seen.add(item.parent)
                next.delete(item.parent)
                item = model.spans.get(item.parent)
            }
            return next
        })
    }
    const seek = (at?: number) => {
        if (at == null) {
            setReplay(undefined)
            return
        }
        setReplay((old) => ({ time: at, cursor: old?.cursor ?? page.cursor }))
    }
    const cursor =
        time == null
            ? undefined
            : model.flat
                  .filter(({ row }) => row.start != null && row.start <= time)
                  .sort((a, b) => b.row.start! - a.row.start!)[0]?.row.id
    const active = (selected && model.spans.has(selected) ? selected : cursor) ?? model.root
    const scope = {
        projectId: projectId ?? null,
        conversationId: graph.conversationId,
        threadId: graph.threadId!,
        messageId: graph.messageId!
    }
    // Navigation intent lives in this view instance only. Never persist autoplay in a shared URL.
    const pending = intent.current
    const action =
        pending &&
        pending.conversationId === graph.conversationId &&
        pending.threadId === graph.threadId &&
        pending.messageId === graph.messageId
            ? pending.action
            : undefined
    React.useEffect(() => {
        if (action !== 'error') return
        const failed = model.flat.find(({ row }) => row.status === 'error' && row.kind !== 'agent')?.row
        if (!failed && (!page.access || page.more)) return
        const target = failed ?? model.flat.find(({ row }) => row.status === 'error')?.row
        if (target) choose(target.id)
        intent.current = undefined
    }, [action, model, page.access, page.more])
    const replayBar = (
        <TraceReplay
            model={model}
            time={time}
            seek={seek}
            l={l}
            playing={playing}
            setPlaying={setPlaying}
            startRequested={visible && action === 'replay' && page.access && !page.more}
            consumeStart={() => {
                intent.current = undefined
            }}
        />
    )
    const recorded = !!page.events.length
    return (
        <div
            className={`relative flex min-h-0 min-w-0 flex-1 overflow-hidden ${bottom ? 'flex-col' : ''}`}
            data-testid="execution-stage"
            ref={stage}
            data-stacked={bottom}
        >
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <ExecutionCanvas
                    model={model}
                    time={time}
                    l={l}
                    collaboration={collaboration}
                    switchMode={(collaboration) =>
                        update({ trailPresentation: collaboration ? 'collaboration' : 'tree' })
                    }
                    selected={active}
                    select={choose}
                    collapsed={collapsed}
                    fold={(id) =>
                        setCollapsed((old) => {
                            const next = new Set(old)
                            if (next.has(id)) next.delete(id)
                            else next.add(id)
                            return next
                        })
                    }
                    status={
                        <>
                            {page.gap && <span className="text-destructive">{l.gap}</span>}
                            {time != null ? (
                                <>
                                    <span className="text-primary">
                                        {l.playback} · {seconds(time - model.origin)}
                                    </span>
                                    {replay && page.cursor > replay.cursor && (
                                        <Button variant="ghost" size="sm" onClick={() => seek()}>
                                            {l.updated} +{page.cursor - replay.cursor}
                                        </Button>
                                    )}
                                </>
                            ) : (
                                <>
                                    {graph.live && (
                                        <span className="size-2 rounded-full bg-primary motion-safe:animate-pulse" />
                                    )}
                                    {page.unavailable
                                        ? l.unavailable
                                        : graph.live
                                          ? recorded
                                              ? l.live
                                              : l.snapshot
                                          : recorded
                                            ? l.recorded
                                            : graph.coverage.includes('historical')
                                              ? l.historical
                                              : l.unrecorded}
                                </>
                            )}
                        </>
                    }
                />
                {replayBar}
            </div>
            {panel && (
                <TraceActivity
                    callsOpen={!prefs.trailCallsCollapsed}
                    onCallsOpenChange={(open) => update({ trailCallsCollapsed: !open })}
                    bottom={bottom}
                    model={model}
                    l={l}
                    selected={active}
                    choose={choose}
                    time={time}
                    close={close}
                    seek={seek}
                    toggleDock={narrow ? undefined : () => update({ trailPanel: bottom ? 'right' : 'debug' })}
                    size={bottom ? height : width}
                    resize={(n) =>
                        bottom ? setHeight(Math.max(25, Math.min(72, n))) : setWidth(Math.max(308, Math.min(800, n)))
                    }
                    inspect={page.access}
                    stepTo={(id, at) => {
                        setPlaying(false)
                        select(id)
                        if (at != null) seek(at)
                    }}
                    scope={scope}
                    locate={locate}
                />
            )}
        </div>
    )
}
