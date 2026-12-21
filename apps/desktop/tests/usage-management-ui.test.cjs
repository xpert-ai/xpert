const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const { JSDOM } = require('jsdom')
const { projectRenderer } = require('./helpers/project-renderer.cjs')

async function render(t, name, props, invoke) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const previous = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const root = require('react-dom/client').createRoot(document.getElementById('root'))
  t.after(async () => {
    await React.act(async () => root.unmount())
    dom.window.close()
    global.window = previous.window
    global.document = previous.document
    global.IS_REACT_ACT_ENVIRONMENT = previous.act
  })
  const folder = name === 'ModelConnections' ? '../model-connections/' : '../usage/'
  const { [name]: Component } = projectRenderer(folder + name, {
    i18n: { getLocale: () => 'en', t: (key, params) => key.replace(/\{\{(\w+)\}\}/g, (_, token) => params[token]) },
    host: { invoke, HostError: class extends Error {} },
    globals: { Event: dom.window.Event, Error },
    modules: {
      './UsageOverview': { UsageOverview: () => null },
      './UsageAnalytics': { UsageAnalytics: () => null },
      './UsageDetails': { UsageDetails: () => null }
    }
  })
  await React.act(async () => root.render(React.createElement(Component, props)))
  const button = (label) =>
    Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent === label || b.getAttribute('aria-label') === label
    )
  const click = (label) => React.act(async () => button(label).click())
  async function fill(input, value) {
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value)
      input.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
  return { button, click, fill }
}

test('model connections have their own settings menu and do not load with usage', async (t) => {
  const { settingsGroups } = projectRenderer('../settings/sections', {})
  const group = settingsGroups.find((g) => g.label === 'Connections & capabilities')
  assert.equal(group.items.find((item) => item.id === 'model-connections').label, 'Model connections')
  const calls = []
  const { button } = await render(t, 'UsageSettings', { signedIn: true }, async (method) => {
    calls.push(method)
    if (method === 'billingCatalog') return null
    throw new Error(method)
  })
  assert.equal(button('Membership plans'), undefined)
  assert.equal(button('Model connections'), undefined)
  assert.deepEqual(calls, ['billingCatalog'])
})

test('payment requires explicit confirmation and rechecks on activation without replaying the order', async (t) => {
  const catalog = {
    generation: 2,
    products: [
      { id: 'plan', name: 'Pro', action: 'upgrade', canPurchase: true, price: 15, currency: 'CNY', points: 5000 }
    ]
  }
  let requests = 0,
    paid = false,
    orders = 0,
    refreshed = 0
  const { click } = await render(t, 'UsageSettings', { signedIn: true }, async (method, input) => {
    if (method === 'billingCatalog') {
      refreshed++
      return catalog
    }
    if (method === 'billingOrders') {
      orders++
      return { items: [], total: 0 }
    }
    if (method === 'billingQuote') {
      assert.deepEqual(Object.keys(input.product).sort(), ['productId', 'type'])
      assert.equal(input.product.type, 'membership_upgrade')
      return { amount: 7, currency: 'CNY', idempotencyKey: 'intent', currentPeriodEnd: '2026-12-19' }
    }
    if (method === 'billingPurchase') {
      assert.equal(input.idempotencyKey, 'intent')
      assert.equal(input.amount, 7)
      requests++
      return { order: { id: 'order', status: 'pending' }, opened: true }
    }
    if (method === 'billingOrder') return { id: 'order', status: paid ? 'fulfilled' : 'pending' }
    throw new Error(method)
  })
  assert.equal(orders, 0)
  await click('Membership plans')
  await click('Upgrade')
  assert.equal(requests, 0)
  await click('Pay with Alipay')
  assert.equal(requests, 1)
  await click('Overview')
  paid = true
  await React.act(async () => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
      document.dispatchEvent(new window.Event('visibilitychange'))
    }
  })
  assert.equal(refreshed, 2)
  assert.equal(requests, 1)
  await click('Membership plans')
  assert.match(document.body.textContent, /Fulfilled/)
})

