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
  const observers = new Set()
  class ResizeObserver {
    constructor(callback) {
      this.callback = callback
    }
    observe() {
      observers.add(this.callback)
    }
    unobserve() {}
    disconnect() {
      observers.delete(this.callback)
    }
  }
  const resize = () => React.act(async () => observers.forEach((callback) => callback()))
  let prefs = { display: 'grouped', sort: 'updated', order: [], pinned: [] }
  const { ProjectDirectory } = projectRenderer('ProjectDirectory', {
    host: {
      HostError,
      invoke: async (method, input) => {
        calls.push({ method, input })
        const value = handler?.(method, input)
        if (value !== undefined) return value
        if (method === 'projectCreationTypes')
          return [
            {
              applicationKey: 'platform',
              projectTypeKey: 'general',
              title: 'General',
              applicationTitle: 'Platform',
              general: true
            }
          ]
        if (method === 'projectDirectory') return items
        if (method === 'projectDirectoryPreferences') return prefs
        if (method === 'saveProjectDirectoryPreferences') return (prefs = input.preferences)
        throw Error(method)
      }
    },
    globals: { Error, ResizeObserver, cancelAnimationFrame() {} },
    i18n: {
      t: (key, values) => (values ? key.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]) : key),
      getLocale: () => 'en',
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
  return { doc, dom, calls, render, button, click, input, rows, resize }
}
for (const compact of [false, true]) {
  test(`project scroll arrows follow overflow and scroll position (${compact ? 'avatars' : 'list'})`, async (t) => {
    const app = await mount(t, undefined, { compact })
    const viewport = app.doc.querySelector('nav[data-sidebar-scroll="projects"]')
    assert.ok(viewport.classList.contains('[scrollbar-width:none]'))
    const up = () => app.button('Scroll projects up')
    const down = () => app.button('Scroll projects down')
    assert.equal(up(), undefined)
    assert.equal(down(), undefined)
    let height = 260
    Object.defineProperties(viewport, {
      clientHeight: { value: 100 },
      scrollHeight: { get: () => height }
    })
    const scroll = () => React.act(async () => viewport.dispatchEvent(new app.dom.window.Event('scroll')))
    await app.resize()
    assert.equal(up(), undefined)
    assert.equal(down().getAttribute('aria-controls'), viewport.id)
    await app.click('Scroll projects down')
    assert.equal(viewport.scrollTop, 80)
    await scroll()
    assert.equal(up().getAttribute('aria-controls'), viewport.id)
    assert.ok(down())
    viewport.scrollTop = 160
    await scroll()
    assert.equal(down(), undefined)
    await app.click('Scroll projects up')
    assert.equal(viewport.scrollTop, 80)
    viewport.scrollTop = 0
    height = 100
    await app.resize()
    assert.equal(up(), undefined)
    assert.equal(down(), undefined)
  })
}
test('collapsing reuses the filtered, pinned directory and opens a project from its avatar', async (t) => {
  const selected = []
  const app = await mount(t, undefined, { selected: 'b', onSelect: (item) => selected.push(item) })
  await app.click('Pin project Older')
  await app.input('[aria-label="Search projects"]', 'er')
  await app.render({ compact: true })
  assert.deepEqual(app.rows(), ['OL', 'NE'])
  assert.equal(app.doc.querySelector('input'), null)
  assert.equal(app.button('Newer').getAttribute('aria-current'), 'page')
  await React.act(async () => app.button('Older').focus())
  assert.match(app.doc.querySelector('[role="tooltip"]').textContent, /Older/)
  await app.click('Older')
  assert.deepEqual(selected, [items[0]])
  await app.render({ selected: 'a' })
  assert.equal(app.button('Older').getAttribute('aria-current'), 'page')
  assert.equal(app.button('Newer').hasAttribute('aria-current'), false)
  await app.render({ compact: false })
  assert.equal(app.doc.querySelector('input').value, 'er')
  assert.deepEqual(app.rows(), ['Older', 'Newer'])
  assert.equal(app.calls.filter(({ method }) => method === 'projectDirectory').length, 1)
})
test('compact project avatars respect organization changes, empty results and retry', async (t) => {
  let fail = true
  const app = await mount(
    t,
    (method, input) => {
      if (method !== 'projectDirectory') return
      if (fail) throw new Error('Offline')
      return input.organizationId === 'org' ? [{ id: 'a', name: '测试代码审核' }] : []
    },
    { compact: true }
  )
  assert.deepEqual(app.rows(), [])
  fail = false
  await app.click('Refresh projects')
  assert.deepEqual(app.rows(), ['测试'])
  await app.render({ organizationId: 'other' })
  assert.deepEqual(app.rows(), [])
  assert.equal(
    app.doc.querySelector('[role="status"]').getAttribute('aria-label'),
    'No accessible projects in this organization.'
  )
})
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
  const viewport = app.doc.querySelector('[data-sidebar-scroll="projects"]')
  viewport.getBoundingClientRect = () => ({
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
  await pointer('pointermove', 790)
  assert.equal(viewport.scrollTop, 16)
  await pointer('pointermove', 8)
  assert.equal(viewport.scrollTop, 0)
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

const setupType = {
  applicationKey: 'sample:app',
  projectTypeKey: 'coding',
  title: 'Coding',
  applicationTitle: 'Studio',
  general: false
}
const setupTarget = { contributionKey: 'files', templateRef: 'files@1.0.0', title: 'Delivery', version: '1.0.0' }
const scenario = {
  sopKey: 'delivery@1',
  title: { en_US: 'Delivery workflow' },
  entries: [{ xpertId: 'entry', title: 'Workbench' }],
  targets: [setupTarget]
}
const setupCatalog = { declared: true, installations: [{ scope: 'personal', scenarios: [scenario] }] }
function readyPreview(input) {
  const settings = input.initialSettings ?? { parameters: { delivery: 'zip_files' } }
  return {
    projectId: 'created',
    previewDigest: 'digest',
    launchAssistant: { xpertId: 'launch', title: 'Delivery desk' },
    slots: [
      {
        slot: 'review',
        label: { en_US: 'Reviewer' },
        candidates: [{ appointmentId: 'appointment', xpertId: 'review', title: 'Reviewer' }]
      }
    ],
    appointmentIds: { review: 'appointment' },
    issues: [],
    additions: [
      { xpertId: 'launch', title: 'Delivery desk' },
      { xpertId: 'review', title: 'Reviewer' }
    ],
    initialPipeline: {
      expectedBindingId: 'binding',
      expectedConfigurationDigest: 'configuration',
      settings,
      form: {
        templateRef: input.choice.templateRef,
        parameters: [
          {
            type: 'choice',
            key: 'delivery',
            label: { en_US: 'Format' },
            options: [
              { value: 'zip_files', label: { en_US: 'Archive and files' } },
              { value: 'zip', label: { en_US: 'Archive only' } }
            ]
          }
        ]
      }
    }
  }
}
async function choose(app, title, index) {
  const el = app.doc.querySelector('select[aria-label="' + title + '"]')
  assert.ok(el, title)
  await React.act(async () => {
    el.selectedIndex = index
    el.dispatchEvent(new app.dom.window.Event('change', { bubbles: true }))
  })
}
async function waitPreview() {
  await React.act(async () => new Promise((done) => setTimeout(done, 230)))
}
async function setupForm(t, handler, selected) {
  const app = await mount(
    t,
    (method, input) => {
      const result = handler?.(method, input)
      if (result !== undefined) return result
      if (method === 'projectCreationTypes')
        return [{ ...setupType, title: 'General', projectTypeKey: 'general', general: true }, setupType]
      if (method === 'projectSetupOptions') return setupCatalog
      if (method === 'previewProjectSetup') return readyPreview(input)
      if (method === 'createProjectWithSetup')
        return { projectId: 'created', pipeline: { status: 'configured', bindingId: 'binding' } }
    },
    { onSelect: selected ?? (() => {}) }
  )
  await app.click('New project')
  await app.input('#new-project-name', '  Demo  ')
  await choose(app, 'Project type', 1)
  return app
}
test('one confirmation saves a localized pipeline, opens the launcher and sends no conversation', async (t) => {
  const opened = []
  const app = await setupForm(t, undefined, (...args) => opened.push(args))
  await waitPreview()
  assert.match(app.doc.body.textContent, /Delivery desk/)
  assert.match(app.doc.body.textContent, /Archive and files/)
  assert.doesNotMatch(app.doc.body.textContent, /zip_files/)
  await choose(app, 'Format', 1)
  assert.equal(app.button('Create and configure project').disabled, true)
  await waitPreview()
  await app.click('Create and configure project')
  assert.equal(opened[0][1], 'launch')
  const sent = app.calls.filter((c) => c.method === 'createProjectWithSetup')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].input.initialSettings.parameters.delivery, 'zip')
  assert.equal(sent[0].input.appointmentIds.review, 'appointment')
  assert.equal(sent[0].input.requestId, app.calls.find((c) => c.method === 'previewProjectSetup').input.requestId)
  assert.equal(
    app.calls.some((c) => c.method === 'createProject' || /send|chat|start/i.test(c.method)),
    false
  )
})
test('multiple installations, scenarios, templates and appointments need explicit choices', async (t) => {
  const second = {
    ...scenario,
    title: { en_US: 'Review workflow' },
    entries: [{ xpertId: 'org', title: 'Organization desk' }],
    targets: [
      { ...setupTarget, templateRef: 'delivery@1.2.0', version: '1.2.0' },
      { ...setupTarget, templateRef: 'v2', version: '2.0.0' }
    ]
  }
  const app = await setupForm(t, (method, input) => {
    if (method === 'projectSetupOptions')
      return {
        declared: true,
        installations: [
          ...setupCatalog.installations,
          { scope: 'organization', scenarios: [scenario, { ...second, sopKey: 'second@1' }] }
        ]
      }
    if (method === 'previewProjectSetup') {
      const preview = readyPreview(input)
      preview.slots[0].candidates.push({ appointmentId: 'b', xpertId: 'expertB', title: 'Second reviewer' })
      preview.appointmentIds = input.appointmentIds ?? {}
      if (!preview.appointmentIds.review) preview.issues = [{ code: 'APPOINTMENT_REQUIRED' }]
      return preview
    }
  })
  // jsdom has no layout to scroll command results into view.
  app.dom.window.HTMLElement.prototype.scrollIntoView = () => {}
  const scope = app.doc.querySelector('[role="radiogroup"][aria-label="Application installation"]')
  assert.equal(scope.querySelectorAll('[role="radio"]').length, 2)
  assert.equal(scope.querySelector('[aria-checked="true"]'), null)
  const org = scope.querySelector('[value="organization"]')
  await React.act(async () => org.click())
  assert.equal(org.getAttribute('aria-checked'), 'true')
  await app.click('SOP')
  await app.input('input[aria-label="Search SOPs"]', 'unmatched')
  assert.match(app.doc.body.textContent, /No matching results/)
  await app.input('input[aria-label="Search SOPs"]', 'revieW')
  const option = () => {
    const rows = app.doc.querySelectorAll('[role="option"]')
    assert.equal(rows.length, 1)
    return rows[0]
  }
  assert.equal(option().textContent, 'Review workflow')
  await React.act(async () => option().click())
  assert.equal(
    app.calls.some((c) => c.method === 'previewProjectSetup'),
    false
  )
  await app.click('Pipeline template')
  await app.input('input[aria-label="Search pipeline templates"]', '2.0.0')
  assert.equal(option().textContent, 'Delivery · 2.0.0')
  await React.act(async () => option().click())
  assert.equal(
    app.calls.some((c) => c.method === 'createProjectWithSetup'),
    false
  )
  await waitPreview()
  assert.equal(app.button('Create and configure project').disabled, true)
  await choose(app, 'Reviewer', 1)
  await waitPreview()
  await app.click('Create and configure project')
  const sent = app.calls.find((c) => c.method === 'createProjectWithSetup').input
  assert.equal(sent.entryXpertId, 'org')
  assert.equal(sent.choice.templateRef, 'v2')
  assert.equal(sent.appointmentIds.review, 'b')
})
test('a late preview cannot silently change explicit plain creation', async (t) => {
  let finish
  const app = await setupForm(t, (method, input) => {
    if (method === 'previewProjectSetup')
      return new Promise((resolve) => {
        finish = () => resolve(readyPreview(input))
      })
    if (method === 'createProject') return { id: 'created', name: 'Demo' }
  })
  await waitPreview()
  const skip = app.doc.querySelector('[role="checkbox"]')
  assert.equal(skip.getAttribute('aria-checked'), 'false')
  await React.act(async () => skip.click())
  assert.equal(skip.getAttribute('aria-checked'), 'true')
  await React.act(async () => finish())
  await app.click('Create project')
  assert.equal(app.calls.find((c) => c.method === 'createProject').input.projectType.projectTypeKey, 'coding')
  assert.equal(
    app.calls.some((c) => c.method === 'createProjectWithSetup'),
    false
  )
})
test('a committed project with an unconfirmed binding cannot be submitted twice or launch an assistant', async (t) => {
  const opened = []
  const app = await setupForm(
    t,
    (method) =>
      method === 'createProjectWithSetup' ? { projectId: 'created', pipeline: { status: 'unknown' } } : undefined,
    (...args) => opened.push(args)
  )
  await waitPreview()
  await app.click('Create and configure project')
  assert.equal(opened.length, 0)
  await app.click('Open project')
  assert.equal(opened[0][0].id, 'created')
  assert.equal(opened[0][1], undefined)
  assert.equal(app.calls.filter((c) => c.method === 'createProjectWithSetup').length, 1)
})

