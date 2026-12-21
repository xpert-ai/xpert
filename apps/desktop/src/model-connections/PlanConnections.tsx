import { useEffect, useId, useState } from 'react'
import { subscribeAppActivation } from '../app-activation'
import { ChevronDown, ChevronRight, LoaderCircle, Lock } from '@/icons/hugeicons'
import { invoke } from '../host'
import { t } from '../i18n'
import { Button } from '../ui'
import type { PlanConnection, PlanModel } from '../usage/management'
import { modelTypeLabel, ProviderIcon } from './Provider'

function reasonLabel(reason: PlanModel['unavailableReason']) {
  switch (reason) {
    case 'quota_exhausted':
      return t('Quota exhausted')
    case 'membership_required':
      return t('Membership required')
    case 'feature_disabled':
      return t('Feature disabled')
    case 'model_disabled':
      return t('Model disabled')
    case 'model_deleted':
      return t('Model removed')
    case 'grant_expired':
      return t('Access expired')
    case 'grant_revoked':
      return t('Access revoked')
    case 'technical_user':
    case 'external_api_ineligible':
      return t('Unavailable for this account')
    default:
      return t('Unavailable')
  }
}

function PlanRow({ connection, apiBase }: { connection: PlanConnection; apiBase: string }) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const { models, name, label } = connection
  const available = models.filter((model) => model.available).length
  const allAvailable = available === models.length
  const status = allAvailable
    ? t('All available')
    : available
      ? t('Partially available')
      : models.every((model) => model.unavailableReason === models[0].unavailableReason)
        ? reasonLabel(models[0].unavailableReason)
        : t('Unavailable')
  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="flex min-w-0 flex-[1_1_8rem] items-center gap-3">
          <ProviderIcon apiBase={apiBase} provider={connection} />
          <span className="min-w-0">
            <span className="block truncate font-medium" title={name}>
              {name}
            </span>
            {label !== name && <span className="mt-1 block truncate text-xs text-muted-foreground">{label}</span>}
          </span>
        </span>
        <span className="ml-auto flex min-w-0 items-center gap-3 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {t('{{available}} / {{total}} models', { available, total: models.length })}
          </span>
          <span className="inline-flex w-24 items-center gap-1.5">
            <span
              aria-hidden="true"
              className={`size-1.5 shrink-0 rounded-full ${allAvailable ? 'bg-emerald-500' : 'bg-amber-500'}`}
            />
            {status}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`size-4 shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </span>
      </button>
      <div id={id} hidden={!expanded}>
        {expanded && (
          <ul className="max-h-72 divide-y overflow-y-auto border-t bg-muted/25 px-4 lg:pl-[4.25rem]">
            {models.map((model) => (
              <li
                key={JSON.stringify([model.modelType, model.model])}
                className="grid grid-cols-[minmax(0,1fr)_min(25%,9rem)_min(25%,6rem)] items-center gap-x-3 py-2.5 text-xs sm:pr-7"
              >
                <span className="min-w-0">
                  <span className="block break-words font-medium">{model.label}</span>
                  {model.model !== model.label && (
                    <span className="mt-0.5 block break-all text-muted-foreground">{model.model}</span>
                  )}
                </span>
                <span className="text-right text-muted-foreground">{modelTypeLabel(model.modelType)}</span>
                <span className={model.available ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-400'}>
                  {model.available ? t('Available') : reasonLabel(model.unavailableReason)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

export function PlanConnections({
  apiBase,
  onUsage,
  revision
}: {
  apiBase: string
  onUsage: () => void
  revision: number
}) {
  const [retry, setRetry] = useState(0)
  const [data, setData] = useState<PlanConnection[]>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const heading = useId()

  useEffect(() => {
    let active = true
    let version = 0
    let timer: number
    function load(refresh = false) {
      const request = ++version
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setLoading(true), 150)
      void invoke('planConnections', refresh ? { refresh: true } : undefined).then(
        (value) => {
          if (!active || request !== version) return
          window.clearTimeout(timer)
          setData(value)
          setError(false)
          setLoading(false)
        },
        () => {
          if (!active || request !== version) return
          window.clearTimeout(timer)
          setData(undefined)
          setError(true)
          setLoading(false)
        }
      )
    }
    setError(false)
    load(revision > 0 || retry > 0)
    // Recheck on return without unmounting expanded rows or flashing a loader on cache hits.
    const stop = subscribeAppActivation(() => load())
    const refresh = () => load(true)
    window.addEventListener('xpert:usage-changed', refresh)
    return () => {
      active = false
      window.clearTimeout(timer)
      stop()
      window.removeEventListener('xpert:usage-changed', refresh)
    }
  }, [revision, retry])

  if (loading && !error && !data)
    return (
      <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        {t('Loading plan models…')}
      </p>
    )
  if (error)
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2">
        <p className="text-muted-foreground">{t('Could not load plan models.')}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => setRetry((n) => n + 1)}>
          {t('Retry')}
        </Button>
      </div>
    )
  if (!data?.length) return null
  return (
    <section aria-labelledby={heading} className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={heading} className="text-base font-semibold">
          {t('Included in your plan')}
        </h3>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
          <Lock className="size-3.5" aria-hidden="true" />
          {t('Platform managed · Read only')}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto gap-1 text-muted-foreground"
          onClick={onUsage}
        >
          {t('View usage & points')}
          <ChevronRight aria-hidden="true" className="size-4" />
        </Button>
      </div>
      <div className="divide-y overflow-hidden rounded-2xl border bg-card">
        {data.map((connection, index) => (
          <PlanRow key={index} connection={connection} apiBase={apiBase} />
        ))}
      </div>
    </section>
  )
}
