const { createTemplateLinks } = require('./template-links.cjs')
const { allowVoicePermission } = require('./voice-permission.cjs')
const {
  app,
  BrowserWindow,
  ipcMain,
  safeStorage,
  shell,
  session,
  Menu,
  screen,
  dialog,
  powerMonitor,
  Tray,
  nativeImage,
  systemPreferences
} = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { DesktopService, webUrl } = require('./service.cjs')
const { connectionDefaults, packagedConnection } = require('./connection/defaults.cjs')
const { connectionPolicyKey, createConnectionSession } = require('./connection/tls.cjs')
const { probeCertificate } = require('./connection/certificates.cjs')
const { createStorage } = require('./storage.cjs')
const { dispatch } = require('./dispatch.cjs')
const { menuTemplate } = require('./menu.cjs')
const { createMenuActions } = require('./menu-actions.cjs')
const { createUpdateMenuAction } = require('./updates/menu.cjs')
const { DesktopShellController } = require('./shell/controller.cjs')
const { translate } = require('./i18n/index.mjs')
const { platformCommandUrl } = require('./workbench-platform.mjs')
const { installAvatarPointer } = require('./avatar-pointer.cjs')
const { installWindowActivation } = require('./window-activation.cjs')
const { installUserNotifications } = require('./user-notifications.cjs')
const { installAssistantActivity } = require('./assistant-activity.cjs')
const { DesktopUpdater, registerUpdateIpc } = require('./updates/controller.cjs')
const { createUpdateWindows } = require('./updates/windows.cjs')
const { getReleaseSources } = require('./updates/release.cjs')
const { resolveUpdateTarget } = require('./updates/config.cjs')
const { isWorkspaceFileDownload, downloadWorkspaceFile } = require('./workspace-file-download.cjs')
const { AudioCaptureController } = require('./audio-capture/controller.cjs')
const { registerAudioCaptureIpc, dispatchWithAudioCapture } = require('./audio-capture/lifecycle.cjs')
const { createAudioPermissions, registerAudioPermissionIpc } = require('./audio-permissions.cjs')

const { createWindowControl } = require('./computer-use/controller.cjs')
const { installAgentDock } = require('./agent-dock/window.cjs')
const { account: dockAccount } = require('./agent-dock/model.cjs')
const { installActivityIsland } = require('./activity-island/panel.cjs')
const branding = require('./branding.json')

// Keep the existing profile and OS encryption identity when changing the display brand.
app.setName(branding.storageName)
// A separate profile supports local acceptance without touching the daily app account.
if (process.env.XPERT_DESKTOP_USER_DATA) app.setPath('userData', path.resolve(process.env.XPERT_DESKTOP_USER_DATA))
const devUrl = !app.isPackaged ? process.env.XPERT_DESKTOP_DEV_URL : null
const rendererUrl = devUrl || pathToFileURL(path.join(__dirname, '../dist/index.html')).href
const appIcon = path.join(__dirname, '../resources', process.platform === 'darwin' ? 'icon-macos.png' : 'logo.png')
let window
let windowControl
let island
let agentDock
let service
let earlyTemplateLink = process.argv.find((value) => value.startsWith('xpert://'))
const templateLinks = createTemplateLinks({
  directory: app.getPath('userData'),
  getService: () => service,
  notify: () => window?.webContents.send('xpert:template-link')
})
app.on('open-url', (event, url) => {
  event.preventDefault()
  if (!service) earlyTemplateLink = url
  else if (templateLinks.receive(url)) showWindow()
})
let connectionSession
let connectionReloadPending = false
let audioCaptureTray
let checkForUpdates
let updateWindows
const menuActions = createMenuActions({ ipcMain, isTrusted: trusted, showWindow })

