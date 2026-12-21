const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { DEFAULT_MODEL_DEFINITIONS } = require('@xpert-ai/contracts')
const { DesktopService } = require('../electron/service.cjs')
const { dispatch } = require('../electron/dispatch.cjs')

const userId = 'user',
  tenantId = 'tenant',
  organizationId = 'org'
const providerId = randomUUID(),
  id = randomUUID(),
  planId = randomUUID(),
  productId = randomUUID()
const ref = { generation: 0, id }
function fixture(reply) {
  const calls = [],
    opened = []
  const host = new DesktopService({
    openPayment: async (url) => opened.push(url),
    fetcher: async (url, options) => {
      const { pathname, searchParams } = new URL(url)
      const call = {
        path: pathname.slice('/api/'.length),
        params: searchParams,
        method: options.method,
        body: options.body && JSON.parse(options.body)
      }
      calls.push(call)
      assert.equal(options.headers['tenant-id'], tenantId)
      assert.equal(options.headers['organization-id'], organizationId)
      assert.equal(options.headers['x-scope-level'], 'organization')
      const value = await reply(call)
      return value instanceof Response ? value : Response.json(value)
    }
  })
  host.credentials = { token: 'test', tenantId, organizationId }
  host.profile = { user: { id: userId, tenantId }, organizationId, organizations: [{ id: organizationId }] }
  return { host, calls, opened }
}

const context = {
  tenantId,
  userId,
  boundOrganizationId: organizationId,
  purchaseEnabled: true,
  canPurchase: true,
  currentPlanId: planId
}
const plan = {
  id: productId,
  planId,
  plan: { name: 'Pro', includedPoints: 100 },
  price: 9,
  currency: 'CNY',
  action: 'renew',
  canPurchase: true
}
const pack = { id: randomUUID(), name: 'Extra', points: 500, price: 20, currency: 'CNY', canPurchase: true }
const order = {
  id,
  orderNo: 'test',
  boundOrganizationId: organizationId,
  amount: 18,
  currency: 'CNY',
  channel: 'alipay',
  orderType: 'membership_periods',
  status: 'pending',
  createdAt: new Date().toISOString(),
  canContinuePayment: true
}
const product = { type: 'membership_periods', productId, months: 2 }
const checkout = { generation: 0, product, idempotencyKey: randomUUID(), amount: 18 }
const url = 'https://openapi.alipay.com/gateway.do?test=fixture'
const paymentAction = { kind: 'redirect', url }

test('billing availability follows organization access and enabled channels', async () => {
  for (const status of [403, 404]) {
    const { host } = fixture(() => new Response(null, { status }))
    assert.equal(await host.billingCatalog(), null)
  }
  const { host, calls } = fixture(({ path }) =>
    path === 'billing/channels'
      ? [{ channel: 'alipay', enabled: true }]
      : { context, plans: [plan], pointPackages: [pack] }
  )
  const catalog = await host.billingCatalog()
  assert.deepEqual(
    catalog.products.map((p) => [p.name, p.action, p.canPurchase]),
    [
      ['Pro', 'renew', true],
      ['Extra', 'recharge', true]
    ]
  )
  assert.equal(catalog.products[0].current, true)
  assert.equal(calls.length, 2)
  const absent = fixture(() => ({ context: { purchaseEnabled: false } }))
  assert.equal(await absent.host.billingCatalog(), null)
  const disabled = fixture(({ path }) =>
    path === 'billing/channels' ? [] : { context, plans: [plan], pointPackages: [] }
  )
  assert.equal((await disabled.host.billingCatalog()).products[0].canPurchase, false)
  const other = fixture(() => ({ context: { ...context, userId: 'other' }, plans: [], pointPackages: [] }))
  await assert.rejects(other.host.billingCatalog(), { status: 409 })
})

