// Keep provider pages in an ephemeral sandbox; only the attempt-bound platform callback
// may deliver credentials to the host. Neither tokens nor remote pages reach desktop IPC.
const { randomUUID } = require('node:crypto')
const { createConnectionSession } = require('./connection/tls.cjs')

function readSsoCallback(value, webUrl, returnTo) {
  let url
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const callback = new URL(`${webUrl.replace(/\/+$/, '')}/sign-in/success`)
  if (url.origin !== callback.origin || url.pathname !== callback.pathname || url.username || url.password) return null
  if (url.searchParams.get('returnTo') !== returnTo) return null
  const token = url.searchParams.get('jwt')
  const refreshToken = url.searchParams.get('refreshToken')
  const id = url.searchParams.get('userId')
  return token && refreshToken && id ? { token, refreshToken, user: { id } } : null
}

function createSsoLogin({ BrowserWindow, session, getParent, ClientError, timeout = 10 * 60_000 }) {
  return ({ startUrl, config, signal }) =>
    new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new ClientError('SSO sign-in was cancelled.'))
      const returnTo = `/?desktopAuth=${randomUUID()}`
      const start = new URL(startUrl)
      start.searchParams.set('returnTo', returnTo)
      const { webUrl } = config
      const callback = new URL(`${webUrl.replace(/\/+$/, '')}/sign-in/success`)
      const authSession = createConnectionSession(session, config)
      authSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
      authSession.setPermissionCheckHandler(() => false)
      authSession.on('will-download', (event) => event.preventDefault())
      const window = new BrowserWindow({
        width: 520,
        height: 760,
        parent: getParent(),
        show: true,
        autoHideMenuBar: true,
        webPreferences: {
          session: authSession,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webSecurity: true
        }
      })
      let settled = false
      const finish = (error, result) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        if (!window.isDestroyed()) window.destroy()
        void authSession.clearStorageData().catch(() => {})
        void authSession.closeAllConnections().catch(() => {})
        if (error) reject(error)
        else resolve(result)
      }
      const cancel = () => finish(new ClientError('SSO sign-in was cancelled.'))
      const timer = setTimeout(() => finish(new ClientError('SSO sign-in expired. Please try again.')), timeout)
      signal.addEventListener('abort', cancel, { once: true })
      // Closing can abort navigation before `closed`; settle cancellation before that load failure.
      window.once('close', cancel)
      window.once('closed', cancel)
      const navigate = (event, value, isMainFrame = true) => {
        if (!isMainFrame || settled) return
        const result = readSsoCallback(value, webUrl, returnTo)
        if (result) {
          event.preventDefault?.()
          finish(null, result)
        } else {
          let allowed = false
          try {
            const url = new URL(value)
            if (url.origin === callback.origin && url.pathname === callback.pathname) {
              event.preventDefault?.()
              finish(new ClientError('Invalid sign-in response.'))
              return
            }
            allowed =
              !url.username &&
              !url.password &&
              (url.protocol === 'https:' ||
                [new URL(config.apiUrl).origin, new URL(webUrl).origin].includes(url.origin))
          } catch {
            /* Block malformed URLs. */
          }
          if (!allowed) {
            event.preventDefault?.()
            finish(new ClientError('The SSO provider requested an unsupported address.'))
          }
        }
      }
      window.webContents.on('will-navigate', (event, url) => navigate(event, url))
      window.webContents.on('will-redirect', (event, url, _inPlace, mainFrame) => navigate(event, url, mainFrame))
      window.webContents.on('did-navigate-in-page', (event, url, mainFrame) => navigate(event, url, mainFrame))
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('will-attach-webview', (event) => event.preventDefault())
      window.webContents.on('render-process-gone', () => finish(new ClientError('The SSO window closed unexpectedly.')))
      window.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
        if (mainFrame && code !== -3)
          finish(new ClientError('Could not load the SSO page. Check the connection and try again.'))
      })
      void window.loadURL(start.href).catch((error) => {
        if (!settled && error.code !== 'ERR_ABORTED')
          finish(new ClientError('Could not load the SSO page. Check the connection and try again.'))
      })
    })
}

module.exports = { createSsoLogin, readSsoCallback }
