const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { displayPanels } = require('../electron/overlay-displays.cjs')
const { createUpdateWindows } = require('../electron/updates/windows.cjs')
const { DesktopUpdater } = require('../electron/updates/controller.cjs')

function fixture(t) {
  let created = 0,
    destroyed = 0,
    shown = 0,
    handler
  const panels = displayPanels({
    ipcMain: { handle: (_, fn) => (handler = fn) },
    channel: 'overlay',
    page: 'file:///overlay',
    targets: () => [{ id: 1 }, { id: 2 }],
    create: () => {
      created++
      return { sync() {}, owns: () => true, action: () => true, dispose: () => destroyed++ }
    }
  })
  const windows = createUpdateWindows({ overlays: [panels, undefined], showWindow: () => shown++ })
  t.after(() => {
    windows.dispose()
    panels.dispose()
  })
  const frame = { url: 'file:///overlay' }
  const event = { senderFrame: frame, sender: { mainFrame: frame } }
  return {
    panels,
    windows,
    action: () => handler(event),
    counts: () => ({ created, destroyed, shown })
  }
}

test('update suspension destroys every display and blocks close callbacks, refreshes and IPC until recovery', async (t) => {
  const f = fixture(t)
  f.panels.sync()
  assert.equal(f.action(), true)
  f.windows.suspend()
  f.panels.sync() // mainGone and activity change use the same sync path
  f.panels.sync()
  assert.equal(f.action(), false)
  assert.deepEqual(f.counts(), { created: 2, destroyed: 2, shown: 0 })
  f.windows.recover()
  f.windows.recover()
  assert.equal(f.windows.suspended, true)
  await new Promise(setImmediate)
  assert.equal(f.windows.suspended, false)
  assert.deepEqual(f.counts(), { created: 4, destroyed: 2, shown: 1 })
  assert.equal(f.action(), true)
})

test('a retry or application quit cancels queued recovery', async (t) => {
  const f = fixture(t)
  f.panels.sync()
  f.windows.suspend()
  f.windows.recover()
  f.windows.suspend()
  await new Promise(setImmediate)
  assert.equal(f.windows.suspended, true)
  assert.deepEqual(f.counts(), { created: 2, destroyed: 2, shown: 0 })
  f.windows.recover()
  f.windows.dispose()
  await new Promise(setImmediate)
  assert.deepEqual(f.counts(), { created: 2, destroyed: 2, shown: 0 })
})

test('tool shutdown failure leaves windows intact; native installation errors restore them for retry', async (t) => {
  const f = fixture(t)
  f.panels.sync()
  let failDrain = true,
    installs = 0
  const updater = new EventEmitter()
  updater.quitAndInstall = () => {
    installs++
    f.panels.sync()
    assert.equal(f.windows.suspended, true)
    assert.equal(f.counts().created, f.counts().destroyed)
    if (installs === 1) throw new Error('Native installation failed')
  }
  const controller = new DesktopUpdater({
    updater,
    enabled: true,
    currentVersion: '0.5.6',
    beforeInstall: async () => {
      if (failDrain) throw new Error('Tool shutdown failed')
      f.windows.suspend()
    }
  })
  t.after(() => controller.dispose())
  controller.on('state', (state) => {
    if (state.status === 'error' && state.operation === 'install') f.windows.recover()
  })
  updater.emit('update-downloaded', { version: '0.5.7' })
  await controller.install()
  assert.equal(installs, 0)
  assert.equal(f.windows.suspended, false)
  assert.deepEqual(f.counts(), { created: 2, destroyed: 0, shown: 0 })
  failDrain = false
  await controller.install()
  assert.equal(controller.snapshot().operation, 'install')
  await new Promise(setImmediate)
  assert.deepEqual(f.counts(), { created: 4, destroyed: 2, shown: 1 })
  await controller.install()
  updater.emit('error', new Error('Asynchronous native failure'))
  await new Promise(setImmediate)
  assert.equal(f.windows.suspended, false)
  assert.deepEqual(f.counts(), { created: 6, destroyed: 4, shown: 2 })
})
