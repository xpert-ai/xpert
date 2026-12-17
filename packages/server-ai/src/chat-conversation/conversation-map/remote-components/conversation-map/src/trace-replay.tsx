import React, { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Play, Pause } from '@/icons/hugeicons'
import { Button } from '@xpert-ai/shadcn-ui'
import { seconds, type TraceModel } from './trace-model'
import type { TraceLabels } from './trace-labels'
import { ChoiceSelect } from './view-controls'

const playbackRates = [0.5, 1, 2, 4, 8].map((rate) => ({ value: String(rate), label: `${rate}×` }))

export function TraceReplay({
    model: m,
    time,
    seek,
    playing,
    setPlaying,
    startRequested,
    consumeStart,
    l
}: {
    model: TraceModel
    time?: number
    seek: (at?: number) => void
    playing: boolean
    setPlaying: (playing: boolean) => void
    startRequested: boolean
    consumeStart: () => void
    l: TraceLabels
}) {
    const [rate, setRate] = useState(1)
    const current = time ?? m.last
    const span = m.last - m.origin
    useEffect(() => {
        if (!startRequested || !m.replayable) return
        consumeStart()
        seek(m.origin)
        setPlaying(true)
    }, [startRequested, m.replayable, m.origin])
    useEffect(() => {
        if (!playing) return
        if (time === undefined || !m.replayable) {
            setPlaying(false)
            return
        }
        const start = performance.now()
        const tick = setInterval(() => {
            const next = current + (performance.now() - start) * rate
            seek(Math.min(m.last, next))
            if (next >= m.last) setPlaying(false)
        }, 50)
        return () => clearInterval(tick)
    }, [playing, current, m.last, rate, m.replayable, time])
    function jump(at?: number) {
        setPlaying(false)
        seek(at)
    }
    const prev = [...m.times].reverse().find((t) => t < current)
    const next = m.times.find((t) => t > current)
    const markers = m.events.filter(
        (e) =>
            e.executionId &&
            (e.phase === 'error' || e.phase === 'waiting' || e.phase === 'cancelled' || e.kind === 'checkpoint')
    )
    if (!m.replayable) return null
    return (
        <div
            className="trace-replay flex min-w-0 shrink-0 flex-wrap items-center gap-1.5 border-t bg-background px-3 py-2 tabular-nums sm:gap-3"
            data-testid="trace-replay"
        >
            <Button
                variant="outline"
                size="icon-sm"
                aria-label={l.prev}
                disabled={prev === undefined}
                onClick={() => jump(prev)}
            >
                <ChevronLeft />
            </Button>
            <Button
                className="rounded-full"
                size="icon"
                aria-label={playing ? l.pause : l.play}
                onClick={() => {
                    if (!playing) seek(current >= m.last ? m.origin : current)
                    setPlaying(!playing)
                }}
            >
                {playing ? <Pause /> : <Play />}
            </Button>
            <Button
                variant="outline"
                size="icon-sm"
                aria-label={l.next}
                disabled={next === undefined}
                onClick={() => jump(next)}
            >
                <ChevronRight />
            </Button>
            <span className="whitespace-nowrap text-xs font-medium sm:text-sm">
                {seconds(current - m.origin)}
                <span className="hidden text-muted-foreground sm:inline"> / {seconds(span)}</span>
            </span>
            <div className="trace-track relative mx-1 flex h-7 min-w-8 flex-1 items-center">
                <input
                    type="range"
                    aria-label={l.playback}
                    min={0}
                    max={span}
                    step={1}
                    value={current - m.origin}
                    onChange={(e) => jump(m.origin + Number(e.target.value))}
                    className="h-1 w-full min-w-0 cursor-pointer accent-primary"
                />
                <div className="pointer-events-none absolute inset-x-2 inset-y-0">
                    {markers.slice(-100).map((e, index) => (
                        <button
                            key={index}
                            title={e.name + ' · ' + seconds(e.at - m.origin)}
                            aria-label={e.name + ' · ' + seconds(e.at - m.origin)}
                            className={`pointer-events-auto absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-background ${e.phase === 'error' ? 'bg-destructive' : 'bg-primary'}`}
                            style={{ left: (100 * (e.at - m.origin)) / span + '%' }}
                            onClick={() => jump(e.at)}
                        />
                    ))}
                </div>
            </div>
            <ChoiceSelect
                label={l.rate}
                className="ml-auto w-20 shrink-0"
                value={String(rate)}
                choices={playbackRates}
                onChange={(value) => setRate(Number(value))}
            />
            {time != null && (
                <Button variant="outline" size="sm" onClick={() => jump()}>
                    {m.live ? l.stopReplay : l.latest}
                </Button>
            )}
        </div>
    )
}
