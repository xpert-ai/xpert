const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const { JSDOM } = require('jsdom')
const React = require('react')

async function mount(t, handler) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const previous = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const exports = {}
  const calls = []
  const ready = []
  const code = ts.transpileModule(readFileSync(join(__dirname, '../src/bosi/BosiOnboarding.tsx'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
  }).outputText
  runInNewContext(code, {
    exports,
    window: dom.window,
    Error,
    require(id) {
      if (id === '../host')
        return {
          invoke: (method, input) => {
            calls.push({ method, input })
            return handler(method, input)
          }
        }
      if (id === '../i18n') return { t: (key) => key }
      if (id === '@xpert-ai/shadcn-ui')
        return {
          Button: ({ variant, ...props }) => React.createElement('button', props),
          Label: 'label',
          Switch: ({ onCheckedChange, checked, ...props }) =>
            React.createElement('input', {
              ...props,
              type: 'checkbox',
              checked,
              onChange: (event) => onCheckedChange(event.target.checked)
            })
        }
      if (id === '@/icons/hugeicons')
        return Object.fromEntries(
          ['ArrowLeft', 'Brain', 'Check', 'ChevronDown', 'Laptop', 'LoaderCircle', 'ShieldCheck', 'Sparkles'].map(
            (name) => [name, () => null]
          )
        )
      if (id === '../avatar/AnimatedAssistantAvatar') return { AnimatedAssistantAvatar: () => null }
      if (id === '../catalog/ModelCascader')
        return { ModelCascader: ({ value }) => React.createElement('output', { id: 'model' }, value) }
      if (id === './BosiConnections')
        return {
          BosiConnections: ({ onContinue }) => React.createElement('button', { onClick: onContinue }, 'Skip services')
        }
      if (id === 'react' || id === 'react/jsx-runtime') return require(id)
      throw new Error(`Unexpected import: ${id}`)
    }
  })
  const root = require('react-dom/client').createRoot(document.getElementById('root'))
  let unmounted = false
  const unmount = async () => {
    if (unmounted) return
    unmounted = true
    await React.act(() => root.unmount())
  }
  t.after(async () => {
    await unmount()
    dom.window.close()
    global.window = previous.window
    global.document = previous.document
    global.IS_REACT_ACT_ENVIRONMENT = previous.act
  })
  await React.act(() =>
    root.render(
      React.createElement(exports.BosiOnboarding, {
        organizationId: 'org',
        onReady: async (...args) => {
          ready.push(args)
        }
      })
    )
  )
  return { calls, ready, unmount }
}
const button = (text) => [...document.querySelectorAll('button')].find((element) => element.textContent === text)
const click = (text) => React.act(() => button(text).click())
const setup = {
  assistantId: null,
  progress: null,
  capabilities: [
    { key: 'cloud-computer', label: 'Cloud', description: '', available: true },
    {
      key: 'desktop-shell',
      label: 'Shell',
      description: '',
      available: true,
      supportedClients: ['desktop'],
      clientRequirements: ['desktop-shell']
    }
  ],
  setup: { canInstall: true, defaultModelId: 'model', models: [{ id: 'model' }] }
}

test('valid existing bindings open without onboarding, shell changes or another welcome', async (t) => {
  const view = await mount(t, async (method) => {
    assert.equal(method, 'bosiSetup')
    return { assistantId: 'existing', progress: null }
  })
  assert.deepEqual(view.ready, [['existing', null]])
  assert.equal(view.calls.length, 1)
})

test('binding errors remain visible and retry never creates an assistant', async (t) => {
  let failure = true
  const view = await mount(t, async (method) => {
    assert.equal(method, 'bosiSetup')
    if (failure) throw new Error('Binding unavailable')
    return { assistantId: 'existing', progress: null }
  })
  assert.match(document.querySelector('[role="alert"]').textContent, /Binding unavailable/)
  assert.equal(view.ready.length, 0)
  failure = false
  await click('Retry')
  assert.deepEqual(view.ready, [['existing', null]])
})