test('editing a dynamic field invalidates the credential check and hidden fields are excluded', async (t) => {
  const fields = [
    {
      variable: 'mode',
      label: 'Mode',
      type: 'select',
      default: 'a',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' }
      ]
    },
    {
      variable: 'endpoint',
      label: 'Endpoint',
      type: 'text-input',
      default: 'example',
      options: [],
      show_on: [{ variable: 'mode', value: 'b' }]
    }
  ]
  const provider = { provider: 'example', label: 'Example', modelTypes: ['llm'], fields, modelScoped: false }
  const attempts = []
  const { button, click } = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method, input) => {
    if (method === 'planConnections') return []
    if (method === 'personalConnections') return { generation: 7, providers: [provider], connections: [] }
    if (method === 'connectionValidation') return { method: 'provider' }
    if (method === 'checkConnection') {
      attempts.push(input.credentials)
      return true
    }
    throw new Error(method)
  })
  async function choose(index, value) {
    await React.act(async () => {
      const select = document.querySelectorAll('select')[index]
      select.value = value
      select.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
  }
  await click('Connect to Example')
  assert.equal(button('Save connection').disabled, true)
  await click('Test connection')
  assert.equal(attempts[0].endpoint, undefined)
  assert.equal(button('Save connection').disabled, false)
  await choose(0, '1')
  assert.equal(button('Save connection').disabled, true)
  await click('Test connection')
  assert.equal(attempts[1].endpoint, 'example')
})

test('sidebar distinguishes an exhausted plan from a small remainder, a failed request and unlimited usage', async (t) => {
  let membership = { status: 'active', pointsGranted: 1000, pointsRemaining: 0 }
  await render(t, 'UsageButton', { compact: false, onManage() {} }, async () => {
    if (!membership) throw new Error('offline')
    return membership
  })
  const button = document.querySelector('button')
  const refresh = () => React.act(async () => window.dispatchEvent(new window.Event('xpert:usage-changed')))
  assert.match(button.className, /destructive/)
  membership = { ...membership, pointsRemaining: 1 }
  await refresh()
  assert.match(button.className, /amber/)
  membership = null
  await refresh()
  assert.match(button.title, /Usage unavailable/)
  membership = { status: 'active', pointsGranted: null, pointsRemaining: null }
  await refresh()
  assert.match(button.title, /No allowance limit/)
  membership = { personalPointsOnly: true }
  await refresh()
  assert.match(button.title, /Personal points/)
})

const example = {
  provider: 'example-api',
  label: 'Example',
  modelTypes: ['llm', 'tts', 'rerank'],
  modelScoped: true,
  fields: [],
  modelFields: [],
  custom: true
}
const personal = { id: 'mine', provider: example.provider, name: 'Personal', enabled: true, valid: true }
const directory = { generation: 3, providers: [example], connections: [personal] }

test('the provider grid is searchable by identifier and localized capability without probing every provider', async (t) => {
  const calls = []
  const { button, click, fill } = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method) => {
    calls.push(method)
    if (method === 'planConnections') return []
    return {
      ...directory,
      connections: [],
      providers: [example, { ...example, provider: 'chat', label: 'Chat', modelTypes: ['llm'] }]
    }
  })
  const search = document.querySelector('input[type=search]')
  assert.equal(document.querySelectorAll('img').length, 2)
  await fill(search, 'EXAMPLE-API')
  assert.ok(button('Connect to Example'))
  assert.equal(button('Connect to Chat'), undefined)
  await fill(search, 'reranking')
  assert.match(button('Connect to Example').textContent, /Reranking/)
  await click('Connect to Example')
  assert.match(document.body.textContent, /Add credentials for each model after saving/)
  assert.equal(button('Test connection'), undefined)
  await click('Cancel')
  assert.equal(document.querySelector('[role=dialog]'), null)
  assert.equal(search.value, 'reranking')
  await fill(search, 'unknown')
  assert.match(document.body.textContent, /No matching providers/)
  await click('Clear search')
  assert.equal(document.querySelectorAll('img').length, 2)
  assert.deepEqual(calls.sort(), ['canManageOrganizationModels', 'personalConnections', 'planConnections'])
  assert.doesNotMatch(document.body.textContent, /Included in your plan/)
})

