import { useEffect, useMemo, useState } from 'react'
import { RefreshCw } from '@/icons/hugeicons'
import { Button, Tabs, TabsList, TabsTrigger, TabsContent } from '../ui'
import { t } from '../i18n'
import { invoke } from '../host'
import { BillingPanel } from './BillingPanel'
import type { Catalog } from './management'
import { UsageOverview } from './UsageOverview'
import { UsageAnalytics } from './UsageAnalytics'
import { UsageDetails } from './UsageDetails'
import { formatDate, usageRange } from './shared'
import type { UsageQuery, UsageTab } from './types'

export function UsageSettings({ signedIn, organizationName }: { signedIn: boolean; organizationName?: string }) {
  const [tab, setTab] = useState<UsageTab>('overview')
  const [days, setDays] = useState<7 | 30>(7)
  const [refresh, setRefresh] = useState(0)
  const [filter, setFilter] = useState<Pick<UsageQuery, 'model' | 'threadId' | 'xpertId'>>({})
  const [filterLabel, setFilterLabel] = useState('')
  const range = useMemo(() => usageRange(days), [days, refresh])
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [catalogFailed, setCatalogFailed] = useState(false)
  const [plansVisited, setPlansVisited] = useState(false)
  useEffect(() => {
    if (!signedIn) return
    let active = true
    void invoke('billingCatalog').then(
      (value) => {
        if (!active) return
        setCatalog(value)
        setCatalogFailed(false)
        if (!value) setTab((current) => (current === 'plans' ? 'overview' : current))
      },
      () => {
        if (active) setCatalogFailed(true)
      }
    )
    return () => {
      active = false
    }
  }, [signedIn, refresh])
  const retry = () => {
    setRefresh((value) => value + 1)
    window.dispatchEvent(new Event('xpert:usage-changed'))
  }
  const labels: Record<UsageTab, string> = {
    overview: 'Overview',
    analytics: 'Usage analytics',
    details: 'Deduction details',
    plans: 'Membership plans'
  }
  if (!signedIn)
    return (
      <p className="rounded-xl border p-8 text-sm text-muted-foreground">{t('Sign in to view your plan and usage.')}</p>
    )
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        if (value === 'plans') setPlansVisited(true)
        if (value === 'overview' || value === 'analytics' || value === 'details' || value === 'plans') setTab(value)
      }}
    >
      <div className="mb-4 flex min-w-0 items-center gap-4 border-b">
        <TabsList
          variant="line"
          className="min-w-0 justify-start gap-2 overflow-x-auto p-0 group-data-[orientation=horizontal]/tabs:h-12 [scrollbar-width:thin]"
        >
          {(['overview', 'analytics', 'details', 'plans'] as const)
            .filter((value) => value !== 'plans' || catalog)
            .map((value) => (
              <TabsTrigger
                key={value}
                value={value}
                className="h-full flex-none rounded-none border-0 px-1 py-0 after:bg-primary group-data-[orientation=horizontal]/tabs:after:bottom-0 sm:px-2"
              >
                {t(labels[value])}
              </TabsTrigger>
            ))}
        </TabsList>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="ml-auto size-[var(--desktop-control-size)] shrink-0"
          aria-label={t('Refresh usage')}
          title={t('Refresh usage')}
          onClick={retry}
        >
          <RefreshCw className="size-4" />
        </Button>
      </div>
      <div className="mb-4 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <p>{t('My usage · {{organization}}', { organization: organizationName || t('Current organization') })}</p>
        {(tab === 'analytics' || tab === 'details') && (
          <p>
            {formatDate(range.start, false, true)} – {formatDate(range.end, false, true)} UTC
          </p>
        )}
      </div>
      {catalogFailed && (tab === 'overview' || tab === 'plans') && (
        <p role="alert" className="mb-3 text-sm text-muted-foreground">
          {t('Could not load plans. Refresh to try again.')}
        </p>
      )}
      {/* Keep order tracking alive when switching tabs without fetching history on the overview. */}
      {catalog && plansVisited && (
        <TabsContent value="plans" forceMount hidden={tab !== 'plans'} className="data-[state=inactive]:hidden">
          <BillingPanel key={catalog.generation} catalog={catalog} refresh={refresh} onRefresh={retry} />
        </TabsContent>
      )}
      <TabsContent value="overview">
        <UsageOverview
          query={range}
          days={days}
          onDays={setDays}
          refresh={refresh}
          onRefresh={retry}
          onTab={(next) => {
            setFilter({})
            setFilterLabel('')
            setTab(next)
          }}
        />
      </TabsContent>
      <TabsContent value="analytics">
        <UsageAnalytics
          query={range}
          days={days}
          onDays={setDays}
          refresh={refresh}
          onRefresh={retry}
          onDrill={(next, label) => {
            setFilter(next)
            setFilterLabel(label)
            setTab('details')
          }}
        />
      </TabsContent>
      <TabsContent value="details">
        <UsageDetails
          key={JSON.stringify({ ...range, ...filter })}
          query={{ ...range, ...filter }}
          days={days}
          onDays={setDays}
          refresh={refresh}
          onRefresh={retry}
          filterLabel={filterLabel}
          onAnalytics={() => setTab('analytics')}
          onClear={() => {
            setFilter({})
            setFilterLabel('')
          }}
          onFilter={(model) => {
            setFilter({ model: model || undefined })
            setFilterLabel(model)
          }}
        />
      </TabsContent>
    </Tabs>
  )
}
