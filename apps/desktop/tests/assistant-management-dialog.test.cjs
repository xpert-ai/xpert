const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { dirname, resolve } = require('node:path')
const { JSDOM } = require('jsdom')
const desktop = resolve(__dirname, '..')
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
const renderer = esbuild.buildSync({
  stdin: {
    contents: `export { AssistantManagementActions } from './src/assistant-settings/AssistantManagementActions'
    export { TemplateSetupPanel } from './src/assistant-settings/TemplateSetupPanel'
    export { createElement } from 'react'
    export { createRoot } from 'react-dom/client'
    export { flushSync } from 'react-dom'`,
    resolveDir: desktop
  },
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'managementTest',
  alias: {
    react: dirname(require.resolve('react/package.json')),
    'react-dom': dirname(require.resolve('react-dom/package.json')),
    '@xpert-ai/shadcn-ui': resolve(desktop, 'src/ui.ts'),
    '@': resolve(desktop, '../../packages/shadcn-ui/src')
  },
  define: { 'process.env.NODE_ENV': '"development"' }
}).outputFiles[0].text
function mount(t, host, component = 'AssistantManagementActions') {
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  })
  const { window } = dom
  const { document } = window
  const calls = [],
    busy = []
  let removed = 0
  window.TextDecoder = TextDecoder
  window.xpertDesktop = {
    async invoke(method, input) {
      calls.push({ method, input })
      try {
        return { ok: true, value: await host(method, input) }
      } catch (error) {
        return { ok: false, message: error.message, status: error.status ?? 400, key: error.key }
      }
    }
  }
  window.eval(renderer)
  const { createRoot, createElement, flushSync } = window.managementTest
  const root = createRoot(document.getElementById('root'))
  t.after(() => {
    root.unmount()
    window.close()
  })
  flushSync(() =>
    root.render(
      createElement(window.managementTest[component], {
        botId: 'copy',
        webUrl: 'http://localhost',
        disabled: false,
        onBusy: (value) => busy.push(value),
        onRemoved: async () => {
          removed++
          root.render(null)
        }
      })
    )
  )
  const button = (name, dialog = false) =>
    [...(dialog ? document.querySelector('[role="dialog"]') : document).querySelectorAll('button')].find(
      (item) => item.textContent === name
    )
  return {
    document,
    calls,
    busy,
    button,
    removed: () => removed,
    click: (button) => flushSync(() => button.click()),
    type: (value) => {
      const field = document.getElementById('delete-assistant-confirmation')
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, value)
      flushSync(() => field.dispatchEvent(new window.Event('input', { bubbles: true })))
    }
  }
}
const access = { canManage: true, name: 'Shared expert', archived: false }
test('management never offers enabled destructive actions to a read-only member', async (t) => {
  const ui = mount(t, async () => ({ canManage: false }))
  await t.waitFor(() => assert.match(ui.document.body.textContent, /requires workspace edit access/))
  assert.ok(ui.button('Archive assistant').disabled)
  assert.ok(ui.button('Permanently delete').disabled)
  assert.equal(ui.calls.length, 1)
})
test('an outdated host asks for an app restart without offering a futile refresh', async (t) => {
  const ui = mount(t, async () => {
    throw Object.assign(new Error('Unsupported operation.'), { status: 403, key: 'Unsupported operation.' })
  })
  await t.waitFor(() => assert.match(ui.document.querySelector('[role="alert"]').textContent, /Quit and reopen Bosi/))
  assert.match(ui.document.body.textContent, /Refreshing this page will not update/)
  assert.equal(ui.button('Retry'), undefined)
  assert.equal(ui.button('Refresh'), undefined)
  assert.ok(ui.button('Archive assistant').disabled)
  assert.ok(ui.button('Permanently delete').disabled)
  assert.equal(ui.calls.length, 1)
})
test('ordinary management load errors preserve their cause and can be retried', async (t) => {
  let attempts = 0
  const ui = mount(t, async () => {
    if (++attempts === 1) throw new Error('Service temporarily unavailable')
    return access
  })
  await t.waitFor(() => assert.ok(ui.button('Retry')))
  assert.match(ui.document.querySelector('[role="alert"]').textContent, /Service temporarily unavailable/)
  ui.click(ui.button('Retry'))
  await t.waitFor(() => assert.equal(ui.button('Archive assistant').disabled, false))
  assert.equal(ui.document.querySelector('[role="alert"]'), null)
  assert.equal(attempts, 2)
})
test('empty template settings show routine results without refresh or removed lifecycle actions', async (t) => {
  const ui = mount(
    t,
    async (method) =>
      method === 'templateActivity'
        ? { items: [], unread: 0 }
        : { state: { revision: 1 }, connectors: [], routines: [] },
    'TemplateSetupPanel'
  )
  await t.waitFor(() => assert.doesNotMatch(ui.document.body.textContent, /Loading…/))
  await t.waitFor(() => assert.match(ui.document.body.textContent, /No routine results yet\./))
  assert.equal(ui.button('Refresh configuration'), undefined)
  assert.equal(ui.button('Refresh'), undefined)
  assert.equal(ui.button('Select template source'), undefined)
  assert.equal(ui.button('Preview publication'), undefined)
  assert.equal(ui.button('Check for template updates'), undefined)
})
test('configuration refresh reloads setup, and a failed initial load still offers retry', async (t) => {
  let attempts = 0
  const ui = mount(
    t,
    async (method) => {
      if (method === 'templateActivity') return { items: [], unread: 0 }
      assert.equal(method, 'assistantTemplateSetup')
      if (++attempts === 1) throw new Error('Setup unavailable')
      return { state: { revision: 1 }, onboarding: { completionCriteria: 'Ready' }, connectors: [], routines: [] }
    },
    'TemplateSetupPanel'
  )
  await t.waitFor(() => assert.ok(ui.button('Retry')))
  ui.click(ui.button('Retry'))
  await t.waitFor(() => assert.ok(ui.button('Refresh configuration')))
  ui.click(ui.button('Refresh configuration'))
  await t.waitFor(() => assert.equal(attempts, 3))
  assert.equal(ui.document.querySelector('[role="alert"]'), null)
})
test('permanent deletion needs the shared name, blocks duplicate clicks, and refreshes only after success', async (t) => {
  const pending = Promise.withResolvers()
  const ui = mount(t, async (method) => (method === 'assistantManagement' ? access : pending.promise))
  await t.waitFor(() => assert.equal(ui.button('Permanently delete').disabled, false))
  ui.click(ui.button('Permanently delete'))
  assert.match(ui.document.querySelector('[role="dialog"]').textContent, /Shared expert.*all users/)
  assert.equal(ui.document.getElementById('delete-assistant-confirmation').placeholder, access.name)
  assert.ok(ui.button('Permanently delete', true).disabled)
  ui.type('assistant-internal-key')
  assert.ok(ui.button('Permanently delete', true).disabled)
  ui.type(access.name)
  ui.click(ui.button('Permanently delete', true))
  ui.click(ui.button('Permanently delete', true))
  assert.ok(ui.button('Cancel', true).disabled)
  assert.equal(ui.calls.filter((call) => call.method === 'deleteAssistant').length, 1)
  assert.equal(ui.removed(), 0)
  pending.resolve({ deleted: true })
  await t.waitFor(() => assert.ok(ui.button('Done', true)))
  assert.match(ui.document.body.textContent, /Assistant permanently deleted/)
  ui.click(ui.button('Done', true))
  await t.waitFor(() => assert.equal(ui.removed(), 1))
  await t.waitFor(() => assert.equal(ui.busy.at(-1), false))
})
test('archive explains its shared scope, supports cancellation, and reports incomplete cleanup as archived', async (t) => {
  const ui = mount(t, async (method) =>
    method === 'assistantManagement' ? access : { archived: true, triggerCleanupComplete: false }
  )
  await t.waitFor(() => assert.equal(ui.button('Archive assistant').disabled, false))
  ui.click(ui.button('Archive assistant'))
  ui.click(ui.button('Cancel', true))
  assert.equal(ui.calls.length, 1)
  ui.click(ui.button('Archive assistant'))
  assert.match(ui.document.querySelector('[role="dialog"]').textContent, /Existing executions are not cancelled/)
  assert.match(ui.document.querySelector('[role="dialog"]').textContent, /Shared expert.*all users/)
  ui.click(ui.button('Archive assistant', true))
  await t.waitFor(() => assert.match(ui.document.body.textContent, /some triggers could not be stopped/))
  assert.match(ui.document.body.textContent, /Assistant archived for all users/)
  ui.click(ui.button('Done', true))
  await t.waitFor(() => assert.equal(ui.removed(), 1))
})
test('failed operations retain the original error and do not remove the assistant', async (t) => {
  const ui = mount(t, async (method) => {
    if (method === 'assistantManagement') return access
    throw new Error('Assistant is the primary expert of a group')
  })
  await t.waitFor(() => assert.equal(ui.button('Archive assistant').disabled, false))
  ui.click(ui.button('Archive assistant'))
  ui.click(ui.button('Archive assistant', true))
  await t.waitFor(() =>
    assert.match(ui.document.querySelector('[role="alert"]').textContent, /primary expert of a group/)
  )
  assert.equal(ui.removed(), 0)
  assert.equal(ui.busy.at(-1), false)
})
