const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { createSsoLogin } = require('../electron/auth-window.cjs')
const { ClientError } = require('../electron/service.cjs')
const config = { apiUrl: 'https://api.test', webUrl: 'https://web.test', frameUrl: 'https://web.test/chatkit' }

function fixture(timeout = 1000) {
  let window
  let cleared = false
  const partition = new EventEmitter()
  Object.assign(partition, {
    setPermissionRequestHandler(handler) {
      this.permissionRequest = handler
    },
    setPermissionCheckHandler(handler) {
      this.permissionCheck = handler
    },
    setCertificateVerifyProc(handler) {
      this.certificate = handler
    },
    async clearStorageData() {
      cleared = true
    },
    async closeAllConnections() {}
  })
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super()
      this.options = options
      this.destroyed = false
      this.webContents = new EventEmitter()
      this.webContents.setWindowOpenHandler = (handler) => {
        this.popup = handler
      }
      window = this
    }
    async loadURL(url) {
      this.url = url
    }
    isDestroyed() {
      return this.destroyed
    }
    destroy() {
      this.destroyed = true
      this.emit('closed')
    }
  }
  const login = createSsoLogin({
    BrowserWindow,
    ClientError,
    timeout,
    getParent: () => undefined,
    session: {
      fromPartition(name) {
        assert.ok(!name.startsWith('persist:'))
        return partition
      }
    }
  })
  const controller = new AbortController()
  const pending = login({ config, startUrl: `${config.apiUrl}/api/company/login/start`, signal: controller.signal })
  const callback = new URL(`${config.webUrl}/sign-in/success`)
  callback.search = new URLSearchParams({
    jwt: 'private',
    refreshToken: 'private-refresh',
    userId: 'user',
    returnTo: new URL(window.url).searchParams.get('returnTo')
  })
  return { window, partition, pending, controller, callback, cleared: () => cleared }
}

test('SSO isolates the renderer, denies permissions/popups/downloads and intercepts only main frame callbacks', async () => {
  const f = fixture()
  assert.equal(f.window.options.webPreferences.sandbox, true)
  assert.equal(f.window.options.webPreferences.contextIsolation, true)
  assert.equal(f.window.options.webPreferences.nodeIntegration, false)
  assert.equal(f.window.options.webPreferences.preload, undefined)
  assert.equal(f.partition.permissionCheck(), false)
  let granted
  f.partition.permissionRequest(null, 'media', (value) => {
    granted = value
  })
  assert.equal(granted, false)
  assert.deepEqual(f.window.popup(), { action: 'deny' })
  let prevented = 0
  const event = {
    preventDefault() {
      prevented++
    }
  }
  f.partition.emit('will-download', event)
  f.window.webContents.emit('will-redirect', event, f.callback.href, false, false)
  assert.equal(f.window.isDestroyed(), false)
  f.window.webContents.emit('will-redirect', event, f.callback.href, false, true)
  const result = await f.pending
  assert.equal(result.user.id, 'user')
  assert.equal(prevented, 2)
  assert.equal(f.window.isDestroyed(), true)
  assert.equal(f.cleared(), true)
})

test('foreign callbacks cannot finish a session; missing attempt binding is rejected at the platform callback', async () => {
  const f = fixture()
  const foreign = new URL(f.callback)
  foreign.hostname = 'attacker.test'
  f.window.webContents.emit('will-navigate', { preventDefault() {} }, foreign.href)
  assert.equal(f.window.isDestroyed(), false)
  f.callback.searchParams.delete('returnTo')
  f.window.webContents.emit('will-navigate', { preventDefault() {} }, f.callback.href)
  await assert.rejects(f.pending, /Invalid sign-in response/)
  assert.equal(f.cleared(), true)
})

test('closing a loading SSO window stays cancelled when navigation fails before closed', async () => {
  const f = fixture()
  f.window.emit('close')
  f.window.webContents.emit('did-fail-load', {}, -2, 'failure during close', 'private-url', true)
  f.window.destroy()
  await assert.rejects(f.pending, /SSO sign-in was cancelled/)
  assert.equal(f.window.isDestroyed(), true)
  assert.equal(f.cleared(), true)
})

test('cancellation, closure, timeout and provider load failure all release the attempt', async () => {
  for (const [action, message] of [
    [(f) => f.controller.abort(), /cancelled/],
    [(f) => f.window.destroy(), /cancelled/],
    [(f) => f.window.webContents.emit('did-fail-load', {}, -105, 'failure', 'private-url', true), /Could not load/],
    [(f) => f.window.webContents.emit('will-navigate', { preventDefault() {} }, 'file:///etc/passwd'), /unsupported/]
  ]) {
    const f = fixture()
    action(f)
    await assert.rejects(f.pending, message)
    assert.equal(f.window.isDestroyed(), true)
    assert.equal(f.cleared(), true)
  }
  const f = fixture(5)
  await assert.rejects(f.pending, /expired/)
  assert.equal(f.window.isDestroyed(), true)
})
