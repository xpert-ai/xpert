import { useMemo } from 'react'
import { ArrowRight } from '@/icons/hugeicons'
import { Button } from '../ui'
import { invoke } from '../host'
import { t } from '../i18n'
import { dailyUsageBuckets, formatDate, formatNumber, RangeControl, UsageState, useUsageResource } from './shared'
import { UsageChart } from './UsageChart'
import type { UsageQuery, UsageTab } from './types'

export function UsageRecent({
  query,
  days,
  onDays,
  refresh,
  onRefresh,
  onTab
}: {
  query: UsageQuery
  days: 7 | 30
  onDays: (days: 7 | 30) => void
  refresh: number
  onRefresh: () => void
  onTab: (tab: UsageTab) => void
}) {
  const resource = useUsageResource(`${JSON.stringify(query)}:${refresh}`, () => invoke('usageOverview', query))
  const buckets = useMemo(
    () => dailyUsageBuckets(resource.data?.buckets ?? [], query.start, days),
    [resource.data, query.start, days]
  )
  return (
    <section aria-labelledby="recent-usage">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <h3 id="recent-usage" className="text-lg font-semibold">
          {t('Recent usage')}
        </h3>
        <Button
          type="button"
          variant="ghost"
          className="h-[var(--desktop-control-size)]"
          onClick={() => onTab('analytics')}
        >
          {t('View usage analytics')}
          <ArrowRight className="size-4" />
        </Button>
      </div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {formatDate(query.start, false, true)} – {formatDate(query.end, false, true)} · UTC
        </p>
        <RangeControl days={days} onChange={onDays} />
      </div>
      <UsageState {...resource} onRetry={onRefresh}>
        <dl className="mb-4 flex flex-wrap gap-6">
          <div>
            <dt className="text-sm text-muted-foreground">{t('Total tokens')}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatNumber(resource.data?.totalTokens)}</dd>
          </div>
          <div className="border-l pl-6">
            <dt className="text-sm text-muted-foreground">{t('Points consumed')}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">
              {formatNumber(resource.data?.buckets.reduce((sum, row) => sum + row.pointsUsed, 0))}
            </dd>
          </div>
        </dl>
        {resource.data?.buckets.length ? (
          <UsageChart buckets={buckets} compact />
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">{t('No usage records in this date range.')}</p>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <p className="text-xs text-muted-foreground">
            {t('Usage and deductions are separate. See deduction details for charged points.')}
          </p>
          <Button
            type="button"
            variant="ghost"
            className="h-[var(--desktop-control-size)]"
            onClick={() => onTab('details')}
          >
            {t('View deductions')}
            <ArrowRight className="size-4" />
          </Button>
        </div>
      </UsageState>
    </section>
  )
}
