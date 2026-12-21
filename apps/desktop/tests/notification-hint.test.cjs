const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { createRequire } = require('node:module')
const { dirname, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { JSDOM } = require('jsdom')
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
const desktop = resolve(__dirname, '..')
const renderer = esbuild.buildSync({
  stdin: {
    contents: `export { NotificationProvider } from './src/notifications/NotificationProvider'
      export { createElement } from 'react'
      export { createRoot } from 'react-dom/client'
      export { flushSync } from 'react-dom'
      export { setLocale } from './src/i18n'`,
    resolveDir: desktop
  },
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'hints',
  alias: {
    react: dirname(require.resolve('react/package.json')),
    'react-dom': dirname(require.resolve('react-dom/package.json')),
    '@xpert-ai/shadcn-ui': resolve(desktop, 'src/ui.ts'),
    '@': resolve(desktop, '../../packages/shadcn-ui/src')
  },
  define: { 'process.env.NODE_ENV': '"development"' }
}).outputFiles[0].text

function recovery(name = 'Run B · Verify package') {
  return {
    id: randomUUID(),
    kind: 'action.required',
    readAt: null,
    action: null,
    createdAt: new Date().toISOString(),
    source: { type: 'action', provider: 'project.pipeline.recovery', key: randomUUID(), version: '1' },
    presentation: {
      title: `${name} · 流程执行失败，可手动恢复 / Pipeline recovery available`,
      state: 'pending',
      workbench: {
        target: 'project.pipelines',
        organizationId: randomUUID(),
        projectId: randomUUID(),
        pipelineInstanceId: randomUUID(),
        pipelineRoundId: randomUUID(),
        pipelineNodeId: randomUUID()
      }
    }
  }
}

async function until(predicate) {
  for (let n = 0; n < 100; n++) {
    if (predicate()) return
    await delay(5)
  }
  assert.ok(predicate())
}

async function mount(t, read, name) {
  const { window } = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  })
  const { document } = window
  const calls = [],
    opened = []
  let changed,
    revision = 0,
    items = []
  window.TextEncoder = TextEncoder
  window.TextDecoder = TextDecoder
  window.xpertDesktop = {
    onNotificationsChanged: (cb) => {
      changed = cb
    },
    async invoke(method, input) {
      calls.push(method)
      if (method === 'notificationRead') return read(input)
      return {
        ok: true,
        value: {
          supported: true,
          version: String(revision),
          notifications: items,
          announcements: [],
          hasMoreAnnouncements: false,
          hasMoreNotifications: false
        }
      }
    }
  }
  window.eval(renderer)
  const { createRoot, createElement, flushSync, NotificationProvider, setLocale } = window.hints
  setLocale('zh-Hans')
  const root = createRoot(document.getElementById('root'))
  t.after(() => {
    root.unmount()
    window.close()
  })
  flushSync(() =>
    root.render(
      createElement(NotificationProvider, {
        activeThreadId: null,
        onOpen: async () => {},
        onWorkbench: async (target) => {
          opened.push(target)
          return true
        }
      })
    )
  )
  const hint = () => document.querySelector('[role=status]')
  const alert = () => document.querySelector('[role=alert]')
  const sync = async (...next) => {
    items = next
    revision++
    changed()
    await delay(15)
  }
  await delay(10)
  const notice = recovery(name)
  await sync(notice)
  await until(hint)
  return { calls, opened, hint, alert, sync, notice, click: () => hint().querySelector('button').click() }
}

test('an updated snapshot withdraws a missing, read or resolved hint without reading it', async (t) => {
  const ui = await mount(t)
  await ui.sync()
  await until(() => !ui.hint())
  for (const state of ['read', 'handled', 'closed']) {
    const notice = recovery()
    await ui.sync(notice)
    await until(ui.hint)
    await ui.sync(
      state === 'read'
        ? { ...notice, readAt: new Date().toISOString() }
        : { ...notice, presentation: { ...notice.presentation, state } }
    )
    await until(() => !ui.hint())
  }
  assert.ok(!ui.calls.includes('notificationRead'))
})

test('a pipeline error uses the snapshot subject immediately without a second host call', async (t) => {
  const ui = await mount(t)
  const { workbench } = ui.notice.presentation
  await ui.sync({
    ...ui.notice,
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    kind: 'pipeline.event',
    source: { type: 'project_pipeline', projectId: workbench.projectId, auditId: randomUUID(), eventId: randomUUID() },
    presentation: {
      workbench,
      eventKind: 'pipeline.error',
      runTerminal: false,
      title: 'Release · v1 · Export · Pipeline needs attention'
    }
  })
  await until(() => ui.hint()?.textContent.includes('Export'))
  assert.equal(ui.hint().querySelector('[title]').title, 'Release · v1 · Export')
  assert.match(ui.hint().textContent, /Pipeline needs attention/)
  assert.deepEqual([...new Set(ui.calls)], ['notificationSnapshot'])
})

test('a visible recovery identifies the exact run and node; an expired read refreshes without opening', async (t) => {
  for (const status of [404, 410]) {
    const ui = await mount(t, async () => ({ ok: false, status, message: 'unavailable' }))
    assert.match(ui.hint().textContent, /Verify package/)
    assert.deepEqual([...new Set(ui.calls)], ['notificationSnapshot'])
    assert.match(ui.hint().textContent, /Run B/)
    assert.doesNotMatch(ui.hint().textContent, /Pipeline recovery available/)
    ui.click()
    await until(ui.alert)
    assert.equal(ui.hint(), null)
    assert.match(ui.alert().textContent, /该待办已处理或失效/)
    assert.equal(ui.calls.filter((c) => c === 'notificationRefresh').length, 1)
    assert.equal(ui.opened.length, 0)
  }
})

test('a transient read failure allows retry; a valid read opens only the authorized target', async (t) => {
  let offline = true
  const ui = await mount(t, async () =>
    offline
      ? { ok: false, status: 503, message: 'offline' }
      : { ok: true, value: { read: true, notification: ui.notice } }
  )
  ui.click()
  await until(ui.alert)
  assert.ok(ui.hint())
  assert.ok(!ui.calls.includes('notificationRefresh'))
  offline = false
  ui.click()
  await until(() => ui.opened.length === 1)
  assert.equal(ui.opened[0].pipelineNodeId, ui.notice.presentation.workbench.pipelineNodeId)
  await until(() => !ui.hint())
})

test('a legacy presentation retains the notice title and localized state without redirecting', async (t) => {
  const ui = await mount(t, undefined, 'Example')
  assert.match(ui.hint().textContent, /Example/)
  assert.equal(ui.hint().textContent.match(/流程执行失败，可手动恢复/g)?.length, 1)
  assert.equal(ui.opened.length, 0)
})

test('a late stale read cannot close a newer hint or navigate to its own cached destination', async (t) => {
  const pending = Promise.withResolvers()
  const ui = await mount(t, () => pending.promise)
  ui.click()
  const next = recovery()
  await ui.sync(next)
  pending.resolve({ ok: false, status: 404, message: 'expired' })
  await until(() => ui.calls.includes('notificationRefresh'))
  assert.ok(ui.hint())
  assert.equal(ui.opened.length, 0)
})