test('model-scoped save opens the new connection and preserves filters and hidden enabled models on changes', async (t) => {
  let saved = false
  const selections = []
  const { click, fill, button } = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method, input) => {
    if (method === 'planConnections') return []
    if (method === 'personalConnections') return saved ? directory : { ...directory, connections: [] }
    if (method === 'saveConnection') {
      assert.equal(input.provider, example.provider)
      assert.equal(input.generation, 3)
      saved = true
      return { id: personal.id }
    }
    if (method === 'connectionModels')
      return {
        models: [
          { model: 'one', label: 'One', modelType: 'llm', enabled: true },
          { model: 'two', label: 'Two', modelType: 'llm', enabled: false }
        ]
      }
    if (method === 'enableConnectionModels') {
      selections.push(Array.from(input.models, (m) => m.model))
      return
    }
    throw new Error(method)
  })
  await click('Connect to Example')
  await click('Save connection')
  const search = document.querySelector('[role=dialog] input[type=search]')
  await fill(search, 'two')
  assert.equal(button('Enable one'), undefined)
  await click('Enable two')
  assert.equal(search.value, 'two')
  assert.match(document.body.textContent, /2 of 2 enabled/)
  assert.equal(button('Enable two').getAttribute('aria-checked'), 'true')
  await click('Enable two')
  assert.deepEqual(selections, [['one', 'two'], ['one']])
})

test('connections can be edited and must be disabled and confirmed before deletion', async (t) => {
  let connection = personal
  const { button, click } = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method, input) => {
    if (method === 'planConnections') return []
    if (method === 'personalConnections') return { ...directory, connections: connection ? [connection] : [] }
    if (method === 'connectionSettings')
      return { revision: '1.2', connectionName: 'Personal', values: {}, configuredSecrets: [], endpointFields: [] }
    if (method === 'enableConnection') {
      connection = { ...connection, enabled: input.enabled }
      return
    }
    if (method === 'deleteConnection') {
      assert.equal(input.id, personal.id)
      connection = null
      return
    }
    throw new Error(method)
  })
  await click('Actions for Personal')
  assert.ok(button('Delete').disabled)
  await click('Edit connection')
  assert.equal(document.querySelector('[role=dialog] input').value, 'Personal')
  await click('Cancel')
  await click('Enable Personal')
  await click('Actions for Personal')
  await click('Delete')
  assert.ok(connection)
  await click('Confirm deletion')
  assert.equal(connection, null)
  assert.ok(button('Connect to Example'))
})

test('the model page can retry a failed request and explains a missing provider catalog', async (t) => {
  let requests = 0
  const { click } = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method) => {
    if (method === 'planConnections') return []
    assert.equal(method, 'personalConnections')
    if (!requests++) throw new Error('offline')
    return { ...directory, providers: [], connections: [] }
  })
  assert.match(document.body.textContent, /Could not load connections/)
  await click('Retry')
  assert.match(document.body.textContent, /No model providers installed/)
})

test('the shared schema renders secret fields, validates required and length, and invalidates a successful test on edit', async (t) => {
  const fields = [
    {
      variable: 'key',
      label: 'Access key',
      type: 'secret-input',
      required: true,
      default: 'ignored',
      max_length: 8,
      options: []
    },
    { variable: 'rate', label: 'Rate', type: 'float', default: '1.5', options: [] }
  ]
  const requests = []
  const { button, click, fill } = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method, input) => {
    if (method === 'planConnections') return []
    if (method === 'personalConnections')
      return { ...directory, connections: [], providers: [{ ...example, modelScoped: false, fields }] }
    if (method === 'connectionValidation') return { method: 'provider' }
    if (method === 'checkConnection') {
      requests.push(input.credentials)
      return true
    }
    throw Error(method)
  })
  await click('Connect to Example')
  const key = document.querySelector('input[aria-label="Access key"]')
  const rate = document.querySelector('input[aria-label="Rate"]')
  assert.equal(key.type, 'password')
  assert.equal(key.value, '')
  assert.equal(key.autocomplete, 'new-password')
  assert.ok(button('Test connection').disabled)
  assert.equal(document.querySelector('[role="alert"]'), null)
  await React.act(async () => key.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true })))
  assert.match(document.querySelector('[role="alert"]').textContent, /required/)
  assert.equal(rate.value, '1.5')
  await fill(key, 'too-long-for-this-field')
  assert.ok(button('Test connection').disabled)
  await fill(key, 'fixture')
  await fill(rate, '')
  assert.equal(rate.value, '')
  await click('Test connection')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].rate, undefined)
  assert.equal(button('Save connection').disabled, false)
  await fill(key, 'changed')
  assert.ok(button('Save connection').disabled)
})

