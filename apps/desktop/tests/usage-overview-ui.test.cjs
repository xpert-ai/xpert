const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const { JSDOM } = require('jsdom')
const { projectRenderer } = require('./helpers/project-renderer.cjs')

const membership = {
  planName: 'Plan',
  status: 'active',
  personalPointsOnly: false,
  pointsGranted: 1000,
  pointsUsed: 240,
  pointsRemaining: 760,
  personalPointsBalance: 10,
  currentPeriodStart: '2026-12-08',
  currentPeriodEnd: '2027-01-08',
  allowedModels: []
}

async function mount(t, me, failure = false) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const previous = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const calls = []
  const tabs = []
  const ranges = []
  const { UsageOverview } = projectRenderer('../usage/UsageOverview', {
    globals: { Error },
    host: {
      HostError: class extends Error {},
      invoke: async (method, query) => {
        calls.push({ method, query })
        if (method === 'usageMembership') return me
        if (method === 'usagePeriods') return []
        if (method === 'usageOverview') {
          if (failure) throw new Error('Usage temporarily unavailable')
          return { totalTokens: 1280000, buckets: [], topModels: [], topThreads: [], topXperts: [] }
        }
        throw new Error(method)
      }
    },
    // The real chart remains a visual boundary; these tests exercise account data and navigation.
    modules: { 'echarts/core': { use() {} }, 'echarts/charts': {}, 'echarts/components': {}, 'echarts/renderers': {} }
  })
  const root = require('react-dom/client').createRoot(dom.window.document.getElementById('root'))
  const query = { start: '2026-12-03T00:00:00.000Z', end: '2026-12-09T12:00:00.000Z' }
  await React.act(async () =>
    root.render(
      React.createElement(UsageOverview, {
        query,
        days: 7,
        onDays: (days) => ranges.push(days),
        refresh: 0,
        onRefresh() {},
        onTab: (tab) => tabs.push(tab)
      })
    )
  )
  t.after(async () => {
    await React.act(async () => root.unmount())
    dom.window.close()
    global.window = previous.window
    global.document = previous.document
    global.IS_REACT_ACT_ENVIRONMENT = previous.act
  })
  return { document: dom.window.document, calls, tabs, ranges, query }
}

test('overview keeps plan-period deductions separate from recent usage and collapses history', async (t) => {
  const app = await mount(t, membership)
  assert.equal(app.document.querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), '76')
  assert.equal(app.document.querySelector('details').open, false)
  assert.match(app.document.body.textContent, /240/)
  assert.match(app.document.body.textContent, /1,280,000/)
  assert.deepEqual(app.calls.find((call) => call.method === 'usageOverview').query, app.query)
  const button = [...app.document.querySelectorAll('button')].find((button) =>
    button.textContent.includes('View deductions')
  )
  assert.equal(button.type, 'button')
  await React.act(async () => button.click())
  assert.deepEqual(app.tabs, ['details'])
  const thirty = [...app.document.querySelectorAll('[aria-pressed]')][1]
  await React.act(async () => thirty.click())
  assert.deepEqual(app.ranges, [30])
})

test('unbounded plans have no percentage, while personal-only membership omits plan details', async (t) => {
  await t.test('unbounded allowance', async (t) => {
    const app = await mount(t, { ...membership, pointsGranted: null, pointsRemaining: null })
    assert.equal(app.document.querySelector('[role="progressbar"]'), null)
    assert.match(app.document.body.textContent, /No allowance limit/)
  })
  await t.test('personal-only', async (t) => {
    const app = await mount(t, { ...membership, personalPointsOnly: true })
    assert.equal(app.document.querySelector('[aria-label="Current plan"]'), null)
    assert.ok(app.document.querySelector('[aria-label="Personal points"]'))
    assert.match(app.document.body.textContent, /Recent usage/)
  })
})

test('missing membership still loads usage, and a failed overview is not rendered as zero', async (t) => {
  const app = await mount(t, null, true)
  assert.match(app.document.body.textContent, /No membership information/)
  assert.match(app.document.querySelector('[role="alert"]').textContent, /Usage temporarily unavailable/)
  assert.equal(app.document.body.textContent.includes('Total tokens'), false)
  assert.ok(app.calls.some((call) => call.method === 'usageOverview'))
})