function showWindow() {
  if (updateWindows?.suspended) return
  if (!window || window.isDestroyed()) createWindow()
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  return window
}
function showAudioCaptureIndicator(recording) {
  audioCaptureTray?.destroy()
  audioCaptureTray = undefined
  if (!recording) return
  const icon = nativeImage.createFromPath(appIcon).resize({ width: 18, height: 18 })
  audioCaptureTray = new Tray(icon)
  const t = (key) => translate(service.config.locale, key)
  audioCaptureTray.setToolTip(`${branding.name} · ${t('Recording')}`)
  audioCaptureTray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t('Recording'), enabled: false },
      {
        label: t('End recording'),
        click: () => {
          void service.audioCapture.stop('user')
        }
      }
    ])
  )
}

function trusted(event) {
  return (
    event.sender === window?.webContents &&
    event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame.url === rendererUrl
  )
}

function openExternal(url) {
  try {
    webUrl(url.split('#')[0].split('?')[0])
    void shell.openExternal(url)
  } catch {
    /* Reject non-web schemes. */
  }
}

function allowClipboardWrite(contents, permission, source) {
  if (contents !== window?.webContents || permission !== 'clipboard-sanitized-write') return false
  try {
    return source === rendererUrl || new URL(source).origin === new URL(service.config.frameUrl).origin
  } catch {
    return false
  }
}

function updateApplicationMenu() {
  const locale = service.config.locale
  app.setAboutPanelOptions({
    applicationName: branding.fullName,
    applicationVersion: app.getVersion(),
    iconPath: appIcon,
    credits: `${translate(locale, 'Your AI team leader.')}\n${translate(locale, 'You set the goal. Bosi leads the team.')}`
  })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate(
        locale,
        process.platform,
        {
          newGroup: () => BrowserWindow.getFocusedWindow()?.webContents.send('xpert:new-group'),
          settings: () => menuActions.send('settings'),
          signOut: () => menuActions.send('sign-out'),
          checkForUpdates: () => {
            showWindow()
            void checkForUpdates?.()
          }
        },
        { development: !app.isPackaged, signedIn: Boolean(service.profile) }
      )
    )
  )
}

function resetConnectionSession() {
  connectionSession = createConnectionSession(session, service.config)
  connectionSession.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(
      allowClipboardWrite(contents, permission, details.requestingUrl) ||
        allowVoicePermission({
          contents,
          mainContents: window?.webContents,
          permission,
          source: details.requestingUrl,
          rendererUrl,
          details
        })
    )
  )
  connectionSession.setPermissionCheckHandler(
    (contents, permission, origin, details) =>
      allowClipboardWrite(contents, permission, origin) ||
      allowVoicePermission({
        contents,
        mainContents: window?.webContents,
        permission,
        source: origin,
        rendererUrl,
        details,
        check: true
      })
  )
}