test('credential schema resolves duplicate model fields, typed options and hidden dependencies before submitting', () => {
  const { resolveCredentialForm } = projectRenderer('../model-connections/credential-schema', {})
  const field = (variable, type, extra = {}) => ({ variable, type, label: variable, options: [], ...extra })
  const when = (variable, value) => [{ variable, value }]
  const fields = [
    field('option', 'select', {
      required: true,
      default: false,
      options: [
        { label: 'False', value: false, show_on: when('flag', 'false') },
        { label: 'Zero', value: 0, show_on: when('flag', 'true') }
      ]
    }),
    field('detail', 'text', { show_on: when('protocol', 'custom') }),
    field('protocol', 'text-input', { show_on: when('__model_type', 'llm') }),
    field('size', 'int', { required: true, default: '20', show_on: when('__model_type', 'llm') }),
    field('size', 'int', { required: true, default: 10, show_on: when('__model_type', 'rerank') }),
    field('flag', 'boolean')
  ]
  const draft = { protocol: 'custom', detail: 'abc', unknown: 'discard' }
  const chat = resolveCredentialForm(fields, draft, 'llm')
  assert.equal(chat.schema.properties.detail['x-ui'].component, 'textarea')
  assert.equal(chat.valid, true)
  assert.deepEqual({ ...chat.credentials }, { detail: 'abc', protocol: 'custom', size: 20, option: false, flag: false })
  assert.equal(resolveCredentialForm(fields, { ...draft, size: 1.5 }, 'llm').valid, false)
  const invalid = resolveCredentialForm(fields, { ...draft, flag: true, option: false }, 'rerank')
  assert.equal(invalid.valid, false)
  assert.equal('option' in invalid.credentials, false)
  assert.deepEqual(Array.from(invalid.schema.properties.option.enum), [0])
  const rerank = resolveCredentialForm(fields, { ...draft, flag: true, option: 0 }, 'rerank')
  assert.equal(rerank.valid, true)
  assert.deepEqual({ ...rerank.credentials }, { size: 10, option: 0, flag: true })
})

async function existingEditor(t) {
  const calls = []
  const ui = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method, input) => {
    if (method === 'planConnections') return []
    if (method === 'personalConnections')
      return {
        ...directory,
        providers: [
          {
            ...example,
            modelScoped: false,
            fields: [
              { variable: 'key', type: 'secret-input', label: 'API Key', options: [], required: true },
              { variable: 'host', type: 'text-input', label: 'Host', options: [] },
              { variable: 'group', type: 'text-input', label: 'Group', options: [] }
            ]
          }
        ]
      }
    if (method === 'connectionSettings')
      return {
        revision: '1.2',
        connectionName: 'Personal',
        values: { host: 'original', group: 'team' },
        configuredSecrets: ['key'],
        endpointFields: ['host']
      }
    if (method === 'connectionValidation') return { method: 'provider' }
    if (method === 'canManageOrganizationModels') return false
    calls.push({ method, ...input })
    if (method === 'checkConnection') return true
    if (method === 'saveConnection') return { id: personal.id }
    throw Error(method)
  })
  await ui.click('Actions for Personal')
  await ui.click('Edit connection')
  return { ...ui, calls, field: (label) => document.querySelector('input[aria-label="' + label + '"]') }
}
test('existing key stays masked, can be tested unchanged and rename saves no credentials', async (t) => {
  const { button, click, fill, calls, field } = await existingEditor(t)
  assert.equal(field('Host').value, 'original')
  assert.equal(field('API Key'), null)
  assert.ok(button('Replace key'))
  assert.ok(button('Save connection').disabled)
  await click('Test connection')
  assert.equal(calls[0].id, personal.id)
  assert.equal(calls[0].changes, undefined)
  await click('Replace key')
  assert.equal(field('API Key').value, '')
  await fill(field('API Key'), 'fixture')
  await fill(field('API Key'), '')
  assert.ok(button('Test connection').disabled)
  await click('Cancel replacement')
  assert.equal(field('API Key'), null)
  await fill(document.querySelector('[role=dialog] input'), 'Renamed')
  assert.equal(button('Save connection').disabled, false)
  await click('Save connection')
  assert.deepEqual(calls[1], {
    method: 'saveConnection',
    generation: 3,
    provider: example.provider,
    id: personal.id,
    revision: '1.2',
    connectionName: 'Renamed'
  })
})
test('ordinary edits and key replacements require a fresh check and only send the changes', async (t) => {
  const { button, click, fill, calls, field } = await existingEditor(t)
  await fill(field('Group'), 'updated')
  assert.ok(button('Save connection').disabled)
  await click('Test connection')
  assert.deepEqual({ ...calls[0].changes }, { group: 'updated' })
  assert.equal(button('Save connection').disabled, false)
  await click('Replace key')
  await fill(field('API Key'), 'replacement')
  assert.ok(button('Save connection').disabled)
  await click('Test connection')
  await click('Save connection')
  assert.deepEqual({ ...calls.at(-1).changes }, { group: 'updated', key: 'replacement' })
})
test('changing or clearing the endpoint forces replacement until the original endpoint is restored', async (t) => {
  const { button, click, fill, calls, field } = await existingEditor(t)
  await fill(field('Host'), 'other')
  assert.ok(button('Test connection').disabled)
  assert.ok(field('API Key'))
  assert.equal(button('Cancel replacement'), undefined)
  await fill(field('Host'), 'original')
  assert.ok(button('Replace key'))
  assert.equal(button('Test connection').disabled, false)
  await fill(field('Host'), '')
  assert.ok(button('Test connection').disabled)
  await fill(field('API Key'), 'replacement')
  await click('Test connection')
  assert.deepEqual({ ...calls[0].changes }, { key: 'replacement', host: null })
  await fill(field('Host'), 'changed')
  assert.ok(button('Save connection').disabled)
})

