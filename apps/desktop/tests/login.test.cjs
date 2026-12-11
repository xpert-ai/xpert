const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const React = require('react')
const { JSDOM } = require('jsdom')

async function mount(t, options = {}, override) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const before = { window: global.window, document: global.document, act: global.IS_REACT_ACT_ENVIRONMENT }
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const calls = [],
    signedIn = []
  const invoke = async (method, input) => {
    calls.push({ method, input: input === undefined ? undefined : JSON.parse(JSON.stringify(input)) })
    if (override) {
      const result = override(method, input)
      if (result !== undefined) return result
    }
    if (method === 'authOptions') return { publicSignup: true, providers: [], ssoAvailable: true, ...options }
    if (method === 'login' || method === 'loginSso') return { profile: { user: { id: 'user' } } }
  }
  const exports = {}
  const code = ts.transpileModule(readFileSync(resolve(__dirname, '../src/Login.tsx'), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true
    }
  }).outputText
  const imports = {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    './i18n': { t: (key, args) => key.replace(/\{\{(\w+)\}\}/g, (_, name) => args[name]) },
    './host': { invoke },
    './branding/BrandLogo': { BrandLogo: () => null },
    '../electron/branding.json': { fullName: 'Bosi' },
    '@/icons/hugeicons': new Proxy({}, { get: () => () => null }),
    '@xpert-ai/shadcn-ui': {
      Input: 'input',
      Label: 'label',
      Button: ({ variant, size, ...props }) => React.createElement('button', props)
    }
  }
  runInNewContext(code, { exports, require: (id) => imports[id] })
  const { createRoot } = require('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root'))
  const state = { config: { apiUrl: 'https://api.test', webUrl: 'https://web.test' }, localLoginAvailable: false }
  const render = async (next = state) =>
    React.act(async () =>
      root.render(
        React.createElement(exports.Login, {
          state: next,
          onLogin: (value) => signedIn.push(value),
          onSettings() {}
        })
      )
    )
  await render()
  t.after(async () => {
    await React.act(async () => root.unmount())
    dom.window.close()
    global.window = before.window
    global.document = before.document
    global.IS_REACT_ACT_ENVIRONMENT = before.act
  })
  const doc = dom.window.document
  const button = (label) => [...doc.querySelectorAll('button')].find((item) => item.textContent === label)
  return {
    doc,
    calls,
    signedIn,
    render,
    state,
    button,
    click: async (label) => {
      assert.ok(button(label), label)
      await React.act(async () => button(label).click())
    },
    fill: async (id, value) =>
      React.act(async () => {
        const input = doc.getElementById(id)
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value)
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      }),
    submit: async () =>
      React.act(async () =>
        doc.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
      )
  }
}

test('registration validates confirmation, sends referral code, then prompts email verification without logging in', async (t) => {
  const f = await mount(t)
  await f.click('Create account')
  await f.fill('email', 'test@example.test')
  await f.fill('password', 'password123')
  await f.fill('confirm-password', 'different')
  await f.submit()
  assert.match(f.doc.querySelector('[role="alert"]').textContent, /do not match/)
  assert.equal(f.calls.filter((call) => call.method === 'signup').length, 0)
  await f.fill('confirm-password', 'password123')
  await f.fill('referral-code', 'CODE')
  await f.submit()
  assert.deepEqual(f.calls.find((call) => call.method === 'signup').input, {
    email: 'test@example.test',
    password: 'password123',
    confirmPassword: 'password123',
    referralCode: 'CODE'
  })
  assert.match(f.doc.querySelector('[role="status"]').textContent, /verify/)
  assert.ok(f.button('Sign in'))
  assert.equal(f.doc.getElementById('password').value, '')
  assert.equal(f.signedIn.length, 0)
})

test('forgot and reset password remain in desktop and return to sign in after success', async (t) => {
  const f = await mount(t)
  await f.click('Forgot password?')
  await f.fill('email', 'test@example.test')
  await f.submit()
  assert.equal(f.calls.at(-1).method, 'requestPassword')
  assert.match(f.doc.querySelector('[role="status"]').textContent, /Reset email sent/)
  await f.click('I already have a reset link')
  await f.fill('reset-link', 'https://web.test/auth/reset-password?token=private')
  await f.fill('password', 'new-password')
  await f.fill('confirm-password', 'new-password')
  await f.submit()
  assert.equal(f.calls.at(-1).method, 'resetPassword')
  assert.match(f.doc.querySelector('[role="status"]').textContent, /Password updated/)
  assert.ok(f.button('Sign in'))
})

test('disabled signup and absent SSO providers have no dead entry points', async (t) => {
  const f = await mount(t, { publicSignup: false })
  assert.equal(f.button('Create account'), undefined)
  assert.doesNotMatch(f.doc.body.textContent, /continue with SSO/)
  assert.ok(f.button('Forgot password?'))
})

test('configured SSO completes desktop login and uses only the provider ID', async (t) => {
  const f = await mount(t, { providers: [{ provider: 'company', displayName: 'Company' }] })
  await f.click('Continue with Company')
  assert.deepEqual(f.calls.find((call) => call.method === 'loginSso').input, { provider: 'company' })
  assert.equal(f.signedIn.length, 1)
})

test('failed options can be retried and do not block password login', async (t) => {
  let fail = true
  const f = await mount(t, {}, (method) => {
    if (method === 'authOptions' && fail) return Promise.reject(new Error('offline'))
  })
  assert.ok(f.button('Sign in'))
  assert.ok(f.button('Retry'))
  assert.equal(f.button('Create account'), undefined)
  fail = false
  await f.click('Retry')
  assert.ok(f.button('Create account'))
})

test('service change clears passwords and forms; late submissions cannot sign in to the new service', async (t) => {
  let complete
  const f = await mount(t, {}, (method) => {
    if (method === 'login')
      return new Promise((resolve) => {
        complete = resolve
      })
  })
  await f.fill('email', 'test@example.test')
  await f.fill('password', 'password123')
  await f.submit()
  assert.ok(f.button('Sign in').disabled)
  await f.render({ ...f.state, config: { ...f.state.config, apiUrl: 'https://other.test' } })
  assert.equal(f.doc.getElementById('password').value, '')
  await React.act(async () => complete({ profile: { user: { id: 'old' } } }))
  assert.equal(f.signedIn.length, 0)
})