test('quotes, orders, retry identity, continuation and status do not expose payment data', async () => {
  const { host, opened, calls } = fixture(({ path, method, body }) => {
    if (path === 'billing/quote') return { ...body, amount: 18, currency: 'CNY' }
    if (method === 'POST') return { order, paymentAction }
    if (path === 'billing/orders') return { items: [{ ...order, productSnapshot: { private: true } }], total: 1 }
    return order
  })
  for (const item of [
    product,
    { type: 'membership_upgrade', productId },
    { type: 'personal_points', productId: pack.id }
  ]) {
    const quote = await host.billingQuote({ generation: 0, product: item })
    assert.equal(quote.amount, 18)
    assert.deepEqual(calls.at(-1).body, item)
  }
  const result = await dispatch(host, 'billingPurchase', checkout)
  assert.equal(result.value.opened, true)
  assert.deepEqual(calls.at(-1).body, { ...product, idempotencyKey: checkout.idempotencyKey, channel: 'alipay' })
  assert.ok(!JSON.stringify(result).includes('gateway.do'))
  await host.billingContinue(ref)
  assert.deepEqual(opened, [url, url])
  assert.equal(calls.at(-1).path, 'billing/orders/' + id + '/continue')
  const history = await host.billingOrders({ generation: 0, skip: 20 })
  assert.equal(calls.at(-1).params.get('$skip'), '20')
  assert.ok(!('productSnapshot' in history.items[0]))
  assert.equal((await host.billingOrder(ref)).status, 'pending')
})

test('a failed order request is not replayed automatically and retries keep the same key', async () => {
  const { host, calls } = fixture(() => new Response(null, { status: 503 }))
  await assert.rejects(host.billingPurchase(checkout))
  assert.equal(calls.length, 1)
  await assert.rejects(host.billingPurchase(checkout))
  assert.equal(calls[1].body.idempotencyKey, calls[0].body.idempotencyKey)
})

test('payment only opens the approved HTTPS gateway for this organization and amount', async () => {
  for (const action of [
    { kind: 'form', action: url },
    ...[
      'file:///tmp/file',
      'https://openapi.alipay.com.example.org/gateway.do',
      'https://user@openapi.alipay.com/gateway.do',
      'https://openapi.alipay.com/redirect',
      'http://openapi.alipay.com/gateway.do',
      'https://openapi.alipay.com:8888/gateway.do'
    ].map((url) => ({ kind: 'redirect', url }))
  ]) {
    const { host, opened } = fixture(() => ({ order, paymentAction: action }))
    assert.equal((await host.billingPurchase(checkout)).opened, false)
    assert.deepEqual(opened, [])
  }
  const { host, opened } = fixture(() => ({ order, paymentAction }))
  assert.equal((await host.billingPurchase({ ...checkout, amount: 1 })).opened, false)
  assert.deepEqual(opened, [])
  const other = fixture(() => ({ ...order, boundOrganizationId: 'elsewhere' }))
  await assert.rejects(other.host.billingContinue(ref), { status: 409 })
  assert.equal(other.calls.length, 1)
})

const provider = 'test-provider'
const connection = {
  id,
  tenantId,
  organizationId,
  createdById: userId,
  name: 'Personal',
  visibility: 'private',
  enabled: true,
  modelProvider: { id: providerId, providerName: provider, copilotId: id, credentials: { key: 'sensitive' } }
}
const schema = {
  provider,
  label: { en_US: 'Test' },
  supported_model_types: ['llm'],
  configurate_methods: ['customizable-model'],
  provider_credential_schema: {
    credential_form_schemas: [
      { variable: 'key', type: 'secret-input', label: { en_US: 'Key' }, default: 'sensitive', required: true }
    ]
  }
}
const data = {
  generation: 0,
  provider,
  credentials: { key: 'sensitive' },
  validationTarget: { modelType: 'llm', model: 'test' }
}
test('private directories filter even for editors and never send credentials or foreign rows to the renderer', async () => {
  const items = [
    connection,
    ...[
      { visibility: 'organization' },
      { createdById: 'elsewhere' },
      { organizationId: 'other' },
      { tenantId: 'other' }
    ].map((v) => ({ ...connection, ...v }))
  ]
  const { host } = fixture(({ path }) => (path === 'copilot/providers' ? [schema] : { items }))
  const directory = await dispatch(host, 'personalConnections')
  assert.equal(directory.value.connections.length, 1)
  assert.equal(directory.value.providers[0].fields[0].label, 'Key')
  assert.ok(!JSON.stringify(directory).includes('sensitive'))
  assert.equal('providerId' in directory.value.connections[0], false)
})