const hosted = {
  name: 'Hosted',
  provider: example.provider,
  label: 'Example',
  models: [
    { model: 'alpha', modelType: 'llm', label: 'Alpha', available: true, unavailableReason: null },
    { model: 'beta', modelType: 'tts', label: 'Beta', available: false, unavailableReason: 'quota_exhausted' }
  ]
}
test('plan rows expand locally, show availability, and open usage without changing the personal connection', async (t) => {
  let usage = 0
  const calls = []
  const { button, click } = await render(
    t,
    'ModelConnections',
    { apiBase: '/api', onUsage: () => usage++ },
    async (method) => {
      calls.push(method)
      if (method === 'canManageOrganizationModels') return false
      if (method === 'planConnections') return [hosted, { ...hosted, name: 'Other', models: [hosted.models[1]] }]
      if (method === 'personalConnections') return directory
      throw new Error(method)
    }
  )
  const section = document.querySelector('section[aria-labelledby]')
  assert.ok(!button('Organization default models'))
  assert.match(section.textContent, /Platform managed · Read only/)
  assert.match(section.textContent, /1 \/ 2 models/)
  assert.match(section.textContent, /0 \/ 1 models/)
  assert.match(section.textContent, /Partially available/)
  assert.match(section.textContent, /Quota exhausted/)
  assert.doesNotMatch(section.textContent, /Alpha|Manage models|Test connection|Edit connection|Delete/)
  assert.equal(section.querySelectorAll('input,[role=switch]').length, 0)
  const toggle = section.querySelector('[aria-expanded]')
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  await React.act(async () => toggle.click())
  assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  const models = document.getElementById(toggle.getAttribute('aria-controls'))
  assert.match(models.textContent, /Alpha.*Text generation.*Available/)
  assert.match(models.textContent, /Beta.*Text to speech.*Quota exhausted/)
  assert.ok(button('Actions for Personal') && button('Connect to Example'))
  await React.act(async () => toggle.click())
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  await click('View usage & points')
  assert.equal(usage, 1)
  assert.deepEqual(calls.sort(), ['canManageOrganizationModels', 'personalConnections', 'planConnections'])
})
test('plan errors retry independently, with no interruption to personal actions or search', async (t) => {
  let plans = 0,
    privateReads = 0
  const { button, click, fill } = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method) => {
    if (method === 'planConnections') {
      if (!plans++) throw Error('offline')
      return plans === 2 ? [hosted] : []
    }
    if (method === 'personalConnections') {
      privateReads++
      return directory
    }
    throw Error(method)
  })
  assert.match(document.body.textContent, /Could not load plan models/)
  assert.ok(button('Actions for Personal'))
  await fill(document.querySelector('input[type=search]'), 'example')
  await click('Retry')
  assert.equal(privateReads, 1)
  assert.match(document.body.textContent, /Included in your plan/)
  assert.equal(document.querySelector('input[type=search]').value, 'example')
  await click('Refresh connections')
  assert.equal(privateReads, 2)
  assert.equal(plans, 3)
  assert.doesNotMatch(document.body.textContent, /Included in your plan/)
})
test('a failure to load personal connections does not hide the member catalog', async (t) => {
  await render(t, 'ModelConnections', { apiBase: '/api' }, async (method) => {
    if (method === 'planConnections') return [hosted]
    throw Error('offline')
  })
  assert.match(document.body.textContent, /Included in your plan/)
  assert.match(document.body.textContent, /Could not load connections/)
})

