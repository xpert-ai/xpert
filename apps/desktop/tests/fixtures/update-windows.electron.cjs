// Exercise real macOS window closing with Bosi overlays. No feed is configured:
// the native updater must reach its no-update error, then the UI must recover.
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { app, BrowserWindow, autoUpdater, ipcMain, screen } = require('electron')
const { installAgentDock } = require('../../electron/agent-dock/window.cjs')
const { installActivityIsland } = require('../../electron/activity-island/panel.cjs')
const { createUpdateWindows } = require('../../electron/updates/windows.cjs')
const { DesktopUpdater } = require('../../electron/updates/controller.cjs')

const directory = mkdtempSync(join(tmpdir(), 'bosi-update-windows-'))
app.setPath('userData', directory)
app.setName('Bosi update window test')
const watchdog = setTimeout(() => finish(1, new Error('Window lifecycle timed out')), 10_000)
let main, dock, island, windows, controller
let quitVerified = false
const titles = () =>
  BrowserWindow.getAllWindows()
    .map((window) => window.getTitle())
    .sort()
const overlayTitles = ['Bosi Activity Island', 'Bosi Agent Dock']

function showWindow() {
  if (windows?.suspended) return
  if (main && !main.isDestroyed()) return main
  main = new BrowserWindow({ title: 'Main', width: 300, height: 120, show: false })
  main.on('closed', () => {
    main = undefined
    island?.mainGone()
    dock?.mainGone()
  })
  for (const event of ['move', 'resize', 'show', 'hide', 'minimize', 'restore'])
    main.on(event, () => dock?.reposition())
  void main.loadURL('data:text/html,<title>Main</title>Update window test')
  return main
}

async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await delay(20)
  }
  assert.fail('Expected native window state was not reached')
}

app.on('window-all-closed', () => {})
app.on('will-quit', () => {
  try {
    assert.deepEqual(titles(), [])
    quitVerified = true
    island.dispose()
    controller.dispose()
    clearTimeout(watchdog)
    console.log('PASS: ordinary quit closes all windows after a recovered update failure')
  } catch (error) {
    finish(1, error)
  }
})
app.on('quit', () => {
  rmSync(directory, { recursive: true, force: true })
  if (!quitVerified) process.exitCode = 1
})
process.on('uncaughtException', (error) => finish(1, error))
app
  .whenReady()
  .then(async () => {
    const activity = Object.assign(new EventEmitter(), {
      scopeKey: 'diagnostic',
      scope: () => 'diagnostic',
      items: [],
      read: async () => {}
    })
    const service = {
      config: {
        locale: 'en',
        apiUrl: 'https://example.invalid',
        activityIsland: { enabled: true, idle: true },
        agentDock: { enabled: true }
      },
      credentials: {},
      profile: { user: { id: 'diagnostic', tenantId: 'diagnostic' }, organizationId: 'diagnostic' },
      generation: 1,
      dockOffsets: {},
      assistantActivity: activity,
      bots: [{ id: 'bosi', name: 'Bosi' }],
      sidebarState: () => ({ items: [] }),
      listGroups: async () => [],
      persist() {}
    }
    showWindow()
    dock = installAgentDock({
      BrowserWindow,
      ipcMain,
      screen,
      service,
      trusted: () => false,
      getWindow: () => main,
      showWindow
    })
    island = installActivityIsland({
      BrowserWindow,
      ipcMain,
      screen,
      service,
      control: { displayCutouts: async () => [], active: () => null },
      showWindow,
      trusted: () => false
    })
    windows = createUpdateWindows({ overlays: [dock, island], showWindow })
    app.once('before-quit', () => {
      dock.dispose()
      windows.dispose()
    })
    dock.sync()
    await waitFor(() => titles().length === 3 && BrowserWindow.getAllWindows().every((w) => !w.webContents.isLoading()))

    const closed = once(main, 'closed')
    main.close()
    await closed
    activity.emit('change')
    assert.deepEqual(titles(), overlayTitles, 'ordinary window closing keeps overlays available')
    showWindow()
    await waitFor(() => main && !main.webContents.isLoading())

    const updater = new EventEmitter()
    let handoffs = 0
    updater.quitAndInstall = () => {
      handoffs++
      assert.deepEqual(titles(), ['Main'], 'overlays must be destroyed before native closing starts')
      autoUpdater.quitAndInstall()
    }
    controller = new DesktopUpdater({
      updater,
      enabled: true,
      currentVersion: '0.5.6',
      beforeInstall: async () => {
        windows.suspend()
        // The real callbacks that previously recreated windows must now be harmless.
        dock.mainGone()
        activity.emit('change')
        screen.emit('display-metrics-changed')
        showWindow()
        assert.deepEqual(titles(), ['Main'])
      }
    })
    controller.on('state', (state) => {
      if (state.status === 'error' && state.operation === 'install') windows.recover()
    })
    const nativeError = (error) => {
      assert.deepEqual(titles(), [], 'native updater must get past waiting for all windows')
      assert.match(error.message, /No update available/)
      updater.emit('error', error)
      assert.deepEqual(titles(), [], 'recovery must wait until the native close stack unwinds')
    }
    autoUpdater.on('error', nativeError)
    updater.emit('update-downloaded', { version: '0.5.7' })
    await controller.install()
    await waitFor(() => !windows.suspended && titles().length === 3)
    await waitFor(() => BrowserWindow.getAllWindows().every((w) => !w.webContents.isLoading()))
    activity.emit('change')
    assert.equal(controller.snapshot().operation, 'install')
    assert.deepEqual(titles(), [...overlayTitles, 'Main'])
    assert.equal(handoffs, 1)
    autoUpdater.removeListener('error', nativeError)
    // Electron keeps its window observer after the deliberate no-update error.
    autoUpdater.on('error', () => {})
    console.log(
      `PASS: Electron ${process.versions.electron}; native update closing, no overlay resurrection and deferred recovery`
    )
    app.quit()
  })
  .catch((error) => finish(1, error))

function finish(code, error) {
  if (error) console.error(error)
  clearTimeout(watchdog)
  windows?.dispose()
  dock?.dispose()
  island?.dispose()
  controller?.dispose()
  app.exit(code)
}
