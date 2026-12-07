import type { ExecutionObservationDisplayState, ExecutionObservationSummary } from '@xpert-ai/contracts'
import { useI18n } from './i18n'
import { statusTextClass } from './timeline-status'

export function StatusSummary({
  summary
}: {
  summary: Pick<ExecutionObservationSummary, 'statuses' | 'displayStatuses'>
}) {
  const { t, number } = useI18n()
  const observed = summary.displayStatuses
  const entries: Array<{ state: ExecutionObservationDisplayState; count: number; label?: 'failedTotal' }> = [
    { state: 'running', count: observed?.running ?? 0 },
    { state: 'suspected_stale', count: observed?.suspected_stale ?? 0 },
    { state: 'unverified', count: observed?.unverified ?? summary.statuses.running },
    { state: 'waiting', count: observed?.waiting ?? 0 },
    { state: 'pending', count: summary.statuses.pending },
    { state: 'interrupted', count: summary.statuses.interrupted },
    { state: 'success', count: summary.statuses.success },
    { state: 'error', count: summary.statuses.error + summary.statuses.timeout, label: 'failedTotal' },
    { state: 'unknown', count: summary.statuses.unknown }
  ]
  return (
    <dl className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm tabular-nums" aria-label={t('status')}>
      {entries
        .filter(({ state, count }) => count > 0 || state === 'running')
        .map(({ state, count, label }) => (
          <div key={state} className="flex items-baseline gap-1.5 whitespace-nowrap">
            <dt className={statusTextClass[state]}>{t(label ?? state)}</dt>
            <dd className="font-semibold text-foreground">{number(count)}</dd>
          </div>
        ))}
    </dl>
  )
}
