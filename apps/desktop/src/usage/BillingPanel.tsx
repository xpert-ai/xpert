import { useEffect, useRef, useState } from 'react'
import { subscribeAppActivation } from '../app-activation'
import { invoke } from '../host'
import { t, getLocale } from '../i18n'
import { Button, Input } from '../ui'
import { formatDate, formatNumber, UsageState, useUsageResource } from './shared'
import type { Catalog, Order, Payment, Product, Purchase } from './management'

const actions = {
  subscribe: 'Subscribe',
  renew: 'Renew',
  upgrade: 'Upgrade',
  none: 'Unavailable',
  recharge: 'Buy points'
}
const statuses: Record<string, string> = {
  pending: 'Awaiting payment',
  paid: 'Paid · processing',
  paid_unfulfilled: 'Paid · awaiting fulfillment',
  fulfilled: 'Fulfilled',
  refund_pending: 'Refund pending',
  partially_refunded: 'Partially refunded',
  refunded: 'Refunded',
  refund_failed: 'Refund failed',
  failed: 'Payment failed',
  closed: 'Closed'
}
const reasons: Record<string, string> = {
  membership_paused: 'Membership is paused.',
  future_periods_pending: 'There are pending membership periods.',
  payment_channel_unavailable: 'Alipay is unavailable.',
  target_level_not_higher: 'Only higher plans can be selected.',
  organization_membership_required: 'This account does not have access.',
  organization_required: 'Select an organization first.',
  invalid_pricing: 'Pricing unavailable.',
  unsupported_currency: 'Pricing unavailable.'
}
const reason = (key: string) => t(reasons[key] || 'Purchases unavailable.')
const price = (amount: number, currency: string) =>
  currency ? new Intl.NumberFormat(getLocale(), { style: 'currency', currency }).format(amount) : '—'
const status = (order: Order) => t(statuses[order.status] || 'Unknown status')
const pending = (order: Order) => ['pending', 'paid', 'paid_unfulfilled'].includes(order.status)

