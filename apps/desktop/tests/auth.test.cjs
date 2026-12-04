const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DesktopService, DEFAULT_CONFIG } = require('../electron/service.cjs')
const { dispatch } = require('../electron/dispatch.cjs')
const { readSsoCallback } = require('../electron/auth-window.cjs')

const config = { ...DEFAULT_CONFIG, apiUrl: 'https://api.example.test/api', webUrl: 'https://team.example.test/app' }
const user = { id: 'user', tenantId: 'tenant', name: 'Test' }
const credentials = { token: 'access-secret', refreshToken: 'refresh-secret', user }
const json = (value, status = 200) => new Response(JSON.stringify(value), { status })
function fixture({ fetcher, ssoLogin, publicSignup = true } = {}) {
  const calls = [],
    saved = []
  const service = new DesktopService({
    defaultConfig: config,
    storage: { read: () => null, write: (value) => saved.push(structuredClone(value)) },
    ssoLogin,
    fetcher: async (url, options) => {
      calls.push({ url, options })
      const result = await fetcher?.(url, options)
      if (result) return result
      if (url.endsWith('/auth/options')) return json({ publicSignup })
      if (url.endsWith('/auth/sso/providers'))
        return json({
          providers: [
            { provider: 'company', displayName: 'Company', startUrl: '/api/company/login/start' },
            { provider: 'untrusted', displayName: 'Bad', startUrl: 'https://external.test/login' },
            { provider: 'script', displayName: 'Bad', startUrl: 'javascript:alert(1)' }
          ]
        })
      if (url.endsWith('/auth/signup')) return new Response(null, { status: 201 })
      if (url.endsWith('/auth/request-password')) return json(true)
      if (url.endsWith('/auth/reset-password')) return new Response(null, { status: 200 })
      if (url.endsWith('/auth/login')) return json(credentials)
      if (url.endsWith('/mobile/bootstrap')) return json({ user, organizations: [], activeOrganizationId: null })
      return json({ items: [], total: 0 })
    }
  })
  return { service, calls, saved }
}
const signup = {
  email: ' Person@Example.test ',
  password: 'test1234',
  confirmPassword: 'test1234',
  referralCode: ' CODE '
}

test('discovery follows server signup policy and only exposes configured provider names', async () => {
  const { service, calls } = fixture({ publicSignup: false })
  assert.deepEqual(await service.authOptions(), {
    publicSignup: false,
    ssoAvailable: false,
    providers: [{ provider: 'company', displayName: 'Company' }]
  })
  for (const { options } of calls) {
    assert.equal(options.headers.Origin, 'https://team.example.test')
    assert.equal(options.headers.Authorization, undefined)
    assert.equal(options.headers['tenant-id'], undefined)
    assert.equal(options.headers['organization-id'], undefined)
  }
})

test('signup accepts empty success bodies, normalizes email, never sends tenant/role or saves credentials', async () => {
  const { service, calls, saved } = fixture()
  assert.deepEqual(await dispatch(service, 'signup', { ...signup, tenantId: 'injected', role: 'ADMIN' }), {
    ok: true,
    value: undefined
  })
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    user: { email: 'person@example.test' },
    password: 'test1234',
    confirmPassword: 'test1234',
    referralCode: 'CODE'
  })
  assert.equal(service.profile, null)
  assert.equal(saved.length, 0)
})

test('invalid forms stop before network; password reset only consumes this service reset link', async () => {
  const { service, calls } = fixture()
  for (const input of [
    null,
    { ...signup, email: 'bad' },
    { ...signup, confirmPassword: 'other' },
    { ...signup, password: 'a' }
  ])
    await assert.rejects(service.signup(input), { status: 400 })
  for (const link of [
    'https://attacker.test/auth/reset-password?token=secret',
    `${config.webUrl}/auth/login?token=secret`,
    `${config.webUrl}/auth/reset-password`
  ])
    await assert.rejects(service.resetPassword({ ...signup, link }), { status: 400 })
  assert.equal(calls.length, 0)
  await service.resetPassword({
    ...signup,
    link: `${config.webUrl}/auth/reset-password?token=reset-secret&tenantId=ignored&email=ignored`
  })
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    token: 'reset-secret',
    password: 'test1234',
    confirmPassword: 'test1234'
  })
  assert.equal(service.credentials, null)
})