test('dashboard suggestions recheck the organization, project type and exact SOP without creating anything', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const prev = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = require('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(global, { window: prev.window, document: prev.document, IS_REACT_ACT_ENVIRONMENT: prev.act })
  })
  const requests = []
  const ProjectCreationContext = React.createContext({})
  const { ProjectCreationScope } = projectRenderer('ProjectCreationScope', {
    host: {
      HostError,
      invoke: async (method, input) => {
        requests.push({ method, input })
        if (method === 'projectCreationTypes') return [setupType]
        if (method === 'projectSetupOptions') return setupCatalog
        if (method === 'previewProjectSetup') return readyPreview(input)
        throw Error(method)
      }
    },
    modules: { './ProjectCreationContext': { ProjectCreationContext } }
  })
  let create
  function Dashboard() {
    create = React.useContext(ProjectCreationContext).open
    return null
  }
  const render = (key) =>
    React.act(async () =>
      root.render(
        React.createElement(
          ProjectCreationScope,
          { key, organizationId: 'org', onCreated: () => assert.fail('confirmation required') },
          React.createElement(Dashboard)
        )
      )
    )
  const preset = {
    applicationKey: setupType.applicationKey,
    projectTypeKey: setupType.projectTypeKey,
    sopKey: scenario.sopKey
  }
  await render(1)
  assert.equal(create(preset, 'other'), false)
  await React.act(async () => {
    assert.equal(create({ ...preset, sopKey: 'missing@1' }, 'org'), true)
  })
  await waitPreview()
  assert.match(dom.window.document.body.textContent, /requested SOP is unavailable/)
  assert.equal(
    requests.some((c) => c.method === 'previewProjectSetup'),
    false
  )
  await render(2)
  await React.act(async () => {
    assert.equal(create(preset, 'org'), true)
  })
  await waitPreview()
  const previews = requests.filter((c) => c.method === 'previewProjectSetup')
  assert.equal(previews.length, 1)
  assert.equal(previews[0].input.choice.sopKey, preset.sopKey)
  assert.equal(
    requests.some((c) => c.method.startsWith('create')),
    false
  )
})