test('named connections are validated, created private and edited by provider ID; lifecycle uses connection ID', async () => {
  let enabled = true
  const { host, calls } = fixture(({ path, body }) => {
    if (path === 'copilot/providers') return [schema]
    if (path === 'copilot') return { items: [{ ...connection, enabled }] }
    if (path.endsWith('credential-validation'))
      return { method: 'model', modelTypes: ['llm'], models: [data.validationTarget], credentials: data.credentials }
    if (path.endsWith('connection-settings')) return { updated: true }
    if (path === 'copilot/' + id && body) enabled = body.enabled
    return { ...connection.modelProvider }
  })
  const policy = await host.connectionValidation({ generation: 0, provider })
  assert.equal(policy.method, 'model')
  assert.equal('credentials' in policy, false)
  assert.equal(await host.checkConnection(data), true)
  const result = await dispatch(host, 'saveConnection', { ...data, connectionName: 'Extra' })
  assert.deepEqual(result.value, { id })
  assert.equal(calls.at(-1).body.visibility, 'private')
  assert.equal(calls.at(-1).method, 'POST')
  await host.saveConnection({ ...ref, provider, revision: '1.2', connectionName: 'Changed' })
  assert.equal(calls.at(-1).path, 'copilot-provider/' + providerId + '/connection-settings')
  assert.equal(calls.at(-1).method, 'PATCH')
  assert.deepEqual(calls.at(-1).body, { revision: '1.2', connectionName: 'Changed' })
  await assert.rejects(host.deleteConnection(ref), { status: 409 })
  await host.enableConnection({ ...ref, enabled: false })
  assert.deepEqual(calls.at(-1).body, { enabled: false })
  await host.deleteConnection(ref)
  assert.equal(calls.at(-1).method, 'DELETE')
  assert.equal(calls.at(-1).path, 'copilot/' + id)
})

test('session changes, foreign records and injected fields fail before a write', async () => {
  const { host, calls } = fixture(() => ({ items: [{ ...connection, visibility: 'organization' }] }))
  for (const method of ['deleteConnection', 'connectionModels', 'discoverConnectionModels'])
    await assert.rejects(host[method](ref), { status: 403 })
  await assert.rejects(host.enableConnection({ ...ref, enabled: false }), { status: 403 })
  await assert.rejects(host.saveConnection({ ...ref, provider, revision: '1.2', connectionName: 'Edited' }), {
    status: 403
  })
  await assert.rejects(host.saveConnection({ ...data, id, connectionName: 'Edited' }))
  await assert.rejects(host.connectionSettings({ ...ref, provider }), { status: 403 })
  await assert.rejects(host.checkConnection({ ...ref, provider, revision: '1.2' }), { status: 403 })
  assert.ok(calls.every((c) => c.path === 'copilot' && c.method === 'GET'))
  const count = calls.length
  await assert.rejects(host.saveConnection({ ...data, connectionName: 'Other', visibility: 'organization' }))
  await assert.rejects(host.billingQuote({ generation: 0, product: { ...product, months: 121 } }))
  host.generation++
  await assert.rejects(host.billingPurchase(checkout), { status: 409 })
  await assert.rejects(host.checkConnection(data), { status: 409 })
  assert.equal(calls.length, count)
  const switched = fixture(() => {
    switched.host.generation++
    return { items: [connection] }
  })
  await assert.rejects(switched.host.enableConnection({ ...ref, enabled: false }), { status: 409 })
  assert.equal(switched.calls.length, 1)
})

