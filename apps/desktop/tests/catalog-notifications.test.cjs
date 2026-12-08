const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const { app, defaultResult } = require('./fixtures/discovery-catalog.cjs')
const { mountCatalog } = require('./helpers/catalog-renderer.cjs')

const settings = {
  schemaVersion: 2,
  revision: 3,
  channels: { email: { enabled: true, configVersion: 1, config: { delivery: 'link' } } }
}
const channels = [
  {
    channel: 'email',
    label: { en: 'Email' },
    available: true,
    configVersion: 1,
    defaults: { delivery: 'link' },
    fields: [
      {
        key: 'delivery',
        label: { en: 'Delivery mode' },
        options: [
          { value: 'link', label: { en: 'Open application' } },
          { value: 'card', label: { en: 'Interactive card' } }
        ]
      }
    ]
  }
]

function setup(installed = true) {
  return {
    application: {
      ...app,
      installationScope: 'organization',
      status: installed ? 'ready' : 'not_installed',
      botId: installed ? 'bot' : null
    },
    canInitialize: true,
    canConfigure: true,
    notificationChannels: ['email'],
    embeddingModels: [],
    visionModels: [],
    toolsetRequirements: []
  }
}

async function open(view) {
  await view.click('Apps')
  await view.click('Meetings')
}

async function chooseDelivery(view, value) {
  const select = document.querySelector('select[aria-label="Delivery mode"]')
  assert.ok(select, 'The actual channel configuration component must render')
  await React.act(async () => {
    select.value = value
    select.dispatchEvent(new view.dom.window.Event('change', { bubbles: true }))
  })
}

test('catalog notification settings load and save the selected installation and revision through real components', async (t) => {
  const view = await mountCatalog(t, (method, input) => {
    if (method === 'applicationSetup') return setup()
    if (method === 'applicationNotificationSettings') return { settings, channels }
    if (method === 'saveApplicationNotificationSettings')
      return { settings: { ...input.notifications, revision: 4 }, channels }
    return defaultResult(method, input)
  })
  await open(view)
  const reads = view.calls.filter(({ method }) => method === 'applicationNotificationSettings')
  assert.ok(reads.length > 0)
  for (const { input } of reads) {
    assert.equal(input.pluginName, app.pluginName)
    assert.equal(input.appName, app.appName)
    assert.equal(input.installationScope, 'organization')
  }
  await chooseDelivery(view, 'card')
  await view.click('Save notification settings')
  const writes = view.calls.filter(({ method }) => method === 'saveApplicationNotificationSettings')
  assert.equal(writes.length, 1)
  assert.equal(writes[0].input.installationScope, 'organization')
  assert.equal(writes[0].input.notifications.revision, 3)
  assert.equal(writes[0].input.notifications.channels.email.configVersion, 1)
  assert.equal(writes[0].input.notifications.channels.email.config.delivery, 'card')
  assert.equal(document.querySelector('[role="status"]').textContent, 'Notification settings saved.')
  assert.equal(view.count('initializeApplication'), 0)
})

test('failed notification reads keep installation disabled instead of submitting incomplete settings', async (t) => {
  const view = await mountCatalog(t, (method, input) => {
    if (method === 'applicationSetup') return setup(false)
    if (method === 'applicationNotificationSettings') throw new Error('Settings unavailable')
    return defaultResult(method, input)
  })
  await open(view)
  assert.match(document.querySelector('[role="alert"]').textContent, /Could not load notification settings/)
  assert.equal(document.querySelector('form button[type="submit"]').disabled, true)
  assert.equal(view.count('initializeApplication'), 0)
})

test('a notification revision conflict preserves the draft and never replays the save automatically', async (t) => {
  const view = await mountCatalog(t, (method, input) => {
    if (method === 'applicationSetup') return setup()
    if (method === 'applicationNotificationSettings') return { settings, channels }
    if (method === 'saveApplicationNotificationSettings') throw new Error('Revision conflict')
    return defaultResult(method, input)
  })
  await open(view)
  await chooseDelivery(view, 'card')
  await view.click('Save notification settings')
  assert.match(document.querySelector('[role="alert"]').textContent, /Could not save notification settings/)
  assert.equal(document.querySelector('select[aria-label="Delivery mode"]').value, 'card')
  await view.activate()
  assert.equal(view.count('saveApplicationNotificationSettings'), 1)
  assert.equal(view.count('initializeApplication'), 0)
})
