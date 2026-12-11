const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const { JSDOM } = require('jsdom')
const { projectRenderer } = require('./helpers/project-renderer.cjs')
class HostError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}
const items = [
  {
    id: 'a',
    name: 'Older',
    updatedAt: '2026-12-01T00:00:00Z',
    applicationKey: 'app',
    projectTypeKey: 'code',
    projectTypeSnapshot: { title: 'Code' }
  },
  {
    id: 'b',
    name: 'Newer',
    updatedAt: '2026-12-08T00:00:00Z',
    applicationKey: 'app',
    projectTypeKey: 'code',
    projectTypeSnapshot: { title: 'Code' }
  },
  {
    id: 'c',
    name: 'Motor',
    updatedAt: '2026-12-07T00:00:00Z',
    applicationKey: 'app',
    projectTypeKey: 'motor',
    projectTypeSnapshot: { title: 'Motor type' }
  }
]
async function mount(t, handler, overrides = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const previous = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const calls = []
  let prefs = { display: 'grouped', sort: 'updated', order: [], pinned: [] }
  const { ProjectDirectory } = projectRenderer('ProjectDirectory', {
    host: {
      HostError,
      invoke: async (method, input) => {
        calls.push({ method, input })
        const value = handler?.(method, input)
        if (value !== undefined) return value
        if (method === 'projectDirectory') return items
        if (method === 'projectDirectoryPreferences') return prefs
        if (method === 'saveProjectDirectoryPreferences') return (prefs = input.preferences)
        throw Error(method)
      }
    },
    globals: { Error },
    i18n: {
      t: (key, values) => (values ? key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]) : key),
      useLocale: () => 'en'
    }
  })
  const { createRoot } = require('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root'))
  const props = { organizationId: 'org', onSelect() {}, ...overrides }
  const render = async (next = {}) => {
    Object.assign(props, next)
    await React.act(async () =>
      root.render(React.createElement(ProjectDirectory, { ...props, key: props.organizationId }))
    )
  }
  await render()
  t.after(async () => {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(global, {
      window: previous.window,
      document: previous.document,
      IS_REACT_ACT_ENVIRONMENT: previous.act
    })
  })
  const doc = dom.window.document
  const button = (label) =>
    [...doc.querySelectorAll('button')].find(
      (el) => el.getAttribute('aria-label') === label || el.textContent.trim() === label
    )
  const click = async (label) => {
    assert.ok(button(label), label)
    await React.act(async () => button(label).click())
  }
  const input = async (selector, value) => {
    const el = doc.querySelector(selector)
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(el, value)
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
  const rows = () => [...doc.querySelectorAll('[data-project-select]')].map((el) => el.textContent.trim())
  return { doc, dom, calls, render, button, click, input, rows }
}
test('project menu changes grouping and sorting; keyboard moves preserve focus and search disables reorder', async (t) => {
  const app = await mount(t)
  assert.deepEqual(app.rows(), ['Newer', 'Older', 'Motor'])
  await app.click('Project list settings')
  await app.click('Merged list')
  assert.deepEqual(app.rows(), ['Newer', 'Motor', 'Older'])
  assert.equal(app.doc.querySelectorAll('button[aria-expanded]').length, 0)
  await app.click('Project list settings')
  await app.click('Manual order')
  const grip = app.button('Reorder Older')
  grip.focus()
  const up = async () =>
    React.act(async () =>
      grip.dispatchEvent(new app.dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    )
  await up()
  await up()
  assert.deepEqual(app.rows(), ['Older', 'Newer', 'Motor'])
  assert.equal(app.doc.activeElement, grip)
  await app.input('[aria-label="Search projects"]', 'Newer')
  assert.deepEqual(app.rows(), ['Newer'])
  assert.equal(app.button('Reorder Newer'), undefined)
  await app.input('[aria-label="Search projects"]', '')
  await app.click('Project list settings')
  await app.click('Recently updated')
  assert.deepEqual(app.rows(), ['Newer', 'Motor', 'Older'])
  await app.click('Project list settings')
  await app.click('Manual order')
  assert.deepEqual(app.rows(), ['Older', 'Newer', 'Motor'])
})
test('grouped manual order cannot cross project types', async (t) => {
  const app = await mount(t)
  await app.click('Project list settings')
  await app.click('Manual order')
  await React.act(async () =>
    app
      .button('Reorder Older')
      .dispatchEvent(new app.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  )
  assert.deepEqual(app.rows(), ['Newer', 'Older', 'Motor'])
  assert.equal(app.calls.filter((call) => call.method === 'saveProjectDirectoryPreferences').length, 1)
})
test('pinning keeps a single project at the top, preserves manual order and never opens the project', async (t) => {
  let selected = 0
  const app = await mount(t, undefined, { onSelect: () => selected++ })
  await app.click('Project list settings')
  await app.click('Merged list')
  await app.click('Project list settings')
  await app.click('Manual order')
  const order = app.calls.at(-1).input.preferences.order
  await app.click('Pin project Older')
  assert.deepEqual(app.rows(), ['Older', 'Newer', 'Motor'])
  assert.equal(app.doc.querySelectorAll('[data-project-select="a"]').length, 1)
  assert.equal(app.button('Unpin project Older').getAttribute('aria-pressed'), 'true')
  assert.equal(app.doc.activeElement, app.button('Unpin project Older'))
  assert.deepEqual(app.calls.at(-1).input.preferences.order, order)
  await app.input('[aria-label="Search projects"]', 'Newer')
  assert.deepEqual(app.rows(), ['Newer'])
  await app.input('[aria-label="Search projects"]', '')
  await app.click('Unpin project Older')
  assert.deepEqual(app.rows(), ['Newer', 'Motor', 'Older'])
  assert.equal(selected, 0)
  await app.click('Project list settings')
  await app.click('Group by project type')
  await app.click('Pin project Motor')
  assert.deepEqual(app.rows(), ['Motor', 'Newer', 'Older'])
  assert.equal(app.button('Motor type1'), undefined)
  await app.click('Unpin project Motor')
  assert.deepEqual(app.rows(), ['Newer', 'Older', 'Motor'])
})
test('failed pin save leaves the project unpinned and allows retry', async (t) => {
  let fail = true
  const app = await mount(t, (method) =>
    method === 'saveProjectDirectoryPreferences' && fail ? Promise.reject(new Error('Pin save failed')) : undefined
  )
  await app.click('Pin project Older')
  assert.match(app.doc.querySelector('[role="alert"]').textContent, /Pin save failed/)
  assert.deepEqual(app.rows(), ['Newer', 'Older', 'Motor'])
  assert.equal(app.button('Pin project Older').disabled, false)
  fail = false
  await app.click('Pin project Older')
  assert.deepEqual(app.rows(), ['Older', 'Newer', 'Motor'])
})
test('project hover and focus reveal full title, update time and type; selecting closes the preview', async (t) => {
  const app = await mount(t)
  const button = app.button('Older')
  await React.act(async () => button.dispatchEvent(new app.dom.window.MouseEvent('pointerover', { bubbles: true })))
  let preview = app.doc.querySelector('[role="tooltip"]')
  assert.ok(preview.textContent.includes('Older'))
  assert.ok(preview.textContent.includes('Project type: Code'))
  assert.equal(preview.querySelector('time').dateTime, items[0].updatedAt)
  assert.ok(preview.querySelector('time').title.includes('2026'))
  assert.equal(button.getAttribute('aria-describedby'), preview.id)
  await app.click('Older')
  assert.equal(app.doc.querySelector('[role="tooltip"]'), null)
  await React.act(async () => button.focus())
  assert.ok(app.doc.querySelector('[role="tooltip"]'))
})
test('missing update and type render honest preview fallbacks', async (t) => {
  const app = await mount(t, (method) => (method === 'projectDirectory' ? [{ id: 'x', name: 'Legacy' }] : undefined))
  await React.act(async () => app.button('Legacy').focus())
  const preview = app.doc.querySelector('[role="tooltip"]')
  assert.ok(preview.textContent.includes('Update time unavailable'))
  assert.ok(preview.textContent.includes('Unclassified'))
  assert.equal(preview.querySelector('time'), null)
})
test('preferences can recover from loading error', async (t) => {
  let failed = false
  const app = await mount(t, (method) => {
    if (method === 'projectDirectoryPreferences' && !failed) {
      failed = true
      return Promise.reject(new Error('Read failed'))
    }
  })
  assert.equal(app.button('Project list settings').disabled, true)
  await app.click('Retry')
  assert.equal(app.button('Project list settings').disabled, false)
})
test('create trims name, prevents duplicate submission, and opens the created project', async (t) => {
  let resolve
  let selected
  const result = { id: 'created', name: 'Acceptance' }
  const app = await mount(
    t,
    (method) => (method === 'createProject' ? new Promise((done) => (resolve = done)) : undefined),
    { onSelect: (project) => (selected = project) }
  )
  await app.click('New project')
  assert.equal(app.button('Create project').disabled, true)
  await app.input('#new-project-name', '  Acceptance  ')
  await app.click('Create project')
  await React.act(async () =>
    app.doc.querySelector('form').dispatchEvent(new app.dom.window.Event('submit', { bubbles: true, cancelable: true }))
  )
  const creates = app.calls.filter((call) => call.method === 'createProject')
  assert.equal(creates.length, 1)
  assert.equal(creates[0].input.name, 'Acceptance')
  assert.equal(app.button('Cancel').disabled, true)
  await React.act(async () => resolve(result))
  assert.equal(selected, result)
  assert.equal(app.doc.querySelector('[role="dialog"]'), null)
})
test('permission denial retains form; uncertain creation blocks repeat; old organization completion cannot open a project', async (t) => {
  let mode = 'denied'
  let resolve
  let selected
  const app = await mount(
    t,
    (method) => {
      if (method !== 'createProject') return
      if (mode === 'denied') return Promise.reject(new HostError('Project creation denied', 403))
      if (mode === 'uncertain') return Promise.reject(new HostError('Connection lost', 503))
      return new Promise((done) => (resolve = done))
    },
    { onSelect: (project) => (selected = project) }
  )
  await app.click('New project')
  await app.input('#new-project-name', 'Acceptance')
  await app.click('Create project')
  assert.equal(app.doc.querySelector('[role="alert"]').textContent, 'Project creation denied')
  assert.equal(app.button('Create project').disabled, false)
  mode = 'uncertain'
  await app.click('Create project')
  assert.equal(app.button('Create project').disabled, true)
  assert.match(app.doc.querySelector('[role="status"]').textContent, /uncertain/)
  await app.click('Cancel')
  mode = 'pending'
  await app.click('New project')
  await app.input('#new-project-name', 'Acceptance')
  await app.click('Create project')
  await app.render({ organizationId: 'other' })
  await React.act(async () => resolve({ id: 'created', name: 'Acceptance' }))
  assert.equal(selected, undefined)
  assert.equal(app.doc.querySelector('[role="dialog"]'), null)
})
test('pointer drag reorders only a valid row and cancellation preserves the saved order', async (t) => {
  const app = await mount(t)
  await app.click('Project list settings')
  await app.click('Manual order')
  const start = app.button('Reorder Older')
  let captured = false
  start.setPointerCapture = () => (captured = true)
  start.hasPointerCapture = () => captured
  start.releasePointerCapture = () => (captured = false)
  const target = app.doc.querySelector('[data-project-directory-row="b"]')
  const bounds = { top: 100, bottom: 132, height: 32, left: 0, right: 300, width: 300 }
  target.getBoundingClientRect = () => bounds
  app.doc.elementFromPoint = () => target
  app.doc.querySelector('[data-project-directory-scroll]').getBoundingClientRect = () => ({
    ...bounds,
    top: 0,
    bottom: 800,
    height: 800
  })
  const pointer = async (type, y) =>
    React.act(async () => {
      const event = new app.dom.window.MouseEvent(type, { bubbles: true, button: 0, clientX: 24, clientY: y })
      Object.defineProperty(event, 'pointerId', { value: 1 })
      start.dispatchEvent(event)
    })
  await pointer('pointerdown', 180)
  await pointer('pointermove', 105)
  await pointer('pointerup', 105)
  assert.deepEqual(app.rows(), ['Older', 'Newer', 'Motor'])
  assert.equal(captured, false)
  await pointer('pointerdown', 105)
  await pointer('pointermove', 129)
  await pointer('pointercancel', 129)
  await pointer('pointerup', 129)
  assert.deepEqual(app.rows(), ['Older', 'Newer', 'Motor'])
  const other = app.doc.querySelector('[data-project-directory-row="c"]')
  other.getBoundingClientRect = () => bounds
  app.doc.elementFromPoint = () => other
  await pointer('pointerdown', 180)
  await pointer('pointermove', 105)
  await pointer('pointerup', 105)
  assert.deepEqual(app.rows(), ['Older', 'Newer', 'Motor'])
})