test('configured models preserve explicit empty selection and import public model configuration only', async () => {
  const model = { model: 'example', modelType: 'llm' }
  const { host, calls } = fixture(({ path, method }) => {
    if (path === 'copilot') return { items: [connection] }
    if (path === 'copilot/providers') return [schema]
    if (method === 'POST') return { added: 1, skipped: 0 }
    if (path.endsWith('/model'))
      return {
        builtin: [{ model: 'hidden', model_type: 'llm' }],
        custom: [
          { modelName: 'example', modelType: 'llm', modelProperties: { key: 'sensitive' } },
          { modelName: 'invalid', modelType: 'llm', isValid: false }
        ],
        enabledModels: [],
        modelDiscovery: { mode: 'configured', availableModelIds: [] },
        discoverySupported: true
      }
    if (path.endsWith('/model-discovery'))
      return {
        models: [
          { ...model, available: true, configured: false, modelProperties: { key: 'sensitive' } },
          { ...model, available: false }
        ]
      }
    return {}
  })
  const catalog = await host.connectionModels(ref)
  assert.deepEqual(catalog.models, [{ ...model, label: 'example', enabled: false }])
  const found = await host.discoverConnectionModels(ref)
  assert.equal(found.length, 1)
  assert.ok(!JSON.stringify(found).includes('sensitive'))
  await host.importConnectionModels({ ...ref, models: [model] })
  assert.equal(calls.at(-1).body.models[0].configuration.modelType, 'llm')
  await host.enableConnectionModels({ ...ref, models: [model] })
  assert.equal(calls.at(-1).path, 'copilot-provider/' + providerId + '/enabled-models')
  assert.deepEqual(calls.at(-1).body, { models: [model] })
  await host.addConnectionModel({ ...ref, ...model, credentials: { key: 'test' } })
  assert.equal(calls.at(-1).body.modelName, 'example')
  assert.equal(calls.at(-1).body.providerName, provider)
})

test('credential rejection never echoes provider errors or field values', async () => {
  const { host } = fixture(({ path }) =>
    path === 'copilot/providers' ? [schema] : Response.json({ message: 'sensitive' }, { status: 400 })
  )
  const check = await dispatch(host, 'checkConnection', data)
  assert.equal(check.ok, false)
  assert.ok(!JSON.stringify(check).includes('sensitive'))
})

test('connection edits only expose declared public fields and preview a delta under the current account', async () => {
  const { host, calls } = fixture(({ path }) => {
    if (path === 'copilot') return { items: [connection] }
    if (path === 'copilot/providers')
      return [
        {
          ...schema,
          provider_credential_schema: {
            credential_form_schemas: [
              ...schema.provider_credential_schema.credential_form_schemas,
              { variable: 'endpoint', type: 'text-input' }
            ]
          }
        }
      ]
    if (path.endsWith('/test')) return { verified: true, key: 'sensitive' }
    return {
      revision: '1.2',
      connectionName: 'Personal',
      configuredSecrets: ['key'],
      endpointFields: ['endpoint'],
      values: { key: 'sensitive', other: 'sensitive', endpoint: 'local' },
      credentials: data.credentials
    }
  })
  const result = await dispatch(host, 'connectionSettings', { ...ref, provider })
  assert.deepEqual(result.value, {
    revision: '1.2',
    connectionName: 'Personal',
    configuredSecrets: ['key'],
    endpointFields: ['endpoint'],
    values: { endpoint: 'local' }
  })
  const update = { ...ref, provider, revision: '1.2' }
  assert.equal(await host.checkConnection(update), true)
  assert.equal(calls.at(-1).path, 'copilot-provider/' + providerId + '/connection-settings/test')
  assert.deepEqual(calls.at(-1).body, { revision: '1.2' })
  assert.equal(await host.checkConnection({ ...update, changes: { key: 'fixture', endpoint: null } }), true)
  assert.deepEqual(calls.at(-1).body, { revision: '1.2', changes: { key: 'fixture', endpoint: null } })
  await assert.rejects(host.checkConnection({ ...update, provider: 'other' }), { status: 403 })
})