test('returning to settings keeps expanded plan rows visible while rechecking and explicit refresh bypasses the cache', async (t) => {
  const pending = Promise.withResolvers()
  const options = []
  let activate
  const { click } = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method, input) => {
    if (method === 'personalConnections') return directory
    if (method !== 'planConnections') throw Error(method)
    options.push(input)
    if (options.length === 1)
      window.xpertDesktop = {
        onWindowActivated(callback) {
          activate = callback
          return () => {}
        }
      }
    return options.length === 2 ? pending.promise : [hosted]
  })
  const toggle = document.querySelector('section[aria-labelledby] [aria-expanded]')
  await React.act(async () => toggle.click())
  await React.act(async () => activate())
  assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  assert.doesNotMatch(document.body.textContent, /Loading plan models/)
  await React.act(async () => pending.resolve([hosted]))
  assert.equal(document.querySelector('section[aria-labelledby] [aria-expanded]'), toggle)
  await click('Refresh connections')
  assert.deepEqual(
    options.map((input) => input?.refresh),
    [undefined, undefined, true]
  )
})

test('default role editor previews a scoped change, allows cancellation and submits a delta', async (t) => {
  let saved
  const { click, button } = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method, input) => {
    if (method === 'personalConnections') return { generation: 7, providers: [], connections: [] }
    if (method === 'planConnections') return []
    if (method === 'canManageOrganizationModels') return true
    if (method === 'organizationModels')
      return {
        generation: 7,
        defaults: [
          { role: 'primary', modelType: 'llm', mode: 'inherit', id: 'a' },
          { role: 'secondary', modelType: 'llm', mode: 'disabled' }
        ]
      }
    if (method === 'organizationModelOptions') return [{ id: 'a', model: 'Visible' }]
    if (method === 'saveOrganizationModels') saved = input
  })
  await click('Organization default models')
  const select = document.querySelector('select[aria-label="Primary model"]')
  const disable = () =>
    React.act(async () => {
      select.value = 'disabled'
      select.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
  await disable()
  assert.match(document.body.textContent, /Visible → Disabled/)
  await click('Cancel')
  assert.equal(select.value, 'inherit')
  assert.ok(!button('Apply defaults'))
  await disable()
  await click('Apply defaults')
  assert.deepEqual(structuredClone(saved), { generation: 7, defaults: [{ role: 'primary', mode: 'disabled' }] })
})

test('Desktop displays all WebApp role defaults, shares LLM choices and loads other types on demand', async (t) => {
  const { DEFAULT_MODEL_DEFINITIONS } = require('@xpert-ai/contracts')
  const requested = []
  const { click, button } = await render(t, 'ModelConnections', { apiBase: '/api' }, async (method, input) => {
    if (method === 'personalConnections') return { generation: 7, providers: [], connections: [] }
    if (method === 'planConnections') return []
    if (method === 'canManageOrganizationModels') return true
    if (method === 'organizationModels')
      return {
        generation: 7,
        defaults: DEFAULT_MODEL_DEFINITIONS.map(({ role, modelType }) => ({
          role,
          modelType,
          mode: 'inherit',
          id: modelType === 'llm' ? 'a' : undefined
        }))
      }
    if (method === 'organizationModelOptions') {
      requested.push(input.role)
      if (input.role === 'video' && requested.filter((r) => r === 'video').length === 1) throw Error('failed')
      return input.role === 'primary' ? [{ id: 'a', model: 'Visible' }] : []
    }
    throw new Error(method)
  })
  await click('Organization default models')
  assert.equal(document.querySelectorAll('select[aria-label]').length, 11)
  assert.deepEqual(requested, ['primary'])
  assert.equal(document.body.textContent.match(/Visible/g)?.length, 3)
  assert.match(document.body.textContent, /Only new knowledge bases/)
  const fix = (label) =>
    React.act(async () => {
      const select = document.querySelector('select[aria-label="' + label + '"]')
      select.value = 'fixed'
      select.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
  await fix('Content moderation')
  assert.match(document.body.textContent, /No available models of this type/)
  assert.ok(button('Apply defaults').disabled)
  await fix('Video generation')
  await click('Retry')
  assert.deepEqual(requested, ['primary', 'moderation', 'video', 'video'])
  assert.ok(!button('Retry'))
  await click('Cancel')
  assert.ok(!button('Apply defaults'))
})