test('new setup leaves optional capabilities off and opens the welcome thread', async (t) => {
  const view = await mount(t, async (method) => {
    if (method === 'bosiSetup') return setup
    if (method === 'shellState') return { available: true, settings: { name: 'This device' } }
    if (method === 'createBosi') return { assistantId: 'new', progress: { phase: 'welcome_pending' } }
    if (method === 'bosiWelcome')
      return { assistantId: 'new', progress: { phase: 'welcome_running', threadId: 'welcome' } }
    throw new Error(`Unexpected call: ${method}`)
  })
  await click('Continue')
  await click('Skip services')
  assert.equal(document.getElementById('cloud-computer').checked, false)
  assert.equal(document.getElementById('desktop-shell').checked, false)
  assert.equal(document.getElementById('model').textContent, 'model')
  await click('Create Bosi')
  assert.equal(
    JSON.stringify(view.calls.find((call) => call.method === 'createBosi').input),
    JSON.stringify({ capabilities: [], modelId: 'model' })
  )
  assert.equal(
    view.calls.some((call) => call.method === 'shellConfigure'),
    false
  )
  assert.deepEqual(view.ready, [['new', 'welcome']])
})

test('failed welcome retries the existing assistant without creating another one', async (t) => {
  let welcomes = 0
  const view = await mount(t, async (method) => {
    if (method === 'bosiSetup')
      return { assistantId: 'existing', progress: { phase: 'welcome_pending', threadId: 'same-thread' } }
    assert.equal(method, 'bosiWelcome')
    if (++welcomes === 1) throw new Error('Welcome interrupted')
    return { assistantId: 'existing', progress: { phase: 'ready', threadId: 'same-thread' } }
  })
  assert.match(document.querySelector('[role="alert"]').textContent, /Welcome interrupted/)
  await click('Retry')
  assert.deepEqual(view.ready, [['existing', 'same-thread']])
  assert.equal(
    view.calls.some((call) => call.method === 'createBosi'),
    false
  )
})

test('renders registry choices, locks built-ins and checks actual native and dependency availability', async (t) => {
  const catalog = {
    ...setup,
    capabilities: [
      ...setup.capabilities,
      { key: 'plugin.custom', label: 'Plugin capability', description: 'From registry', available: true },
      { key: 'scheduler', label: 'Scheduler', description: '', available: true, enabled: true },
      {
        key: 'needs-connection',
        label: 'Connection',
        description: '',
        available: false,
        reason: 'Connection required'
      },
      {
        key: 'native-window',
        label: 'Native window',
        description: '',
        available: true,
        clientRequirements: ['desktop-window-control']
      },
      { key: 'web-only', label: 'Web only', description: '', available: true, supportedClients: ['web'] }
    ]
  }
  const view = await mount(t, async (method) => {
    if (method === 'bosiSetup') return catalog
    if (method === 'shellState') return { available: false, settings: {} }
    if (method === 'createBosi') return { assistantId: 'new', progress: null }
    throw new Error(`Unexpected call: ${method}`)
  })
  await click('Continue')
  await click('Skip services')
  assert.deepEqual(
    [...document.querySelectorAll('section[aria-label]')].slice(1).map((section) => section.getAttribute('aria-label')),
    ['Already enabled', 'Optional capabilities', 'Unavailable on this client']
  )
  const unavailable = document.querySelector('section[aria-label="Unavailable on this client"]')
  const expand = unavailable.querySelector('button')
  assert.equal(expand.getAttribute('aria-expanded'), 'false')
  assert.equal(unavailable.querySelector('.divide-y').hidden, true)
  await React.act(() => expand.click())
  assert.equal(expand.getAttribute('aria-expanded'), 'true')
  assert.equal(unavailable.querySelector('.divide-y').hidden, false)
  assert.equal(document.getElementById('scheduler').checked, true)
  assert.match(document.body.textContent, /Already enabled/)
  assert.match(document.body.textContent, /Connection required/)
  for (const key of ['scheduler', 'needs-connection', 'native-window', 'desktop-shell', 'web-only'])
    assert.equal(document.getElementById(key).disabled, true, key)
  await React.act(() => document.getElementById('plugin.custom').click())
  assert.equal(document.getElementById('plugin.custom').checked, true)
  await click('Create Bosi')
  assert.deepEqual([...view.calls.find((call) => call.method === 'createBosi').input.capabilities], ['plugin.custom'])
})