const included = {
  key: 'model-key',
  channel: 'xpert',
  ownershipScope: 'tenant',
  copilotId: planId,
  provider,
  copilotName: 'Hosted',
  providerLabel: { en_US: 'Example' },
  model: 'base',
  modelType: 'llm',
  modelLabel: { en_US: 'Base' },
  planIncluded: true,
  allowed: true,
  credentials: { key: 'sensitive' },
  grant: { id: 'hidden' },
  copilotModelId: 'hidden'
}
test('plan connections only expose plan models, group by connection and keep quota and access separate', async () => {
  const items = [
    included,
    included,
    { ...included, modelType: 'tts', key: 'speech', unavailableReason: 'quota_exhausted' },
    { ...included, model: 'disabled', key: 'disabled', allowed: false, unavailableReason: 'model_disabled' },
    { ...included, model: 'unknown', key: 'unknown', unavailableReason: 'unrecognized' },
    { ...included, copilotId: productId, copilotName: 'Second', key: 'second' },
    ...[
      { ownershipScope: 'organization' },
      { channel: 'external_api' },
      { planIncluded: false, accessSource: 'grant' },
      { planIncluded: 'true' }
    ].map((overrides) => ({ ...included, ...overrides, model: 'not-in-plan', key: 'other' }))
  ]
  const { host, calls } = fixture(() => ({ items }))
  host.config.locale = 'en'
  const result = await dispatch(host, 'planConnections')
  assert.equal(result.ok, true)
  const [first, second] = result.value
  assert.equal(result.value.length, 2)
  assert.equal(first.name, 'Hosted')
  assert.equal(first.label, 'Example')
  assert.equal(second.name, 'Second')
  assert.equal(second.models.length, 1)
  assert.deepEqual(
    first.models.map((m) => [m.model, m.modelType, m.available, m.unavailableReason]),
    [
      ['base', 'llm', true, null],
      ['base', 'tts', false, 'quota_exhausted'],
      ['disabled', 'llm', false, 'model_disabled'],
      ['unknown', 'llm', false, null]
    ]
  )
  assert.equal(first.models[0].label, 'Base')
  assert.doesNotMatch(JSON.stringify(result), /sensitive|hidden|copilotId|credentials|not-in-plan/)
  assert.deepEqual(
    calls.map((c) => [c.method, c.path]),
    [['GET', 'model-access/catalog/plan']]
  )
})
test('plan records grant no private connection access and late results after organization changes are discarded', async () => {
  const { host, calls } = fixture(({ path }) => ({
    items: path === 'model-access/catalog/plan' ? [included] : [connection]
  }))
  for (const method of ['connectionModels', 'deleteConnection', 'discoverConnectionModels']) {
    await assert.rejects(host[method]({ ...ref, id: planId }), { status: 403 })
  }
  await assert.rejects(host.enableConnection({ ...ref, id: planId, enabled: true }), { status: 403 })
  await assert.rejects(host.connectionSettings({ ...ref, id: planId, provider }), { status: 403 })
  assert.ok(calls.every((c) => c.method === 'GET' && c.path === 'copilot'))
  const switched = fixture(() => {
    switched.host.profile = { ...switched.host.profile, organizationId: 'other' }
    return { items: [included] }
  })
  await assert.rejects(switched.host.planConnections(), { status: 409 })
})

