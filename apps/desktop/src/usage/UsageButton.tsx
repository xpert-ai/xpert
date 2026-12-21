import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, RefreshCw } from '@/icons/hugeicons'
import { subscribeAppActivation } from '../app-activation'
import { Button, Popover, PopoverContent, PopoverTrigger } from '../ui'
import { invoke, HostError } from '../host'
import { t } from '../i18n'
import { formatDate, formatNumber, periodStatus } from './shared'
import type { UsageMembership } from './types'

export function UsageButton({ compact, onManage }: { compact: boolean; onManage: () => void }) {
  const [open, setOpen] = useState(false)
  const [membership, setMembership] = useState<UsageMembership | null>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const lastRead = useRef(0)
  const version = useRef(0)
  const manage = useRef(false)
  const refresh = useCallback(async () => {
    const request = ++version.current
    setBusy(true)
    try {
      const value = await invoke('usageMembership')
      if (request !== version.current) return
      lastRead.current = Date.now()
      setMembership(value)
      setFailed(false)
    } catch (error) {
      if (request !== version.current) return
      if (error instanceof HostError && [401, 403].includes(error.status)) setMembership(undefined)
      setFailed(true)
    } finally {
      if (request === version.current) setBusy(false)
    }
  }, [])
  useEffect(() => {
    void refresh()
    const stop = subscribeAppActivation(() => {
      if (Date.now() - lastRead.current > 30000) void refresh()
    })
    const update = () => void refresh()
    window.addEventListener('xpert:usage-changed', update)
    return () => {
      version.current++
      stop()
      window.removeEventListener('xpert:usage-changed', update)
    }
  }, [refresh])
  const active = membership && !membership.personalPointsOnly && membership.status === 'active' ? membership : null
  const percent =
    active && active.pointsGranted !== null && active.pointsRemaining !== null
      ? active.pointsGranted > 0
        ? Math.max(0, Math.min(100, (100 * active.pointsRemaining) / active.pointsGranted))
        : 0
      : null
  const unlimited = active?.pointsGranted === null
  const summary = failed
    ? t('Usage unavailable')
    : membership === undefined
      ? t('Loading usage…')
      : unlimited
        ? t('No allowance limit')
        : percent !== null
          ? t('{{percent}}% remaining', { percent: percent > 0 && percent < 1 ? '<1' : Math.round(percent) })
          : membership?.personalPointsOnly
            ? t('Personal points')
            : membership
              ? periodStatus(membership.status)
              : t('No active plan')
  const color =
    failed || percent === null
      ? 'text-muted-foreground'
      : percent === 0
        ? 'text-destructive'
        : percent <= 20
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-foreground/75'
  const title = t('Usage & points') + ' · ' + summary
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value)
        if (value) void refresh()
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={title}
          title={title}
          className={`size-9 rounded-full ${compact ? '' : 'absolute right-8 top-1/2 -translate-y-1/2'} ${color}`}
        >
          <svg viewBox="0 0 24 24" className="size-6!" aria-hidden="true" fill="none">
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.8" opacity=".19" />
            {!failed && ((percent !== null && percent > 0) || unlimited) && (
              <circle
                cx="12"
                cy="12"
                r="10"
                pathLength="100"
                transform="rotate(-90 12 12)"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeDasharray={`${percent ?? 100} 100`}
              />
            )}
            <rect
              x="8.5"
              y="8.5"
              width="7"
              height="7"
              rx="1.4"
              transform="rotate(45 12 12)"
              fill="currentColor"
              opacity=".64"
            />
          </svg>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side={compact ? 'right' : 'top'}
        align="end"
        sideOffset={10}
        collisionPadding={12}
        aria-label={t('Usage & points')}
        className="w-72 max-w-[calc(100vw-1.5rem)] gap-0 rounded-2xl p-1.5"
        onCloseAutoFocus={(event) => {
          if (manage.current) {
            event.preventDefault()
            manage.current = false
            onManage()
          }
        }}
      >
        <div className="flex items-center justify-between gap-2 border-b px-3 py-2 text-sm text-muted-foreground">
          <span className="truncate">
            {!failed && membership && !membership.personalPointsOnly
              ? t('Allowance source · {{plan}}', { plan: membership.planName })
              : t('Usage & points')}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t('Refresh usage')}
            disabled={busy}
            onClick={() => void refresh()}
          >
            <RefreshCw className={busy ? 'animate-spin' : ''} />
          </Button>
        </div>
        <div className="space-y-2.5 border-b px-3 py-3 text-sm tabular-nums" aria-live="polite">
          {failed || !membership ? (
            <p className="text-muted-foreground">{summary}</p>
          ) : (
            <>
              {!membership.personalPointsOnly && (
                <div className="flex justify-between gap-2 font-medium">
                  <span>{t('Current period')}</span>
                  <span className={color}>{summary}</span>
                </div>
              )}
              {active && percent !== null && (
                <>
                  <div
                    role="progressbar"
                    aria-label={t('Remaining plan points')}
                    aria-valuenow={percent}
                    className={`h-1.5 overflow-hidden rounded-full bg-muted ${color}`}
                  >
                    <div className="h-full rounded-full bg-current" style={{ width: `${percent}%` }} />
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {t('{{left}} of {{total}} points remaining', {
                      left: formatNumber(active.pointsRemaining, 2),
                      total: formatNumber(active.pointsGranted, 2)
                    })}
                  </div>
                </>
              )}
              {active && (
                <p className="text-xs text-muted-foreground">
                  {t('Effective period')} · {formatDate(active.currentPeriodStart)} –{' '}
                  {formatDate(active.currentPeriodEnd)}
                </p>
              )}
              <div className="flex justify-between gap-3">
                <span>{t('Personal points balance')}</span>
                <strong className="font-medium">{formatNumber(membership.personalPointsBalance, 2)}</strong>
              </div>
            </>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          className="mt-1 w-full justify-between px-3"
          onClick={() => {
            manage.current = true
            setOpen(false)
          }}
        >
          {t('Manage usage')}
          <ChevronRight />
        </Button>
      </PopoverContent>
    </Popover>
  )
}
