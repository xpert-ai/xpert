import { Button } from '@xpert-ai/shadcn-ui'
import { CircleHelp } from 'lucide-react'
import type { ExecutionObservationRecord, ExecutionObservationSegment } from '@xpert-ai/contracts'
import { useI18n } from './i18n'
import { executionKind, inViewport, packExecutions, position, type TimelineViewport } from './timeline-layout'
import { statusClass } from './timeline-status'
import { assessmentFor, needsVerification, unverifiedPattern } from './unverified-status'

export function TimeGrid({ view }: { view: TimelineViewport }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {view.ticks.map((tick) => (
        <span
          key={tick}
          className="absolute inset-y-0 border-l border-dashed border-border/70"
          style={{ left: `${position(tick, view)}%` }}
        />
      ))}
      {view.asOf >= view.from && view.asOf <= view.to && (
        <span
          className="absolute inset-y-0 z-10 border-l border-dashed border-primary"
          style={{ left: `${position(view.asOf, view)}%` }}
        />
      )}
    </div>
  )
}
export function SummaryTrack({
  view,
  name,
  overlap,
  select,
  unverified = true
}: {
  view: TimelineViewport
  name: string
  overlap: ExecutionObservationSegment[]
  select: (range: ExecutionObservationSegment) => void
  unverified?: boolean
}) {
  const { t, date } = useI18n()
  return (
    <>
      <TimeGrid view={view} />
      {overlap
        .filter(
          (range) =>
            (range.displayStatuses || !unverified) && inViewport(Date.parse(range.start), Date.parse(range.end), view)
        )
        .map((range) => {
          const left = position(Date.parse(range.start), view),
            width = position(Date.parse(range.end), view) - left
          const breakdown = Object.entries(range.displayStatuses ?? {}).filter(([, count]) => count > 0)
          const description = breakdown
            .map(([state, count]) => `${t(state as keyof typeof statusClass)} ${count}`)
            .join(' · ')
          return (
            <Button
              key={range.start}
              variant="outline"
              aria-label={`${name}: ${t('aggregate', { count: range.count })}, ${date(range.start, view.timeZone)}–${date(range.end, view.timeZone)}${description ? ` · ${description}` : ''}`}
              title={`${t('aggregate', { count: range.count })} · ${description} · ${date(range.start, view.timeZone)}–${date(range.end, view.timeZone)}`}
              onClick={() => select(range)}
              className="absolute top-3 h-6 cursor-pointer overflow-hidden rounded-sm border-0 bg-muted px-0 text-xs tabular-nums shadow-none"
              style={{ left: `${left}%`, width: `${width}%` }}
            >
              <span aria-hidden="true" className="absolute inset-0 flex flex-col">
                {breakdown.map(([state, count]) => (
                  <span
                    key={state}
                    className={`w-full ${statusClass[state as keyof typeof statusClass]}`}
                    style={{
                      height: `${(count / range.count) * 100}%`,
                      ...(state === 'unverified' ? unverifiedPattern : {})
                    }}
                  />
                ))}
              </span>
              <span className="relative">{(width * view.plotWidth) / 100 > 18 ? range.count : null}</span>
            </Button>
          )
        })}
    </>
  )
}
export function ExecutionTrack({
  records,
  view,
  open
}: {
  records: ExecutionObservationRecord[]
  view: TimelineViewport
  open: (id: string) => void
}) {
  const { t, time, date } = useI18n(),
    items = packExecutions(records, view),
    lanes = Math.max(1, ...items.map((item) => item.lane + 1))
  return (
    <div className="relative min-h-[52px]" data-testid="thread-track" style={{ height: lanes * 44 + 8 }}>
      <TimeGrid view={view} />
      {items
        .filter(({ record, interval }) =>
          inViewport(
            interval?.start ?? Date.parse(record.createdAt),
            interval?.end ?? Date.parse(record.createdAt),
            view
          )
        )
        .map(({ record, interval, lane }) => {
          const left = position(interval?.start ?? Date.parse(record.createdAt), view),
            width = interval ? position(interval.end, view) - left : 0
          const labelInset = interval
            ? Math.max(0, ((view.visibleFrom - interval.start) / (view.to - view.from)) * view.plotWidth)
            : 0
          const assessment = assessmentFor(record, view.asOf)
          const unverified = needsVerification(record)
          const statusLabel = t(assessment.state)
          const endLabel = record.completedAt
            ? time(record.completedAt, view.timeZone)
            : assessment.endAt
              ? `${t('observedUntil')} ${time(assessment.endAt, view.timeZone)}`
              : t('unknownEnd')
          const point = !interval || width <= 0,
            label = `${t(executionKind(record))} · ${record.title || t('unknownTitle')}`,
            pixels = (width * view.plotWidth) / 100
          return (
            <Button
              key={record.id}
              variant="outline"
              onClick={() => open(record.id)}
              title={`${label} · ${statusLabel} · ${date(record.createdAt, view.timeZone)}–${record.completedAt ? date(record.completedAt, view.timeZone) : assessment.endAt ? `${t('observedUntil')} ${date(assessment.endAt, view.timeZone)}` : t('unknownEnd')}`}
              aria-label={`${label} · ${statusLabel}`}
              className={`absolute cursor-pointer gap-0 overflow-hidden border-0 text-left shadow-none ${point ? 'size-6 -translate-x-1/2 rounded-full p-0' : 'h-10 min-w-1 flex-col items-start rounded-sm px-0 py-1'} ${statusClass[assessment.state]}`}
              data-unverified={unverified || undefined}
              style={{
                ...(unverified ? unverifiedPattern : {}),
                left: `${left}%`,
                width: point ? undefined : `${width}%`,
                top: lane * 44 + (point ? 14 : 4)
              }}
            >
              {point ? (
                <CircleHelp className="size-4" />
              ) : pixels > 96 ? (
                <div
                  className="flex min-w-0 flex-col px-2"
                  style={{ marginLeft: labelInset, width: Math.max(0, pixels - labelInset) }}
                >
                  <span className="w-full truncate text-xs font-medium leading-3.5">{label}</span>
                  <span className="w-full truncate text-xs leading-3.5 opacity-75">
                    {statusLabel} · {time(record.createdAt, view.timeZone)}–{endLabel}
                  </span>
                </div>
              ) : null}
            </Button>
          )
        })}
    </div>
  )
}