test('plan reads coalesce and cache empty results for 30 seconds within one session and locale', async (t) => {
  const { host, calls } = fixture(() => ({ items: [] }))
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  await Promise.all([host.planConnections(), host.planConnections()])
  t.mock.timers.tick(29999)
  assert.deepEqual(await host.planConnections(), [])
  assert.equal(calls.length, 1)
  t.mock.timers.tick(1)
  await host.planConnections()
  assert.equal(calls.length, 2)
  await host.planConnections({ refresh: true })
  assert.equal(calls.length, 3)
  host.config.locale = 'ja'
  await host.planConnections()
  host.generation++
  await host.planConnections()
  host.profile.user.id = 'another-user'
  await host.planConnections()
  assert.equal(calls.length, 6)
  host.profile.organizationId = 'unauthorized'
  await assert.rejects(host.planConnections(), { status: 403 })
  assert.equal(calls.length, 6)
})

test('a fulfilled order invalidates even an in-flight plan read and late data cannot replace the new plan', async () => {
  const hold = Promise.withResolvers()
  let reads = 0
  const { host } = fixture(({ path }) => {
    if (path === 'billing/orders/' + id) return { ...order, status: 'fulfilled' }
    return ++reads === 1 ? hold.promise : { items: [included] }
  })
  const before = host.planConnections()
  await host.billingOrder(ref)
  assert.equal((await host.planConnections()).length, 1)
  hold.resolve({ items: [] })
  await before
  assert.equal((await host.planConnections()).length, 1)
  assert.equal(reads, 2)
})

test('only older servers fall back to the full catalog and a failed plan read is never cached', async () => {
  const { host, calls } = fixture(({ path }) =>
    path === 'model-access/catalog'
      ? { items: [included] }
      : new Response(null, { status: calls.length === 1 ? 403 : 404 })
  )
  await assert.rejects(host.planConnections(), { status: 403 })
  assert.equal((await host.planConnections()).length, 1)
  assert.deepEqual(
    calls.map((c) => c.path),
    ['model-access/catalog/plan', 'model-access/catalog/plan', 'model-access/catalog']
  )
})

test('organization defaults use scoped shared choices, reject stale input and save only changed roles', async () => {
  const binding = { copilotId: id, model: 'A', modelType: 'llm' }
  const catalog = {
    id,
    tenantId,
    organizationId,
    visibility: 'organization',
    enabled: true,
    name: 'Shared',
    providerWithModels: {
      provider: 'provider',
      models: [
        { model: 'A', model_type: 'llm' },
        { model: 'B', model_type: 'llm' }
      ]
    },
    defaultModels: { primary: binding }
  }
  const { host, calls } = fixture(({ path }) =>
    path === 'copilot/role-defaults/access'
      ? { canManage: true }
      : path === 'copilot/role-defaults/impact'
        ? [{ role: 'primary', assistants: 2, agents: 4, identity: 'omit' }]
        : path === 'copilot/role-defaults'
          ? [
              {
                role: 'primary',
                mode: 'inherit',
                binding: { ...binding, options: { secret: 'omit' } },
                available: true
              },
              { role: 'secondary', mode: 'disabled' },
              { role: 'reasoning', mode: 'legacy' },
              ...DEFAULT_MODEL_DEFINITIONS.slice(3).map(({ role }) => ({ role, mode: 'inherit' }))
            ]
          : [
              catalog,
              { ...catalog, id: randomUUID(), visibility: 'private' },
              { ...catalog, id: randomUUID(), organizationId: 'another' }
            ]
  )
  assert.equal((await dispatch(host, 'canManageOrganizationModels')).value, true)
  assert.deepEqual(
    calls.map((c) => c.path),
    ['copilot/role-defaults/access']
  )
  const { value: data } = await dispatch(host, 'organizationModels')
  assert.equal(data.defaults.length, 11)
  assert.equal(
    calls.some((c) => c.path.startsWith('copilot/management-models')),
    false
  )
  const { value: models } = await dispatch(host, 'organizationModelOptions', { generation: 0, role: 'primary' })
  assert.equal(models[0].provider.id, 'provider')
  assert.deepEqual(data.defaults[0].followers, { assistants: 2, agents: 4 })
  assert.equal(models.length, 2)
  assert.equal(data.defaults[0].id, models[0].id)
  assert.doesNotMatch(JSON.stringify([data, models]), /omit|copilotId/)
  const input = { generation: 0, defaults: [{ role: 'primary', mode: 'fixed', id: models[1].id }] }
  await dispatch(host, 'saveOrganizationModels', input)
  assert.deepEqual(calls.at(-1).body, {
    defaults: [{ role: 'primary', mode: 'fixed', binding: { ...binding, model: 'B' } }]
  })
  await assert.rejects(host.saveOrganizationModels({ ...input, defaults: [{ ...input.defaults[0], id: 'unknown' }] }))
  host.generation++
  await assert.rejects(host.saveOrganizationModels(input))
  assert.equal(calls.filter((call) => call.method === 'PUT').length, 1)
})
test('members cannot see, query or save defaults, including through direct IPC calls', async () => {
  const { host, calls } = fixture(() => Response.json({ message: 'Denied' }, { status: 403 }))
  assert.equal((await dispatch(host, 'canManageOrganizationModels')).value, false)
  await assert.rejects(host.organizationModels(), { status: 403 })
  await assert.rejects(host.organizationModelOptions({ generation: 0, role: 'embedding' }), { status: 403 })
  await assert.rejects(
    host.saveOrganizationModels({ generation: 0, defaults: [{ role: 'primary', mode: 'disabled' }] }),
    { status: 403 }
  )
  assert.deepEqual(
    calls.map((c) => c.path),
    ['copilot/role-defaults/access', 'copilot/role-defaults', 'copilot/management-models', 'copilot/role-defaults']
  )
  assert.ok(calls.every((c) => c.method === 'GET'))
})

