import { useId } from 'react'
import { Button, Popover, PopoverContent, PopoverTrigger } from '@xpert-ai/shadcn-ui'
import { Info } from 'lucide-react'
import { EXECUTION_OBSERVATION_INACTIVITY_MINUTES, type ExecutionObservationOverview } from '@xpert-ai/contracts'
import { useI18n } from './i18n'

export function ObservationNotes({ data }: { data: ExecutionObservationOverview }) {
  const { t, date } = useI18n(),
    titleId = useId()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t('dataNotes')} title={t('dataNotes')}>
          <Info />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        aria-labelledby={titleId}
        className="max-h-[var(--radix-popover-content-available-height)] w-96 max-w-[calc(100vw-2rem)] space-y-2 overflow-y-auto p-3"
      >
        <h2 id={titleId} className="text-sm font-medium">
          {t('dataNotes')}
        </h2>
        <dl className="space-y-3 text-xs leading-relaxed">
          {[
            [t('scopeLabel'), t('scopeNote')],
            [t('intervalLabel'), t('intervalNote')],
            [t('suspected_stale'), t('activityPolicy', { count: EXECUTION_OBSERVATION_INACTIVITY_MINUTES })],
            [t('unverified'), t('unverifiedCompactNote')],
            [
              t('aggregateLabel'),
              t(data.summary.displayStatuses ? 'aggregateActivityNote' : 'aggregateVerificationNote')
            ],
            [t('range'), `${date(data.query.from, data.query.timeZone)} — ${date(data.query.to, data.query.timeZone)}`]
          ].map(([label, value]) => (
            <div key={label} className="space-y-1">
              <dt className="font-medium">{label}</dt>
              <dd className="text-muted-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )
}
