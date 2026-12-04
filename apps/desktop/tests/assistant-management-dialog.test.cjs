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
function mount(t, host) {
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
        return { ok: false, message: error.message, status: 400 }
      }
    }
  }
  window.eval(renderer)
  const { createRoot, createElement, flushSync, AssistantManagementActions } = window.managementTest
  const root = createRoot(document.getElementById('root'))
  t.after(() => {
    root.unmount()
    window.close()
  })
  flushSync(() =>
    root.render(
      createElement(AssistantManagementActions, {
        botId: 'copy',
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
test('permanent deletion needs the shared name, blocks duplicate clicks, and refreshes only after success', async (t) => {
  const pending = Promise.withResolvers()
  const ui = mount(t, async (method) => (method === 'assistantManagement' ? access : pending.promise))
  await t.waitFor(() => assert.equal(ui.button('Permanently delete').disabled, false))
  ui.click(ui.button('Permanently delete'))
  assert.match(ui.document.querySelector('[role="dialog"]').textContent, /Shared expert.*all users/)
  assert.ok(ui.button('Permanently delete', true).disabled)
  ui.type('Local copy')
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