test('all role defaults resolve by type including same-name models, and only fixed changes fetch catalogs', async () => {
  const types = [...new Set(DEFAULT_MODEL_DEFINITIONS.map((d) => d.modelType))]
  const { host, calls } = fixture(({ path }) =>
    path === 'copilot/role-defaults'
      ? []
      : [
          {
            id,
            tenantId,
            organizationId,
            visibility: 'organization',
            enabled: true,
            providerWithModels: {
              provider: 'shared',
              models: types.map((model_type) => ({ model_type, model: 'same-name' }))
            }
          }
        ]
  )
  const defaults = []
  for (const { role, modelType } of DEFAULT_MODEL_DEFINITIONS) {
    const options = await host.organizationModelOptions({ role, generation: 0 })
    assert.equal(calls.at(-1).path, 'copilot/management-models')
    assert.equal(calls.at(-1).params.get('type'), modelType)
    assert.equal(options.length, 1)
    defaults.push({ role, mode: 'fixed', id: options[0].id })
  }
  assert.equal(new Set(defaults.map((r) => r.id)).size, types.length)
  await assert.rejects(host.organizationModelOptions({ generation: 0, role: 'arbitrary' }))
  await assert.rejects(host.organizationModelOptions({ generation: 0, role: 'image', modelType: 'llm' }))
  await assert.rejects(host.organizationModelOptions({ generation: 1, role: 'image' }), { status: 409 })
  await assert.rejects(
    host.saveOrganizationModels({ generation: 0, defaults: [{ ...defaults[0], role: 'embedding' }] }),
    { status: 409 }
  )
  assert.ok(calls.every((c) => c.method !== 'PUT'))
  calls.length = 0
  await host.saveOrganizationModels({ generation: 0, defaults })
  assert.equal(calls.filter((c) => c.path.includes('management-models')).length, types.length)
  assert.deepEqual(
    calls.at(-1).body.defaults.map((row) => [row.role, row.binding.modelType]),
    DEFAULT_MODEL_DEFINITIONS.map((d) => [d.role, d.modelType])
  )
  calls.length = 0
  await host.saveOrganizationModels({
    generation: 0,
    defaults: [
      { role: 'rerank', mode: 'disabled' },
      { role: 'video', mode: 'inherit' }
    ]
  })
  assert.deepEqual(
    calls.map((c) => c.method),
    ['GET', 'PUT']
  )
})
