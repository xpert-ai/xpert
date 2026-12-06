// Native Electron checks use a fake provider and an isolated, disposable profile.
const { app, BrowserWindow, session } = require('electron')
const { createServer } = require('node:http')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { createSsoLogin } = require('../../electron/auth-window.cjs')
const { ClientError } = require('../../electron/service.cjs')
const profile = mkdtempSync(join(tmpdir(), 'desktop-auth-test-'))
app.setPath('userData', profile)
app.on('window-all-closed', () => {})
let callbackRequests = 0
let base
const server = createServer((req, res) => {
  const url = new URL(req.url, base)
  if (url.pathname === '/start') {
    const callback = new URL('/app/sign-in/success', base)
    callback.search = new URLSearchParams({
      jwt: 'fixture-access',
      refreshToken: 'fixture-refresh',
      userId: 'fixture-user',
      returnTo: url.searchParams.get('returnTo')
    })
    res.writeHead(302, { Location: callback.href }).end()
  } else if (url.pathname === '/app/sign-in/success') {
    callbackRequests++
    res.end('Callback must be intercepted before loading')
  } else {
    res.setHeader('Content-Type', 'text/html')
    res.end('<!doctype html><title>Fixture SSO</title><p>Waiting for fixture authorization</p>')
  }
})

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${server.address().port}`
    const config = { apiUrl: base, webUrl: `${base}/app`, frameUrl: `${base}/chatkit` }
    const login = createSsoLogin({ BrowserWindow, session, getParent: () => undefined, ClientError, timeout: 10_000 })
    const windows = []
    app.on('browser-window-created', (_event, window) => {
      windows.push(window)
      const preferences = window.webContents.getLastWebPreferences()
      assert.equal(preferences.nodeIntegration, false)
      assert.equal(preferences.sandbox, true)
      assert.equal(preferences.contextIsolation, true)
      assert.equal(preferences.preload, undefined)
      assert.notEqual(window.webContents.session, session.defaultSession)
    })
    const result = await login({ config, startUrl: `${base}/start`, signal: new AbortController().signal })
    assert.equal(result.user.id, 'fixture-user')
    assert.equal(callbackRequests, 0)
    assert.equal(windows[0].isDestroyed(), true)
    console.log('PASS: native redirect delivers credentials only to the host and closes the isolated sandbox')
    const cancelled = new AbortController()
    const pending = login({ config, startUrl: `${base}/wait`, signal: cancelled.signal })
    cancelled.abort()
    await assert.rejects(pending, /cancelled/)
    assert.equal(windows.at(-1).isDestroyed(), true)
    console.log('PASS: cancellation destroys the authorization window')
    const closed = login({ config, startUrl: `${base}/wait`, signal: new AbortController().signal })
    windows.at(-1).close()
    await assert.rejects(closed, /cancelled/)
    console.log('PASS: closing the authorization window cancels the attempt')
    const short = createSsoLogin({ BrowserWindow, session, getParent: () => undefined, ClientError, timeout: 100 })
    await assert.rejects(short({ config, startUrl: `${base}/wait`, signal: new AbortController().signal }), /expired/)
    assert.equal(windows.at(-1).isDestroyed(), true)
    console.log('PASS: timeout cleans up the authorization window')
  })
  .then(() => {
    server.close()
    app.exit(0)
  })
  .catch((error) => {
    console.error(error)
    server.close()
    app.exit(1)
  })
app.on('quit', () => rmSync(profile, { recursive: true, force: true }))
