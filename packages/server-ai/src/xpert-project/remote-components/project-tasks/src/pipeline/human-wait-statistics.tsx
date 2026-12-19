import type { PipelineHumanWaitStatistics } from '@xpert-ai/contracts'
import { CircleCheck, Clock3, Hourglass, Users } from '@/icons/hugeicons'
import { fmt, type Copy } from './cycle-metrics'
import { humanWaitSummary, waitDuration } from './wait-metrics'
import { WaitBars, WaitCard, WaitNote } from './wait-ui'

export function PipelineHumanWaitMetrics({ data, locale, t }: { data?: PipelineHumanWaitStatistics } & Copy) {
    if (!data) return null
    const copy = { locale, t }
    const { coverage, observedNodeMs, observedUnionMs } = data
    const { observed, empty, overlap, incomplete } = humanWaitSummary(data)
    const number = new Intl.NumberFormat(locale)
    let caption = t.humanWaitUnknown
    if (empty) caption = t.humanWaitEmpty
    else if (overlap) caption = fmt(t.humanWaitOverlap, { duration: waitDuration(overlap, copy) })
    else if (observed && data.intervals) caption = t.humanWaitSeparate
    const Icon = empty ? CircleCheck : observed ? Clock3 : Hourglass
    return (
        <WaitCard
            icon={<Users />}
            title={t.humanWaitStatistics}
            scope={t.humanWaitScope}
            help={fmt(t.waitScope, { title: t.humanWaitStatistics })}
            pending={data.ongoing}
            pendingLabel={coverage.currentUntrackedNodes ? t.humanWaitTracked : t.humanWaitOngoing}
            footer={
                <>
                    <span>
                        {t.humanWaitIntervals}{' '}
                        <strong className="ml-1 font-medium text-foreground">{number.format(data.intervals)}</strong>
                    </span>
                    <span>
                        {t.humanWaitCensored}{' '}
                        <strong className="ml-1 font-medium text-foreground">{number.format(data.censored)}</strong>
                    </span>
                    <span className="sm:ml-auto">
                        {t.humanWaitWindow}{' '}
                        <strong className="ml-1 font-medium text-foreground">
                            {waitDuration(coverage.observedWindowMs, copy)}
                        </strong>
                    </span>
                    {incomplete && (
                        <span className="w-full">
                            <WaitNote warning>
                                {t.humanWaitIncomplete}
                                {coverage.currentUntrackedNodes > 0 &&
                                    ' ' + t.humanWaitUntracked + ' ' + number.format(coverage.currentUntrackedNodes)}
                            </WaitNote>
                        </span>
                    )}
                </>
            }
        >
            <div className="flex items-center gap-3 rounded-lg bg-muted/50 p-4 compact:p-3">
                <Icon className={'size-6 shrink-0 ' + (empty ? 'text-success' : 'text-primary')} aria-hidden />
                <div className="min-w-0">
                    <p className="text-sm font-medium">{caption}</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{t.humanWaitHint}</p>
                </div>
            </div>
            <WaitBars
                copy={copy}
                series={[
                    { label: t.humanWaitTotal, ms: observed ? observedNodeMs : null },
                    { label: t.humanWaitUnion, ms: observed ? observedUnionMs : null }
                ]}
            />
        </WaitCard>
    )
}
