import { Button } from '@xpert-ai/shadcn-ui'
import { executionObservationListSchema, type ExecutionObservationQuery } from '@xpert-ai/contracts'
import { useObservationPage } from './lazy-executions'
import type { ReadQueue } from './read-queue'
import type { TimelineViewport } from './timeline-layout'
import { ExecutionTrack, TimeGrid } from './timeline-track'
import { useI18n } from './i18n'

const terminalStatuses: NonNullable<ExecutionObservationQuery['statuses']> = [
  'success',
  'error',
  'timeout',
  'interrupted',
  'pending',
  'unknown'
]

/** Legacy aggregates mix unfinished lifecycles with terminal records; use scoped details instead. */
export function LegacyTrack({
  query,
  refreshScope,
  queued,
  view,
  total,
  knownCount,
  open,
  inspect
}: {
  query: ExecutionObservationQuery
  refreshScope: string
  queued: ReadQueue
  view: TimelineViewport
  total: number
  knownCount?: number
  open: (id: string) => void
  inspect: (query: ExecutionObservationQuery) => void
}) {
  const { t } = useI18n()
  const statuses = (query.statuses ?? terminalStatuses).filter((status) => status !== 'running')
  const enabled = knownCount !== 0 && statuses.length > 0
  const { data, failed, retry } = useObservationPage(
    { ...query, statuses },
    enabled,
    queued,
    executionObservationListSchema,
    'list',
    50,
    refreshScope
  )
  return (
    <div className="relative min-h-12">
      {enabled && data?.items.length ? (
        <ExecutionTrack records={data.items} view={{ ...view, observedAt: Date.parse(data.observedAt) }} open={open} />
      ) : (
        <TimeGrid view={view} />
      )}
      <div className="sticky left-[288px] flex min-h-12 w-max max-w-full items-center gap-2 px-2">
        <Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground" onClick={() => inspect(query)}>
          {t('viewRecords', { count: total })}
        </Button>
        {enabled && !data && !failed && (
          <span role="status" className="text-xs text-muted-foreground">
            {t('loading')}
          </span>
        )}
        {failed && (
          <Button variant="ghost" size="sm" onClick={retry}>
            {t('retry')}
          </Button>
        )}
        {data && data.total > data.items.length && (
          <span className="text-xs text-muted-foreground">
            {t('plottedRecords', { shown: data.items.length, total: data.total })}
          </span>
        )}
      </div>
    </div>
  )
}