function createWindow(bounds = {}) {
  if (updateWindows?.suspended) return
  window = new BrowserWindow({
    width: 1440,
    height: 1024,
    ...bounds,
    minWidth: 860,
    minHeight: 640,
    title: branding.name,
    backgroundColor: '#0b0c13',
    icon: appIcon,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: service.supportsWindowControl ? ['--bosi-window-control'] : [],
      webSecurity: true,
      devTools: !app.isPackaged,
      session: connectionSession
    }
  })
  const createdWindow = window
  for (const event of [
    'move',
    'resize',
    'show',
    'hide',
    'minimize',
    'restore',
    'enter-full-screen',
    'leave-full-screen'
  ])
    createdWindow.on(event, () => agentDock?.reposition())
  menuActions.reset()
  window.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace && window === createdWindow) {
      menuActions.reset()
      island?.mainGone()
      agentDock?.mainGone()
      windowControl?.stop()
    }
  })
  window.on('closed', () => {
    if (window === createdWindow) {
      window = undefined
      island?.mainGone()
      agentDock?.mainGone()
      windowControl?.stop()
    }
    void service.audioCapture?.stop('interrupted')
  })
  installAvatarPointer(window, { ipcMain, screen, isTrusted: trusted })
  installWindowActivation(window)
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isWorkspaceFileDownload(url, service.config.apiUrl)) {
      void downloadWorkspaceFile(url, service, async (fileName) => {
        const result = await dialog.showSaveDialog(createdWindow, {
          title: translate(service.config.locale, 'Download'),
          defaultPath: fileName
        })
        return result.canceled ? null : result.filePath
      }).catch(() => {
        if (!createdWindow.isDestroyed())
          void dialog.showMessageBox(createdWindow, {
            type: 'error',
            message: translate(service.config.locale, 'Could not load the delivered file.')
          })
      })
    } else openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== rendererUrl) {
      event.preventDefault()
      openExternal(url)
    }
  })
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  window.loadURL(rendererUrl)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_event, argv) => {
    const link = argv.find((value) => value.startsWith('xpert://'))
    if (link) {
      if (service) templateLinks.receive(link)
      else earlyTemplateLink = link
    }
    if (!window || window.isDestroyed()) {
      if (app.isReady()) createWindow()
      return
    }
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.whenReady().then(async () => {
    // Packaged macOS apps use the bundle's ICNS; development runs in Electron's bundle.
    if (process.platform === 'darwin' && !app.isPackaged) app.dock.setIcon(appIcon)
    let localLogin
    if (!app.isPackaged && process.env.XPERT_DESKTOP_LOCAL_LOGIN === '1') {
      localLogin = (await import('../scripts/local-credentials.mjs')).readLocalCredentials
    }
    const encryption = {
      isEncryptionAvailable: () =>
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
      encryptString: (value) => safeStorage.encryptString(value),
      decryptString: (value) => safeStorage.decryptString(value)
    }
    service = new DesktopService({
      openPayment: (url) => shell.openExternal(url),
      ssoLogin: require('./auth-window.cjs').createSsoLogin({
        BrowserWindow,
        session,
        getParent: () => window,
        ClientError: require('./service.cjs').ClientError
      }),
      storage: createStorage(app.getPath('userData'), encryption),
      localLogin,
      certificateProbe: (origin) => probeCertificate(session, origin),
      fetcher: (url, options) => connectionSession.fetch(url, { ...options, credentials: 'omit' }),
      defaultConfig: app.isPackaged ? packagedConnection() : connectionDefaults(),
      systemLanguages: [...app.getPreferredSystemLanguages(), app.getLocale()]
    })
    windowControl = createWindowControl({ service, dialog, getWindow: () => window, onActivity: () => island?.sync() })
    const supportsWindowControl =
      process.platform === 'darwin' && Number(process.getSystemVersion().split('.')[0]) >= 14
    service.supportsWindowControl = supportsWindowControl
    ipcMain.handle('xpert:window-control', async (event, method, value) => {
      if (!trusted(event) || !supportsWindowControl) throw new Error('Window is unavailable')
      if (method === 'status') return windowControl.status()
      if (method === 'active') return windowControl.active() || null
      if (method === 'stop') {
        windowControl.stop()
        return
      }
      if (method === 'run') return windowControl.run(value)
      if (['permission', 'managePermission'].includes(method) && ['screen', 'accessibility'].includes(value)) {
        if (method === 'permission' && value === 'accessibility') systemPreferences.isTrustedAccessibilityClient(true)
        if (method === 'permission' && value === 'screen') await windowControl.requestScreenPermission()
        const pane = value === 'screen' ? 'ScreenCapture' : 'Accessibility'
        await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_' + pane)
        return
      }
      throw new Error('Invalid input')
    })
    service.supportsActivityIsland = supportsWindowControl
    if (supportsWindowControl) {
      agentDock = installAgentDock({
        BrowserWindow,
        screen,
        ipcMain,
        service,
        showWindow,
        trusted,
        getWindow: () => window
      })
      ipcMain.handle('dock:settings', (event, action, ...args) => {
        if (!trusted(event)) throw new Error('Window is unavailable')
        if (action === 'displays')
          return screen.getAllDisplays().map(({ id, label, internal }) => ({ id: String(id), label, internal }))
        if (action === 'choices') return agentDock.choices()
        if (action === 'select') return agentDock.setChoice(...args)
        throw new Error('Invalid input')
      })
      app.once('before-quit', () => agentDock.dispose())
      island = installActivityIsland({
        BrowserWindow,
        screen,
        ipcMain,
        service,
        control: windowControl,
        showWindow,
        trusted
      })
      // Lock and sleep may overlap. A wake alone must not expose a locked user's tasks.
      const hiddenReasons = new Set()
      for (const [event, reason, hidden] of [
        ['lock-screen', 'lock', true],
        ['unlock-screen', 'lock', false],
        ['suspend', 'sleep', true],
        ['resume', 'sleep', false]
      ])
        powerMonitor.on(event, () => {
          if (hidden) hiddenReasons.add(reason)
          else hiddenReasons.delete(reason)
          island.sleep(hiddenReasons.size > 0)
          agentDock.sleep(hiddenReasons.size > 0)
        })
      app.once('will-quit', () => island.dispose())
    }
    app.on('before-quit', windowControl.stop)
    powerMonitor.on('lock-screen', windowControl.stop)
    powerMonitor.on('suspend', windowControl.stop)
    service.shell = new DesktopShellController(service, path.join(app.getPath('userData'), 'desktop-shell'))
    const audioPermissions = createAudioPermissions({ systemPreferences, packaged: app.isPackaged })
    service.audioCapture = new AudioCaptureController(service, {
      root: path.join(app.getPath('userData'), 'audio-capture'),
      encryption,
      permissions: audioPermissions,
      helper: path
        .join(__dirname, '../resources/audio-capture/audio-capture')
        .replace('app.asar/', 'app.asar.unpacked/'),
      onRecording: showAudioCaptureIndicator
    })
    powerMonitor.on('suspend', () => {
      void service.audioCapture.stop('sleep')
    })
    if (app.isPackaged) app.setAsDefaultProtocolClient('xpert')
    if (earlyTemplateLink) {
      templateLinks.receive(earlyTemplateLink)
      earlyTemplateLink = undefined
    }
    ipcMain.handle('xpert:template-link-read', (event) => (trusted(event) ? templateLinks.read() : null))
    ipcMain.handle('xpert:template-link-dismiss', (event, id) => trusted(event) && templateLinks.dismiss(id))
    resetConnectionSession()
    installUserNotifications({ app, notifications: service.userNotifications, getWindow: () => window })
    installAssistantActivity({ app, activity: service.assistantActivity, getWindow: () => window })
    updateApplicationMenu()
    const updatesEnabled =
      app.isPackaged &&
      require('../package.json').desktopUpdates === true &&
      (process.platform !== 'linux' || Boolean(process.env.APPIMAGE))
    const updater = updatesEnabled ? require('electron-updater').autoUpdater : null
    const target = resolveUpdateTarget(process.platform, process.arch, app.runningUnderARM64Translation)
    updateWindows = createUpdateWindows({ overlays: [agentDock, island], showWindow })
    app.once('before-quit', () => updateWindows.dispose())
    const updates = new DesktopUpdater({
      updater,
      enabled: updatesEnabled,
      currentVersion: app.getVersion(),
      macMigration: target.macMigration,
      openInstaller: (url) => shell.openExternal(url),
      getSources: () =>
        getReleaseSources({
          fetcher: (url, options) => updater.netSession.fetch(url, { ...options, credentials: 'omit' }),
          platform: target.platform,
          arch: target.arch,
          mirrorDomain: require('../package.json').bosiMirrorDomain
        }),
      beforeInstall: async () => {
        // Drain local tools before the updater takes ownership of quitting/restarting.
        await service.audioCapture.shutdown('quit')
        await service.shell.disable()
        updateWindows.suspend()
        windowControl.stop()
        shellShutdownComplete = true
      }
    })
    checkForUpdates = createUpdateMenuAction({
      updates,
      t: (key, params) => translate(service.config.locale, key, params),
      showMessageBox: (options) => dialog.showMessageBox(options)
    })
    registerUpdateIpc(ipcMain, updates, trusted)
    updates.on('state', (state) => {
      if (state.status === 'error' && state.operation === 'install') {
        shellShutdownComplete = false
        updateWindows.recover()
      }
      if (window && !window.isDestroyed()) window.webContents.send('xpert:update-state', state)
    })
    updates.start()
    app.once('will-quit', () => updates.dispose())
    registerAudioCaptureIpc(ipcMain, service.audioCapture, trusted)
    registerAudioPermissionIpc(ipcMain, audioPermissions, trusted)
    ipcMain.handle('xpert:request', async (event, method, argument) => {
      if (!trusted(event))
        return {
          ok: false,
          key: 'Request origin is not allowed.',
          message: translate(service.config.locale, 'Request origin is not allowed.'),
          status: 403
        }
      if (['login', 'loginSso', 'logout', 'loginLocal', 'selectOrganization'].includes(method)) windowControl.stop()
      if (['login', 'loginSso', 'loginLocal', 'logout', 'selectOrganization'].includes(method)) agentDock?.invalidate()
      const previousPolicy = connectionPolicyKey(service.config)
      const previousGeneration = service.generation
      const previousLocale = service.config.locale
      const wasSignedIn = Boolean(service.profile)
      const dockBinding = method === 'listGroups' && agentDock ? dockAccount(service) : null
      const result = await dispatchWithAudioCapture(service, dispatch, method, argument, translate)
      if (method === 'listGroups' && result.ok && dockBinding)
        agentDock.groupsRead(result.value, dockBinding, previousGeneration)
      if (
        result.ok &&
        [
          'configure',
          'listBotPage',
          'listBots',
          'updateSidebar',
          'login',
          'loginLocal',
          'loginSso',
          'logout',
          'selectOrganization'
        ].includes(method)
      )
        agentDock?.sync()
      if (service.generation !== previousGeneration) windowControl.stop()
      if (method === 'configure' && result.ok) island?.sync()
      if (previousLocale !== service.config.locale || wasSignedIn !== Boolean(service.profile)) {
        updateApplicationMenu()
        island?.sync()
      }
      // Only a host-verified, live connection attempt may bring Desktop back from browser authorization.
      if (
        ['checkPluginConnection', 'bosiCheckConnection'].includes(method) &&
        result.ok &&
        result.value.status === 'connected'
      ) {
        if (window?.isMinimized()) window.restore()
        window?.show()
        app.focus({ steal: true })
        window?.focus()
      }
      if (method === 'configure' && result.ok) {
        if (previousPolicy !== connectionPolicyKey(service.config)) {
          const previousSession = connectionSession
          resetConnectionSession()
          await previousSession.closeAllConnections()
          connectionReloadPending = true
          return { ...result, reloadConnection: true }
        }
      }
      return result
    })
    ipcMain.on('xpert:reload-connection', (event) => {
      if (!trusted(event) || !connectionReloadPending) return
      connectionReloadPending = false
      const previousWindow = window
      const maximized = previousWindow.isMaximized()
      createWindow(previousWindow.getBounds())
      if (maximized) window.maximize()
      previousWindow.destroy()
    })
    ipcMain.handle('xpert:open-workspace', (event) => {
      if (trusted(event)) openExternal(service.config.webUrl)
    })
    ipcMain.handle('xpert:open-platform', async (event, payload) => {
      if (!trusted(event)) return false
      const url = platformCommandUrl(service.config.webUrl, payload)
      if (!url) return false
      try {
        await shell.openExternal(url)
        return true
      } catch {
        return false
      }
    })
    ipcMain.on('xpert:sidebar-collapsed', (event, collapsed) => {
      if (trusted(event) && typeof collapsed === 'boolean' && process.platform === 'darwin') {
        window.setWindowButtonPosition({ x: collapsed ? 6 : 16, y: 18 })
      }
    })
    createWindow()
    app.on('activate', () => {
      if (!window || window.isDestroyed()) createWindow()
    })
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

let shellShutdownComplete = false
app.on('before-quit', (event) => {
  service?.cancelSso()
  if (!service?.shell || shellShutdownComplete) return
  event.preventDefault()
  void Promise.all([service.shell.disable(), service.audioCapture?.shutdown('quit')]).finally(() => {
    shellShutdownComplete = true
    app.quit()
  })
})
