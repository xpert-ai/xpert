const { z } = require('zod/v3')
const { invalidatePlan } = require('./plan-cache.cjs')
const { randomUUID } = require('node:crypto')
const { usageContext, scoped } = require('./usage-context.cjs')
const id = z.string().uuid()
const amount = z.union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)]).pipe(z.coerce.number().finite().nonnegative())
const money = { amount, currency: z.string().regex(/^[A-Z]{3}$/) }
const item = z
  .object({
    type: z.enum(['membership_periods', 'membership_upgrade', 'personal_points']),
    productId: id,
    months: z.number().int().min(1).max(120).optional()
  })
  .strict()
  .refine((value) => (value.type === 'membership_periods') === (value.months !== undefined))
const quoteSchema = z.object({
  ...money,
  type: z.string(),
  productId: id,
  pointsDelta: z.number().nullish(),
  currentPeriodEnd: z.string().nullish()
})
const orderSchema = z.object({
  id,
  orderNo: z.string(),
  orderType: z.string(),
  ...money,
  channel: z.string(),
  status: z.string(),
  subject: z.string().nullish(),
  boundOrganizationId: z.string().nullish(),
  boundOrganizationLabel: z.string().nullish(),
  createdAt: z.string(),
  canContinuePayment: z.boolean()
})
const reference = z.object({ ...scoped, id }).strict()
const product = {
  id,
  name: z.string(),
  price: amount,
  currency: z.union([money.currency, z.literal('')]),
  canPurchase: z.boolean(),
  disabledReason: z.string().nullish(),
  description: z.string().nullish()
}
const catalogSchema = z.object({
  context: z.object({
    userId: z.string(),
    tenantId: z.string(),
    boundOrganizationId: z.string().nullable(),
    boundOrganizationLabel: z.string().nullish(),
    purchaseEnabled: z.boolean(),
    canPurchase: z.boolean(),
    disabledReason: z.string().nullish(),
    currentPlanId: z.string().nullable()
  }),
  plans: z.array(
    z.object({
      ...product,
      name: z.string().optional(),
      planId: id,
      action: z.enum(['subscribe', 'renew', 'upgrade', 'none']),
      plan: z.object({
        name: z.string(),
        description: z.string().nullish(),
        includedPoints: amount.nullable()
      })
    })
  ),
  pointPackages: z.array(z.object({ ...product, points: z.coerce.number().positive() }))
})

function createBillingMethods(ClientError) {
  function order(ctx, value) {
    const { boundOrganizationId, ...data } = orderSchema.parse(value)
    const local = ctx.organizationId === boundOrganizationId
    return {
      ...data,
      canContinuePayment:
        local &&
        data.currency === 'CNY' &&
        data.channel === 'alipay' &&
        data.status === 'pending' &&
        data.canContinuePayment
    }
  }
  async function payment(service, ctx, result, expected) {
    const summary = order(ctx, result.order)
    invalidatePlan(service)
    const action = result.paymentAction
    let opened = false
    if (
      summary.status === 'pending' &&
      summary.channel === 'alipay' &&
      summary.currency === 'CNY' &&
      result.order.boundOrganizationId === ctx.organizationId &&
      summary.amount === expected.amount &&
      (expected.id ? summary.id === expected.id : summary.orderType === expected.type) &&
      action?.kind === 'redirect' &&
      service.openPayment
    ) {
      try {
        const url = new URL(action.url)
        if (
          ['https://openapi.alipay.com', 'https://openapi-sandbox.dl.alipaydev.com'].includes(url.origin) &&
          url.protocol === 'https:' &&
          !url.username &&
          !url.password &&
          url.pathname === '/gateway.do' &&
          !url.hash
        ) {
          await service.openPayment(url.href)
          opened = true
        }
      } catch {
        /* The order is still available in history if browser launch fails. */
      }
    }
    return { order: summary, opened }
  }
  return {
    async billingCatalog() {
      const ctx = usageContext(this, ClientError)
      let raw
      try {
        raw = await ctx.request('billing/catalog')
      } catch (error) {
        if ([403, 404].includes(error.status)) return null
        throw error
      }
      if (!raw || raw.context?.purchaseEnabled === false) return null
      const { context, plans, pointPackages } = catalogSchema.parse(raw)
      if (
        context.userId !== ctx.userId ||
        context.tenantId !== ctx.tenantId ||
        context.boundOrganizationId !== ctx.organizationId
      )
        throw new ClientError('The session changed. Please retry.', 409)
      const channels = await ctx.request('billing/channels')
      const available = channels.some((c) => c.channel === 'alipay' && c.enabled === true)
      return {
        generation: ctx.generation,
        organization: context.boundOrganizationLabel,
        disabledReason: context.disabledReason || (!available ? 'payment_channel_unavailable' : null),
        products: [
          ...plans.map(({ plan, planId, id, action, price, currency, canPurchase, disabledReason }) => ({
            id,
            action,
            price,
            currency,
            canPurchase,
            disabledReason,
            name: plan.name,
            description: plan.description,
            current: planId === context.currentPlanId,
            points: plan.includedPoints
          })),
          ...pointPackages.map((pack) => ({ ...pack, action: 'recharge' }))
        ].map((p) => ({
          ...p,
          canPurchase: available && context.canPurchase && p.canPurchase && p.currency === 'CNY' && p.action !== 'none'
        }))
      }
    },
    async billingQuote(input) {
      const { generation, product } = z
        .object({ ...scoped, product: item })
        .strict()
        .parse(input)
      const ctx = usageContext(this, ClientError, generation)
      const quote = quoteSchema.parse(await ctx.request('billing/quote', 'POST', product))
      if (quote.productId !== product.productId || quote.type !== product.type || quote.currency !== 'CNY')
        throw new ClientError('Invalid usage response. Please retry.', 502)
      return { ...quote, idempotencyKey: randomUUID() }
    },
    async billingPurchase(input) {
      const { generation, product, idempotencyKey, amount } = z
        .object({ ...scoped, product: item, idempotencyKey: id, amount: z.number().finite().nonnegative() })
        .strict()
        .parse(input)
      const ctx = usageContext(this, ClientError, generation)
      const result = await ctx.request('billing/orders', 'POST', { ...product, idempotencyKey, channel: 'alipay' })
      return payment(this, ctx, result, { amount, type: product.type })
    },
    async billingOrders(input) {
      const { generation, skip } = z
        .object({ ...scoped, skip: z.number().int().nonnegative() })
        .strict()
        .parse(input)
      const ctx = usageContext(this, ClientError, generation)
      const page = await ctx.request('billing/orders?$take=20&$skip=' + skip)
      return { items: page.items.map((o) => order(ctx, o)), total: z.number().int().nonnegative().parse(page.total) }
    },
    async billingOrder(input) {
      const { generation, id } = reference.parse(input)
      const ctx = usageContext(this, ClientError, generation)
      const current = order(ctx, await ctx.request('billing/orders/' + id))
      if (current.status === 'fulfilled') invalidatePlan(this)
      return current
    },
    async billingContinue(input) {
      const { generation, id } = reference.parse(input)
      const ctx = usageContext(this, ClientError, generation)
      const current = order(ctx, await ctx.request('billing/orders/' + id))
      if (current.id !== id || current.currency !== 'CNY' || !current.canContinuePayment)
        throw new ClientError('This order cannot be paid. Refresh your orders.', 409)
      return payment(this, ctx, await ctx.request('billing/orders/' + id + '/continue', 'POST', {}), current)
    }
  }
}
module.exports = { createBillingMethods }