test('application project dialog trims names, retries opening without recreating, and freezes after uncertain failures', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const prev = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = require('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await React.act(async () => root.unmount())
    dom.window.close()
    Object.assign(global, { window: prev.window, document: prev.document, IS_REACT_ACT_ENVIRONMENT: prev.act })
  })

  const calls = []
  let createError = null
  const { ApplicationProjectDialog } = projectRenderer('ApplicationProjectDialog', {
    host: {
      HostError,
      invoke: async (method, input) => {
        calls.push({ method, input: JSON.parse(JSON.stringify(input)) })
        if (createError) throw createError
        return { id: 'created-id', name: input.name }
      }
    }
  })

  let closed = 0
  let createdCount = 0
  let openAllowed = false
  const opened = []
  const target = {
    assistantId: '22222222-2222-4222-8222-222222222222',
    projectId: '11111111-1111-4111-8111-111111111111',
    organizationId: '33333333-3333-4333-8333-333333333333',
    viewKey: 'sample.app__board',
    team: {
      projectType: { applicationKey: 'example:app', projectTypeKey: 'case' },
      assistants: [
        { id: '22222222-2222-4222-8222-222222222222', name: 'Entry' },
        { id: 'second', name: 'Reviewer' }
      ],
      roles: [
        { key: 'review', title: 'Review', xpertIds: ['second'] },
        { key: 'audit', title: 'Audit', xpertIds: [] }
      ]
    }
  }
  const render = (key) =>
    React.act(async () =>
      root.render(
        React.createElement(ApplicationProjectDialog, {
          key,
          botId: 'bot-1',
          target,
          onClose: () => closed++,
          onCreated: () => createdCount++,
          onOpen: async (project) => {
            opened.push(project.id)
            return openAllowed
          }
        })
      )
    )

  await render(1)
  const boxes = document.querySelectorAll('[role="checkbox"]')
  assert.equal(boxes[1].disabled, true)
  assert.equal(boxes[2].disabled, true)
  await React.act(async () => boxes[0].click())
  assert.equal(boxes[3].getAttribute('aria-checked'), 'false')
  const setInput = async (value) => {
    const input = document.querySelector('#application-project-name')
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
    await React.act(async () => {
      setter.call(input, value)
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      input.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    })
  }
  const submitButton = () => [...document.querySelectorAll('button')].find((b) => b.type === 'submit')
  assert.equal(submitButton().disabled, true)

  await setInput('   ')
  assert.equal(submitButton().disabled, true)

  await setInput('  Suite Alpha  ')
  assert.equal(submitButton().disabled, false)

  // First submission creates the project once; if opening the view returns false, retry uses "Open project".
  await React.act(async () => {
    document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
  })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], {
    method: 'createApplicationProject',
    input: {
      assistantId: target.assistantId,
      projectId: target.projectId,
      organizationId: target.organizationId,
      viewKey: target.viewKey,
      projectType: target.team.projectType,
      xpertIds: [target.assistantId],
      botId: 'bot-1',
      name: 'Suite Alpha'
    }
  })
  assert.equal(createdCount, 1)
  assert.equal(closed, 0)
  const openBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Open project'))
  assert.ok(openBtn, 'shows Open project retry button without recreating')

  openAllowed = true
  await React.act(async () => {
    openBtn.click()
  })
  assert.equal(calls.length, 1, 'retrying navigation never creates a second project')
  assert.deepEqual(opened, ['created-id', 'created-id'])
  assert.equal(closed, 1)

  // The composer supplies the name. The same picker returns ids without making a second host call.
  let selectedIds
  await React.act(async () =>
    root.render(
      React.createElement(ApplicationProjectDialog, {
        key: 'composer',
        botId: 'bot-1',
        target: {
          assistantId: target.assistantId,
          organizationId: target.organizationId,
          team: target.team,
          name: 'Campus',
          confirm: () => {}
        },
        onClose: (ids) => {
          selectedIds = ids
        }
      })
    )
  )
  assert.equal(document.querySelector('#application-project-name'), null)
  assert.match(document.body.textContent, /Campus/)
  await React.act(async () => submitButton().click())
  assert.deepEqual(Array.from(selectedIds), [target.assistantId, 'second'])
  assert.equal(calls.length, 1)

  // Remount and verify 5xx/uncertain error blocks duplicate submission.
  await render(2)
  createError = new HostError('Gateway timeout', 503)
  await setInput('Uncertain Suite')
  await React.act(async () => {
    document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
  })
  assert.equal(calls.length, 2)
  assert.match(document.body.textContent, /Creation result is uncertain/)
  assert.equal(submitButton().disabled, true)
})