function Checkout({
  item,
  generation,
  organization,
  busy,
  onCancel,
  onPay
}: {
  item: Product
  generation: number
  organization?: string
  busy: boolean
  onCancel: () => void
  onPay: (product: Purchase, amount: number, key: string) => void
}) {
  const [months, setMonths] = useState('1')
  const [retry, setRetry] = useState(0)
  const type =
    item.action === 'recharge'
      ? 'personal_points'
      : item.action === 'upgrade'
        ? 'membership_upgrade'
        : 'membership_periods'
  const product: Purchase = {
    type,
    productId: item.id,
    ...(type === 'membership_periods' ? { months: Number(months) } : {})
  }
  const valid =
    type !== 'membership_periods' || (Number.isInteger(product.months) && Number(months) >= 1 && Number(months) <= 120)
  const quote = useUsageResource(JSON.stringify([generation, product, retry]), () =>
    valid ? invoke('billingQuote', { generation, product }) : Promise.resolve(null)
  )
  const result = quote.data
  return (
    <div className="space-y-4 rounded-2xl border p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t('Confirm purchase')}</h3>
        <span className="text-xs text-muted-foreground">{organization}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          {t(actions[item.action])} · {item.name}
        </span>
        {type === 'membership_periods' && (
          <label className="flex items-center gap-2">
            {t('Months')}
            <Input
              className="w-24"
              type="number"
              min={1}
              max={120}
              disabled={busy}
              value={months}
              onChange={(e) => setMonths(e.target.value)}
            />
          </label>
        )}
      </div>
      {!valid && <p role="alert">{t('Enter 1 to 120 months.')}</p>}
      {quote.loading && <p role="status">{t('Getting price…')}</p>}
      {quote.error && (
        <Button type="button" variant="outline" onClick={() => setRetry((n) => n + 1)}>
          {t('Retry quote')}
        </Button>
      )}
      {result && (
        <>
          {type === 'membership_upgrade' && (
            <p className="text-sm text-muted-foreground">
              {t('Upgrade through {{date}} only. Future periods keep their original plan.', {
                date: formatDate(result.currentPeriodEnd)
              })}
            </p>
          )}
          <div className="flex items-center justify-between border-t pt-4">
            <span>{t('Total')}</span>
            <strong className="text-xl tabular-nums">{price(result.amount, result.currency)}</strong>
          </div>
          <p className="text-xs text-muted-foreground">
            {t('Alipay opens in your browser. Return here to check the payment status.')}
          </p>
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          {t('Cancel')}
        </Button>
        <Button
          type="button"
          disabled={busy || !result}
          onClick={() => result && onPay(product, result.amount, result.idempotencyKey)}
        >
          {t('Pay with Alipay')}
        </Button>
      </div>
    </div>
  )
}

export function BillingPanel({
  catalog,
  refresh,
  onRefresh
}: {
  catalog: Catalog
  refresh: number
  onRefresh: () => void
}) {
  const { generation } = catalog
  const [purchase, setPurchase] = useState<Product>()
  const [skip, setSkip] = useState(0)
  const [revision, setRevision] = useState(0)
  const [tracked, setTracked] = useState<Payment>()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState('')
  const orders = useUsageResource([generation, refresh, revision, skip].join('/'), () =>
    invoke('billingOrders', { generation, skip })
  )
  const update = () => setRevision((n) => n + 1)
  const redraw = useRef(onRefresh)
  redraw.current = onRefresh
  const watching = tracked && pending(tracked.order) ? tracked.order.id : undefined
  useEffect(() => {
    if (!watching) return
    let active = true,
      checking = false,
      attempts = 0
    const check = async () => {
      if (checking) return
      checking = true
      try {
        const order = await invoke('billingOrder', { generation, id: watching })
        if (!active) return
        setTracked((previous) => (previous?.order.id === watching ? { ...previous, order } : previous))
        if (!pending(order)) {
          update()
          if (order.status === 'fulfilled') redraw.current()
        }
      } catch {
        // A failed status read is not a failed payment. Keep the order available for manual refresh.
      } finally {
        checking = false
      }
    }
    void check()
    const stop = subscribeAppActivation(() => void check())
    const interval = window.setInterval(() => {
      if (++attempts <= 15) void check()
      else window.clearInterval(interval)
    }, 4000)
    return () => {
      active = false
      stop()
      window.clearInterval(interval)
    }
  }, [generation, watching, refresh])

  async function pay(start: () => Promise<Payment>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const payment = await start()
      setTracked(payment)
      setPurchase(undefined)
      setSkip(0)
      if (payment.order.status === 'fulfilled') onRefresh()
    } catch {
      setError(t('Payment could not be confirmed. Check your orders before trying again.'))
    } finally {
      lock.current = false
      setBusy(false)
      update()
    }
  }
  return (
    <div className="space-y-6 text-sm">
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {tracked && !purchase && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted p-3">
          <span className="break-all">
            {tracked.order.subject || tracked.order.orderNo} · {status(tracked.order)}
          </span>
          {!tracked.opened && tracked.order.status === 'pending' && (
            <p className="text-muted-foreground">{t('Could not open Alipay. Continue from your orders.')}</p>
          )}
          <Button variant="outline" size="sm" type="button" onClick={onRefresh}>
            {t('Refresh usage')}
          </Button>
        </div>
      )}
      {purchase ? (
        <Checkout
          item={purchase}
          generation={generation}
          organization={catalog.organization}
          busy={busy}
          onCancel={() => {
            setPurchase(undefined)
            setError('')
          }}
          onPay={(product, amount, idempotencyKey) =>
            void pay(() => invoke('billingPurchase', { generation, product, amount, idempotencyKey }))
          }
        />
      ) : (
        <>
          {catalog.disabledReason && <p className="text-muted-foreground">{reason(catalog.disabledReason)}</p>}
          {!catalog.products.length && <p>{t('No products available.')}</p>}
          {[false, true].map((points) => {
            const items = catalog.products.filter((p) => (p.action === 'recharge') === points)
            return (
              items.length > 0 && (
                <section key={String(points)} className="space-y-3">
                  <h3 className="font-semibold">{t(points ? 'Buy points' : 'Membership plans')}</h3>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
                    {items.map((p) => (
                      <div key={p.id} className="flex min-w-0 flex-col gap-2 rounded-2xl border p-4">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <strong className="break-words">{p.name}</strong>
                          {p.current && (
                            <span className="rounded-full bg-muted px-2 py-1 text-xs">{t('Current plan')}</span>
                          )}
                        </div>
                        <div>
                          <span className="text-xl font-semibold tabular-nums">{price(p.price, p.currency)}</span>
                          {!points && <span className="text-xs text-muted-foreground"> / {t('Month')}</span>}
                        </div>
                        <p>
                          {p.points === null
                            ? t('No allowance limit')
                            : t('{{points}} points', { points: formatNumber(p.points) })}
                        </p>
                        {p.description && <p className="break-words text-xs text-muted-foreground">{p.description}</p>}
                        {!p.canPurchase && p.disabledReason && !catalog.disabledReason && (
                          <p className="text-xs text-muted-foreground">{reason(p.disabledReason)}</p>
                        )}
                        <div className="mt-auto pt-2">
                          <Button
                            variant={p.current ? 'default' : 'outline'}
                            className="w-full"
                            type="button"
                            disabled={busy || !p.canPurchase}
                            onClick={() => {
                              setPurchase(p)
                              setError('')
                            }}
                          >
                            {t(actions[p.action])}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )
            )
          })}
        </>
      )}
      <section className="space-y-3">
        <h3 className="font-semibold">{t('Orders')}</h3>
        <UsageState {...orders} onRetry={update}>
          {!orders.data?.items.length && <p className="text-muted-foreground">{t('No orders yet.')}</p>}
          <div className="divide-y">
            {orders.data?.items.map((order) => (
              <div key={order.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="break-words font-medium">{order.subject || order.orderNo}</p>
                  <p className="break-all text-xs text-muted-foreground">
                    {formatDate(order.createdAt, true)} · {order.boundOrganizationLabel} · {order.orderNo}
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  {price(order.amount, order.currency)}
                  <p className="text-xs text-muted-foreground">{status(order)}</p>
                </div>
                {order.canContinuePayment && (
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    disabled={busy || !!purchase}
                    onClick={() => void pay(() => invoke('billingContinue', { generation, id: order.id }))}
                  >
                    {t('Continue payment')}
                  </Button>
                )}
              </div>
            ))}
          </div>
          {orders.data && orders.data.total > 20 && (
            <div className="flex justify-end gap-2">
              <Button variant="outline" type="button" disabled={!skip} onClick={() => setSkip(skip - 20)}>
                {t('Previous')}
              </Button>
              <Button
                variant="outline"
                type="button"
                disabled={skip + 20 >= orders.data.total}
                onClick={() => setSkip(skip + 20)}
              >
                {t('Next')}
              </Button>
            </div>
          )}
        </UsageState>
      </section>
    </div>
  )
}