test('prepares native Shell for a catalog capability using its declared requirements', async (t) => {
  const settings = { name: 'This device', shell: '/bin/zsh', cwd: '/workspace', path: '/usr/bin:/bin' }
  const catalog = {
    ...setup,
    capabilities: [
      {
        key: 'plugin.local-tools',
        label: 'Local tools',
        available: true,
        clientRequirements: ['desktop-shell']
      }
    ]
  }
  const view = await mount(t, async (method, input) => {
    if (method === 'bosiSetup') return catalog
    if (method === 'shellState') return { available: true, settings }
    if (method === 'shellConfigure') {
      assert.deepEqual(input, settings)
      return {}
    }
    if (method === 'createBosi') return { assistantId: 'new', progress: null }
    throw new Error(`Unexpected call: ${method}`)
  })
  await click('Continue')
  await click('Skip services')
  await React.act(() => document.getElementById('plugin.local-tools').click())
  await click('Create Bosi')
  assert.deepEqual(
    view.calls.filter((call) => ['shellConfigure', 'createBosi'].includes(call.method)).map((call) => call.method),
    ['shellConfigure', 'createBosi']
  )
  assert.deepEqual(
    [...view.calls.find((call) => call.method === 'createBosi').input.capabilities],
    ['plugin.local-tools']
  )
})

test('resumes saved capabilities on a client without Shell without changing the local settings', async (t) => {
  const progress = { phase: 'installing', capabilities: ['desktop-shell'], modelId: 'model' }
  const view = await mount(t, async (method) => {
    if (method === 'bosiSetup') return { ...setup, progress }
    if (method === 'shellState') return { available: false, settings: { name: 'Unavailable device' } }
    if (method === 'createBosi') return { assistantId: 'resumed', progress: null }
    throw new Error(`Unexpected call: ${method}`)
  })
  await click('Resume setup')
  assert.deepEqual([...view.calls.find((call) => call.method === 'createBosi').input.capabilities], ['desktop-shell'])
  assert.equal(
    view.calls.some((call) => call.method === 'shellConfigure'),
    false
  )
  assert.deepEqual(view.ready, [['resumed', null]])
})

test('leaving the organization while Shell is configuring cancels the pending creation', async (t) => {
  let finishShell
  const view = await mount(t, async (method) => {
    if (method === 'bosiSetup') return setup
    if (method === 'shellState') return { available: true, settings: { name: 'This device' } }
    if (method === 'shellConfigure')
      return new Promise((resolve) => {
        finishShell = resolve
      })
    throw new Error(`Unexpected call: ${method}`)
  })
  await click('Continue')
  await click('Skip services')
  await React.act(() => document.getElementById('desktop-shell').click())
  await click('Create Bosi')
  assert.equal(typeof finishShell, 'function')
  await view.unmount()
  await React.act(() => finishShell({}))
  assert.equal(
    view.calls.some((call) => call.method === 'createBosi'),
    false
  )
  assert.equal(view.ready.length, 0)
})

test('an interrupted installation resumes its saved model and capabilities without creating on mount', async (t) => {
  const progress = { phase: 'installing', capabilities: ['desktop-shell'], modelId: 'saved-model', threadId: 'welcome' }
  const resumed = { ...setup, progress, setup: { ...setup.setup, models: [{ id: 'saved-model' }] } }
  const view = await mount(t, async (method) => {
    if (method === 'bosiSetup') return resumed
    if (method === 'shellState') return { available: true, settings: {} }
    if (method === 'shellConfigure') return {}
    if (method === 'createBosi') return { assistantId: 'resumed', progress: { ...progress, phase: 'welcome_pending' } }
    if (method === 'bosiWelcome') return { assistantId: 'resumed', progress: { ...progress, phase: 'ready' } }
    throw new Error(`Unexpected call: ${method}`)
  })
  assert.equal(document.getElementById('model').textContent, 'saved-model')
  assert.equal(document.getElementById('desktop-shell').checked, true)
  assert.equal(document.getElementById('desktop-shell').disabled, true)
  assert.equal(
    view.calls.some((call) => call.method === 'createBosi'),
    false
  )
  await click('Resume setup')
  const selection = view.calls.find((call) => call.method === 'createBosi').input
  assert.equal(selection.modelId, 'saved-model')
  assert.deepEqual([...selection.capabilities], ['desktop-shell'])
  assert.deepEqual(view.ready, [['resumed', 'welcome']])
})
