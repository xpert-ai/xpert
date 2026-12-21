import { Button, Card, CardContent } from '@xpert-ai/shadcn-ui'
import { Clock3 } from '@/icons/hugeicons'
import { attemptState, elapsed, fmt, interval, ratio, seconds, stageData, type Copy } from './cycle-metrics'
import { LinkButton } from './metrics-ui'

type Stage = ReturnType<typeof stageData>['stages'][number]
type Time = NonNullable<ReturnType<typeof interval>>
const failed =
    'bg-warning/70 [background-image:repeating-linear-gradient(125deg,transparent_0_0.25rem,var(--background)_0.25rem_0.375rem)]'
function band(time: Time, scale: Time) {
    const pct = (v: number) => Math.max(0, Math.min(100, (100 * (v - scale.start)) / scale.ms))
    return { left: pct(time.start) + '%', width: pct(time.end) - pct(time.start) + '%' }
}
function axis(ms: number, copy: Copy) {
    const step =
        [1000, 5000, 10000, 30000, 60000, 120000, 300000, 600000, 1800000, 3600000].find((n) => ms / n <= 6) ??
        Math.ceil(ms / 5)
    const marks = [{ value: 0, text: '0' }]
    for (let n = step; n < ms * 0.92; n += step)
        marks.push({ value: n, text: n % 60000 === 0 ? n / 60000 + copy.t.unitMinute : seconds(n, copy) })
    return [
        ...marks,
        {
            value: ms,
            text: Math.floor(Math.round(ms / 1000) / 60) + ':' + String(Math.round(ms / 1000) % 60).padStart(2, '0')
        }
    ]
}
function Segments({ stage, scale }: { stage: Stage; scale: Time }) {
    if (!stage.span) return null
    if (stage.rows.every((a) => attemptState(a) === 'succeeded'))
        return <span className="absolute inset-y-0 min-w-px rounded-sm bg-primary/85" style={band(stage.span, scale)} />
    return (
        <>
            {stage.gap && <span className="absolute inset-y-0 bg-muted-foreground/25" style={band(stage.gap, scale)} />}
            {stage.rows.map((row) => {
                const time = interval(row.startedAt, row.completedAt)
                return (
                    time && (
                        <span
                            key={row.id}
                            className={
                                'absolute inset-y-0 min-w-px rounded-sm ' +
                                (attemptState(row) === 'failed'
                                    ? failed
                                    : attemptState(row) === 'succeeded'
                                      ? 'bg-primary/85'
                                      : 'border border-dashed border-muted-foreground')
                            }
                            style={band(time, scale)}
                        />
                    )
                )
            })}
        </>
    )
}
export function Waterfall({
    stages,
    scale,
    copy,
    inspect
}: {
    stages: Stage[]
    scale: Time | null
    copy: Copy
    inspect: (stage?: string) => void
}) {
    const { t } = copy
    const ticks = scale?.ms ? axis(scale.ms, copy) : []
    const longest = stages.filter((row) => row.span).sort((a, b) => b.span!.ms - a.span!.ms)[0]
    const grid =
        'grid w-full grid-cols-[4.75rem_minmax(0,1fr)_4.75rem] items-center gap-1 sm:grid-cols-[7rem_1fr_7rem] sm:gap-3 text-left text-xs'
    return (
        <Card className="mt-6 compact:mt-4 compact:[--card-spacing:--spacing(3)]">
            <CardContent>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold" title={t.stageScope}>
                        {t.stageDurations}
                    </h3>
                    <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                        {[
                            [t.successful, 'bg-primary/85'],
                            [t.failedTry, failed],
                            [t.retryGap, 'bg-muted-foreground/25']
                        ].map(([label, color]) => (
                            <span key={label} className="flex items-center gap-1.5">
                                <i className={'size-2.5 rounded-sm ' + color} />
                                {label}
                            </span>
                        ))}
                    </div>
                </div>
                {!scale?.ms || !longest ? (
                    <p className="py-4 text-sm text-muted-foreground">{t.emptyCycle}</p>
                ) : (
                    <>
                        <div className="overflow-x-auto">
                            <div className="min-w-0">
                                <div className={grid + ' h-7 text-muted-foreground'}>
                                    <span>{t.stageSpan}</span>
                                    <div className="relative h-4">
                                        {ticks.map((m) => (
                                            <span
                                                key={m.value}
                                                className={
                                                    'absolute -translate-x-1/2 whitespace-nowrap text-xs ' +
                                                    (m.value > 0 && m.value < scale.ms ? 'hidden sm:block' : '')
                                                }
                                                style={{ left: (m.value / scale.ms) * 100 + '%' }}
                                            >
                                                {m.text}
                                            </span>
                                        ))}
                                    </div>
                                    <span className="text-right">{t.span}</span>
                                </div>
                                {stages.map((s, i) => (
                                    <Button
                                        variant="ghost"
                                        type="button"
                                        key={s.key}
                                        className={
                                            grid +
                                            ' h-auto min-h-10 compact:min-h-9 px-0 whitespace-normal hover:bg-primary/5 focus-visible:outline-offset-[-2px]'
                                        }
                                        onClick={() => inspect(s.key)}
                                    >
                                        <span className="flex items-center gap-2 font-medium">
                                            <span className="hidden text-xs tabular-nums text-muted-foreground sm:inline">
                                                {String(i + 1).padStart(2, '0')}
                                            </span>
                                            <span className="line-clamp-2" title={s.label}>
                                                {s.label}
                                            </span>
                                        </span>
                                        <span className="relative block h-5">
                                            {ticks.map((m) => (
                                                <span
                                                    key={m.value}
                                                    className="absolute -inset-y-2.5 border-l border-dashed"
                                                    style={{ left: (m.value / scale.ms) * 100 + '%' }}
                                                />
                                            ))}
                                            <Segments stage={s} scale={scale} />
                                        </span>
                                        <span className="text-right font-semibold tabular-nums">
                                            {elapsed(s.span?.ms, copy)}
                                        </span>
                                    </Button>
                                ))}
                            </div>
                        </div>
                        {longest.span && longest.span.ms <= scale.ms && (
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/[.06] px-3 py-3 text-xs">
                                <span className="inline-flex items-center gap-2 leading-5">
                                    <Clock3 className="size-4 shrink-0 text-primary" />
                                    <span>
                                        {fmt(t.shareHint, {
                                            stage: longest.label,
                                            ratio: ratio(longest.span.ms / scale.ms, copy)
                                        })}{' '}
                                        {longest.gap && fmt(t.retryGapHint, { gap: seconds(longest.gap.ms, copy) })}
                                    </span>
                                </span>
                                <LinkButton onClick={() => inspect(longest.key)}>
                                    {fmt(t.openAttempts, { count: longest.rows.length })}
                                </LinkButton>
                            </div>
                        )}
                    </>
                )}
            </CardContent>
        </Card>
    )
}
