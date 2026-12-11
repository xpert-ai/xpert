import { useRef, useState } from 'react'
import { ChevronDown } from '@/icons/hugeicons'
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui'
import { invoke } from '../host'
import { t } from '../i18n'
import { formatDate, formatNumber, periodStatus, UsageState, useUsageResource } from './shared'
import { UsageRecent } from './UsageRecent'
import type { UsageQuery, UsageTab } from './types'

export function UsageOverview({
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
  const membership = useUsageResource(`membership:${refresh}`, () => invoke('usageMembership'))
  const periods = useUsageResource(`periods:${refresh}`, () => invoke('usagePeriods'))
  const [rights, setRights] = useState(false)
  const benefitsButton = useRef<HTMLButtonElement>(null)
  const me = membership.data
  const remaining =
    me?.pointsGranted != null && me.pointsGranted > 0 && me.pointsRemaining != null
      ? Math.max(0, Math.min(100, (me.pointsRemaining / me.pointsGranted) * 100))
      : 0
  return (
    <div className="space-y-[calc(var(--desktop-row-padding)+1rem)]">
      <UsageState {...membership} onRetry={onRefresh}>
        {me ? (
          <>
            <section
              aria-label={t(me.personalPointsOnly ? 'Personal points' : 'Current plan')}
              className="rounded-2xl border p-[calc(var(--desktop-row-padding)*2)]"
            >
              {!me.personalPointsOnly && (
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                  <div className="min-w-0">
                    <p className="mb-1 text-xs text-muted-foreground">{t('Current plan')}</p>
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="break-words text-xl font-semibold">{me.planName}</h3>
                      <span className="rounded-md bg-muted px-2 py-1 text-xs">{periodStatus(me.status)}</span>
                    </div>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {formatDate(me.currentPeriodStart)} – {formatDate(me.currentPeriodEnd)}
                    </p>
                  </div>
                  <Button
                    ref={benefitsButton}
                    type="button"
                    variant="outline"
                    className="h-[var(--desktop-control-size)]"
                    onClick={() => setRights(true)}
                  >
                    {t('View benefits')}
                  </Button>
                </div>
              )}
              <dl className={`grid gap-4 ${me.personalPointsOnly ? '' : 'sm:grid-cols-3 sm:divide-x'}`}>
                {!me.personalPointsOnly && (
                  <>
                    <div>
                      <dt className="text-sm text-muted-foreground">{t('Points deducted this period')}</dt>
                      <dd className="mt-2 text-2xl font-semibold tabular-nums">{formatNumber(me.pointsUsed)}</dd>
                    </div>
                    <div className="sm:pl-4">
                      <dt className="text-sm text-muted-foreground">
                        {t(me.pointsGranted === null ? 'Plan allowance' : 'Remaining plan points')}
                      </dt>
                      <dd className="mt-2 text-2xl font-semibold tabular-nums">
                        {me.pointsGranted === null ? t('No allowance limit') : formatNumber(me.pointsRemaining)}
                      </dd>
                      {me.pointsGranted !== null && (
                        <>
                          <div
                            role="progressbar"
                            aria-label={t('Remaining plan points')}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={remaining}
                            className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
                          >
                            <div className="h-full rounded-full bg-primary" style={{ width: `${remaining}%` }} />
                          </div>
                          <p className="mt-2 text-xs text-muted-foreground">
                            {t('Total allowance: {{total}} points', { total: formatNumber(me.pointsGranted) })}
                          </p>
                        </>
                      )}
                    </div>
                  </>
                )}
                <div className={me.personalPointsOnly ? '' : 'sm:pl-4'}>
                  <dt className="text-sm text-muted-foreground">{t('Personal points balance')}</dt>
                  <dd className="mt-2 text-2xl font-semibold tabular-nums">{formatNumber(me.personalPointsBalance)}</dd>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {t('Shared across your account, separate from plan points.')}
                  </p>
                </div>
              </dl>
            </section>
            <Dialog open={rights} onOpenChange={setRights}>
              <DialogContent
                className="max-h-[80vh] overflow-y-auto sm:max-w-lg"
                onCloseAutoFocus={(event) => {
                  event.preventDefault()
                  benefitsButton.current?.focus()
                }}
              >
                <DialogHeader>
                  <DialogTitle>{me.planName}</DialogTitle>
                  <DialogDescription>{me.description || t('Your current membership benefits.')}</DialogDescription>
                </DialogHeader>
                <dl className="space-y-4 text-sm">
                  <div>
                    <dt className="text-muted-foreground">{t('Effective period')}</dt>
                    <dd className="mt-1">
                      {formatDate(me.currentPeriodStart)} – {formatDate(me.currentPeriodEnd)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t('Plan allowance')}</dt>
                    <dd className="mt-1">
                      {me.pointsGranted === null ? t('No allowance limit') : formatNumber(me.pointsGranted)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t('Allowed models')}</dt>
                    <dd className="mt-1 whitespace-pre-line break-words">
                      {me.allowedModels.length
                        ? me.allowedModels.join('\n')
                        : t('Model access follows your currently available models.')}
                    </dd>
                  </div>
                </dl>
              </DialogContent>
            </Dialog>
          </>
        ) : (
          <p className="rounded-xl border px-5 py-8 text-sm text-muted-foreground">
            {t(
              'No membership information is available in this organization. You can still check existing usage records.'
            )}
          </p>
        )}
      </UsageState>
      <UsageRecent query={query} days={days} onDays={onDays} refresh={refresh} onRefresh={onRefresh} onTab={onTab} />
      <details className="group rounded-xl border">
        <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-[var(--desktop-row-padding)] text-sm font-medium focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" />
          {t('Plan period history')}
        </summary>
        <UsageState {...periods} onRetry={onRefresh}>
          <div className="overflow-x-auto border-t">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  {['Period', 'Plan', 'Deducted / allowance', 'Status'].map((key) => (
                    <th key={key} className="whitespace-nowrap px-5 py-3 font-normal">
                      {t(key)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {periods.data?.map((period) => (
                  <tr key={period.id} className="border-t">
                    <td className="whitespace-nowrap px-4 py-[var(--desktop-row-padding)]">
                      {formatDate(period.periodStart)} – {formatDate(period.periodEnd)}
                    </td>
                    <td className="px-4 py-[var(--desktop-row-padding)]">{period.planName}</td>
                    <td className="whitespace-nowrap px-4 py-[var(--desktop-row-padding)] tabular-nums">
                      {formatNumber(period.pointsUsed)} /{' '}
                      {period.pointsGranted === null ? t('Unlimited') : formatNumber(period.pointsGranted)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-[var(--desktop-row-padding)]">
                      {periodStatus(period.status)}
                    </td>
                  </tr>
                ))}
                {!periods.data?.length && (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">
                      {t('No plan periods yet.')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </UsageState>
      </details>
    </div>
  )
}
