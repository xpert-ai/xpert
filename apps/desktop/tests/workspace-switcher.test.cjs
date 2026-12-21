const { test } = require('node:test')
const assert = require('node:assert/strict')
const { resolve, dirname } = require('node:path')
const { build } = require('esbuild')
const { JSDOM } = require('jsdom')

test('workspace choices keep distinct identities and follow pointer and keyboard selection in the same scope', async (t) => {
  const desktop = resolve(__dirname, '..')
  const { outputFiles } = await build({
    stdin: {
      contents: `export { WorkspaceSwitcher } from './src/WorkspaceSwitcher'
        export { createElement } from 'react'
        export { createRoot } from 'react-dom/client'
        export { flushSync } from 'react-dom'`,
      resolveDir: desktop
    },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'fixture',
    alias: {
      react: dirname(require.resolve('react/package.json')),
      'react-dom': dirname(require.resolve('react-dom/package.json')),
      '@xpert-ai/shadcn-ui': resolve(desktop, 'src/ui.ts'),
      '@': resolve(desktop, '../../packages/shadcn-ui/src')
    },
    define: { 'process.env.NODE_ENV': '"development"' }
  })
  const { window } = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  })
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.eval(outputFiles[0].text)
  const { document } = window
  const { createElement, createRoot, flushSync, WorkspaceSwitcher } = window.fixture
  const root = createRoot(document.getElementById('root'))
  t.after(() => {
    flushSync(() => root.unmount())
    window.close()
  })
  let selected
  const item = { name: 'Factory', canWrite: true, canManage: true }
  const workspaces = [
    { ...item, id: 'personal', scope: 'personal' },
    ...['Ada', 'Lin'].map((creator, index) => ({
      ...item,
      id: 'team-' + index,
      scope: 'organization',
      disambiguation: { creator, createdAt: '2026-01-02T03:04:05.000Z' }
    }))
  ]
  flushSync(() =>
    root.render(
      createElement(WorkspaceSwitcher, {
        mode: 'workspace',
        profile: { organizations: [] },
        workspaces,
        workspaceId: 'personal',
        onRefreshWorkspaces() {},
        onWorkspace(id) {
          selected = id
        }
      })
    )
  )
  const trigger = document.querySelector('#root button')
  assert.match(trigger.title, /Personal/)
  flushSync(() => trigger.click())
  const rows = () => [...document.querySelectorAll('[cmdk-item]')]
  await t.waitFor(() => assert.equal(rows().length, 3))
  assert.deepEqual(
    rows().map((row) => row.querySelector('[data-slot="badge"]').textContent),
    ['Personal', 'Organization', 'Organization']
  )
  const badge = (index) => rows()[index].querySelector('[data-slot="badge"]')
  assert.ok(rows().every((_, index) => badge(index).classList.contains('hidden')))
  assert.equal(rows()[0].getAttribute('aria-description'), 'Personal')
  assert.match(rows()[1].getAttribute('aria-description'), /Organization.*Ada.*2026/)
  const tip = () => document.querySelector('[role="tooltip"]')?.textContent || ''
  const hover = rows()[2].querySelector('[data-slot="tooltip-trigger"]')
  flushSync(() => hover.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true })))
  await t.waitFor(() => assert.match(tip(), /Lin.*2026/))
  const press = (key) =>
    flushSync(() =>
      document.querySelector('[cmdk-input]').dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }))
    )
  press('ArrowUp')
  await t.waitFor(() => assert.match(tip(), /Ada.*2026/))
  assert.equal(badge(1).classList.contains('hidden'), false)
  assert.equal(badge(2).classList.contains('hidden'), true)
  press('Enter')
  assert.equal(selected, 'team-0')
})