test('request/reset preserve API errors and never replay a failed mutation', async () => {
  for (const status of [400, 403, 409, 422]) {
    const { service, calls } = fixture({
      fetcher: () => json({ message: ['Password reset link is expired.', 'Request a new link.'] }, status)
    })
    await assert.rejects(
      service.resetPassword({ ...signup, link: `${config.webUrl}/auth/reset-password?token=expired` }),
      { status, message: 'Password reset link is expired. Request a new link.' }
    )
    assert.equal(calls.length, 1)
  }
  const { service, calls } = fixture()
  await service.requestPassword({ email: signup.email })
  assert.deepEqual(JSON.parse(calls[0].options.body), { email: 'person@example.test' })
})

test('SSO bootstraps the account, persists only host credentials and returns no secrets', async () => {
  let attempt
  const { service, saved } = fixture({
    ssoLogin: async (value) => {
      attempt = value
      return { ...credentials, user: { id: user.id } }
    }
  })
  const result = await dispatch(service, 'loginSso', { provider: 'company', startUrl: 'https://attacker.test' })
  assert.equal(result.ok, true)
  assert.equal(result.value.profile.user.id, user.id)
  assert.equal(attempt.startUrl, 'https://api.example.test/api/company/login/start')
  assert.equal(saved.at(-1).credentials.tenantId, user.tenantId)
  assert.doesNotMatch(JSON.stringify(result), /secret|refreshToken|startUrl/)
  service.logout()
})

test('SSO rejects unavailable providers and overlapping attempts; cancellation does not create a session', async () => {
  let finish
  const { service } = fixture({
    ssoLogin: () =>
      new Promise((resolve) => {
        finish = resolve
      })
  })
  await assert.rejects(service.loginSso({ provider: 'untrusted' }))
  const pending = service.loginSso({ provider: 'company' })
  await new Promise((resolve) => setImmediate(resolve))
  await assert.rejects(service.loginSso({ provider: 'company' }), { status: 409 })
  service.cancelSso()
  finish(credentials)
  await assert.rejects(pending, { status: 409 })
  assert.equal(service.profile, null)
  assert.equal(service.credentials, null)
})

test('late SSO results after service changes and mismatched bootstrap identities cannot sign in', async () => {
  let finish
  const { service } = fixture({
    ssoLogin: () =>
      new Promise((resolve) => {
        finish = resolve
      })
  })
  const pending = service.loginSso({ provider: 'company' })
  await new Promise((resolve) => setImmediate(resolve))
  service.configure({ ...service.config, apiUrl: 'https://new.example.test' })
  finish(credentials)
  await assert.rejects(pending, { status: 409 })
  assert.equal(service.credentials, null)
  const other = fixture({ ssoLogin: async () => ({ ...credentials, user: { id: 'wrong' } }) })
  await assert.rejects(other.service.loginSso({ provider: 'company' }), /Invalid sign-in response/)
  assert.equal(other.service.credentials, null)
  assert.equal(
    other.saved.some((value) => value.credentials),
    false
  )
})

test('callback requires exact web origin/path, nonce-bound returnTo and all credential fields', () => {
  const returnTo = '/?desktopAuth=test-nonce'
  const url = new URL(`${config.webUrl}/sign-in/success`)
  url.search = new URLSearchParams({
    jwt: credentials.token,
    refreshToken: credentials.refreshToken,
    userId: user.id,
    returnTo
  })
  assert.deepEqual(readSsoCallback(url.href, config.webUrl, returnTo), { ...credentials, user: { id: user.id } })
  assert.equal(readSsoCallback(url.href, config.webUrl, '/?desktopAuth=other'), null)
  const wrong = new URL(url)
  wrong.hostname = 'evil.test'
  assert.equal(readSsoCallback(wrong.href, config.webUrl, returnTo), null)
  wrong.href = url.href
  wrong.pathname += '/extra'
  assert.equal(readSsoCallback(wrong.href, config.webUrl, returnTo), null)
  for (const key of ['jwt', 'refreshToken', 'userId', 'returnTo']) {
    const missing = new URL(url)
    missing.searchParams.delete(key)
    assert.equal(readSsoCallback(missing.href, config.webUrl, returnTo), null)
  }
})

test('cancelling SSO during bootstrap cannot recreate credentials or persist a session', async () => {
  let finish
  const { service, saved } = fixture({
    ssoLogin: async () => credentials,
    fetcher: (url) =>
      url.endsWith('/mobile/bootstrap')
        ? new Promise((resolve) => {
            finish = resolve
          })
        : undefined
  })
  const pending = service.loginSso({ provider: 'company' })
  await new Promise((resolve) => setImmediate(resolve))
  service.cancelSso()
  finish(json({ user, organizations: [], activeOrganizationId: null }))
  await assert.rejects(pending, { status: 409 })
  assert.equal(service.credentials, null)
  assert.equal(
    saved.some((value) => value.credentials),
    false
  )
})
