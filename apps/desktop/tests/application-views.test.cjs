const test = require('node:test')
const assert = require('node:assert/strict')
const { createApplicationViewMethods } = require('../electron/application-views.cjs')

function fixture(mode = 'discover') {
  const key = 'platform.application-management__' + mode
  const manifest = {
    key,
    hostType: 'organization',
    slot: 'organization.applications',
    view: { type: 'remote_component', protocolVersion: 1 },
    actions: [{ key: 'detail' }, { key: 'progress' }, { key: 'cover' }]
  }
  const context = {
    organization: { id: 'org' },
    enabled: true,
    canManageApplications: true,
    applications: { status: 'not_started' },
    personal: {}
  }
  const calls = []
  const service = {
    ...createApplicationViewMethods(Error),
    generation: 1,
    profile: { user: { id: 'user' }, organizations: [{ id: 'org' }], organizationId: 'org' },
    credentials: { tenantId: 'tenant' },
    async request(path, opts) {
      assert.equal(opts.scope, 'organization')
      calls.push([path, opts])
      if (path === '/api/organization-onboarding') return context
      const root = '/api/organization/application-views/org/' + mode + '/'
      assert.ok(path.startsWith(root))
      if (path === root + 'manifest') return manifest
      if (path === root + 'entry') return { key, html: '<strong>Example</strong>' }
      return { success: true }
    }
  }
  return { service, manifest, context, calls, open: () => service.openApplicationView({ organizationId: 'org', mode }) }
}
test('organization guide respects permission, completion, platform mode and personal defer', async () => {
  const { service, context } = fixture()
  const read = () => service.organizationEntry('org')
  assert.deepEqual(await read(), { allowed: true, show: true })
  context.applications.status = 'in_progress'
  assert.equal((await read()).show, true)
  context.personal.applicationsDeferred = true
  assert.deepEqual(await read(), { allowed: true, show: false })
  context.personal.applicationsDeferred = false
  context.applications.status = 'completed'
  assert.deepEqual(await read(), { allowed: true, show: false })
  context.canManageApplications = false
  assert.deepEqual(await read(), { allowed: false, show: false })
  context.canManageApplications = true
  context.enabled = false
  assert.equal((await read()).allowed, false)
  await assert.rejects(service.organizationEntry('other'))
})
test('application discovery binds the signed-in organization and cannot mutate onboarding', async (t) => {
  const { service, open, calls } = fixture()
  await assert.rejects(service.openApplicationView({ mode: 'setup', organizationId: 'other' }))
  await assert.rejects(service.openApplicationView({ mode: '../setup', organizationId: 'org' }))
  assert.equal(calls.length, 0)
  const { sessionId, entryUrl } = await open()
  t.after(() => service.closeApplicationView(sessionId))
  const frame = await fetch(entryUrl)
  assert.equal(frame.status, 200)
  assert.match(frame.headers.get('content-security-policy'), /sandbox allow-scripts/)
  const request = (operation, actionKey) => service.applicationViewRequest({ sessionId, operation, actionKey })
  await request('data')
  await request('action', 'cover')
  assert.equal(calls.at(-1)[1].body.actionKey, 'cover')
  await request('action', 'detail')
  assert.equal(calls.at(-1)[1].body.actionKey, 'detail')
  for (const key of ['progress', 'complete', 'defer', 'ensure-plugin', 'unknown'])
    await assert.rejects(request('action', key))
  await assert.rejects(request('file'))
  assert.equal(calls.length, 5)
  service.generation++
  await assert.rejects(request('data'))
  assert.equal((await fetch(entryUrl)).status, 404)
})
test('guide rejects an unexpected manifest and a stale response after a user switch', async (t) => {
  const { service, open, manifest } = fixture('setup')
  const original = manifest.key
  manifest.key = 'another.extension'
  await assert.rejects(open())
  manifest.key = original
  const { sessionId } = await open()
  t.after(() => service.closeApplicationView(sessionId))
  await service.applicationViewRequest({
    sessionId,
    operation: 'action',
    actionKey: 'progress',
    input: { revision: 1 }
  })
  service.request = async () => {
    service.profile.user = { id: 'other' }
    return { items: [] }
  }
  await assert.rejects(service.applicationViewRequest({ sessionId, operation: 'data' }))
})
test('closing a remote view revokes both the entry and authenticated methods', async () => {
  const { service, open } = fixture()
  const { sessionId, entryUrl } = await open()
  service.closeApplicationView(sessionId)
  assert.equal((await fetch(entryUrl)).status, 404)
  await assert.rejects(service.applicationViewRequest({ sessionId, operation: 'data' }))
})

test('only a declared, organization-bound remote view can share roles and submit initialization', async (t) => {
  const { service, open, calls, manifest } = fixture()
  const { sessionId } = await open()
  t.after(() => service.closeApplicationView(sessionId))
  const action = (actionKey, input = {}) =>
    service.applicationViewRequest({ sessionId, operation: 'action', actionKey, input })
  await assert.rejects(action('initialize-with-sharing'))
  for (const key of ['role-sharing', 'share-users', 'share-groups', 'initialize-with-sharing']) {
    manifest.actions.push({ key })
    const payload =
      key === 'initialize-with-sharing'
        ? { initialization: { roleAssignments: {}, systemIntegrations: {} }, sharing: {} }
        : {}
    await action(key, payload)
    assert.deepEqual(calls.at(-1)[1].body, { actionKey: key, input: payload })
  }
  service.generation++
  await assert.rejects(action('initialize-with-sharing'))
})

test('model, settings and notification writes require a live scoped view and declared actions', async (t) => {
  const { service, open, calls, manifest } = fixture()
  const { sessionId } = await open()
  t.after(() => service.closeApplicationView(sessionId))
  const target = { pluginName: 'example', appName: 'demo', installationScope: 'organization' }
  const notifications = {
    revision: 3,
    channels: { email: { enabled: true, configVersion: 1, config: { delivery: 'card' } } }
  }
  for (const [actionKey, payload] of [
    ['notifications', {}],
    ['save-notifications', { notifications }],
    ['settings', {}],
    ['save-settings', { organizationSettings: { revision: 4 } }],
    ['model-setup', { step: 'connections' }],
    ['discard', {}]
  ]) {
    const input = { ...target, ...payload }
    const request = () => service.applicationViewRequest({ sessionId, operation: 'action', actionKey, input })
    await assert.rejects(request())
    manifest.actions.push({ key: actionKey })
    await request()
    assert.deepEqual(calls.at(-1)[1].body, { actionKey, input })
    assert.equal(calls.at(-1)[1].scope, 'organization')
  }
  service.profile.organizationId = 'other'
  await assert.rejects(
    service.applicationViewRequest({
      sessionId,
      operation: 'action',
      actionKey: 'save-notifications',
      input: { ...target, notifications }
    })
  )
})
test('only discovery can update and resume an app, even if a setup manifest advertises release actions', async (t) => {
  for (const mode of ['setup', 'discover']) {
    const { service, open, manifest } = fixture(mode)
    const { sessionId } = await open()
    t.after(() => service.closeApplicationView(sessionId))
    for (const actionKey of ['overview', 'update-progress', 'update']) {
      const request = () => service.applicationViewRequest({ sessionId, operation: 'action', actionKey, input: {} })
      await assert.rejects(request())
      manifest.actions.push({ key: actionKey })
      if (mode === 'setup') await assert.rejects(request())
      else await request()
    }
  }
})

test('expert reviews require declared actions and a live session for the same organization', async (t) => {
  const { service, open, calls, manifest } = fixture()
  const { sessionId } = await open()
  t.after(() => service.closeApplicationView(sessionId))
  const action = (actionKey) =>
    service.applicationViewRequest({ sessionId, operation: 'action', actionKey, input: { expertId: 'expert' } })
  for (const key of ['expert-requests', 'review-expert-request']) {
    await assert.rejects(action(key))
    manifest.actions.push({ key })
    await action(key)
    assert.deepEqual(calls.at(-1)[1].body, { actionKey: key, input: { expertId: 'expert' } })
  }
  service.profile.organizationId = 'other'
  await assert.rejects(action('review-expert-request'))
})

test('installed management actions require a live discovery session and explicit host support', async (t) => {
  for (const mode of ['setup', 'discover']) {
    const { service, open, manifest, calls } = fixture(mode)
    const { sessionId } = await open()
    t.after(() => service.closeApplicationView(sessionId))
    for (const actionKey of ['management', 'reset-preview', 'reset']) {
      const send = () => service.applicationViewRequest({ sessionId, operation: 'action', actionKey })
      await assert.rejects(send())
      manifest.actions.push({ key: actionKey })
      if (mode === 'setup') await assert.rejects(send())
      else {
        await send()
        assert.equal(calls.at(-1)[1].body.actionKey, actionKey)
      }
    }
    service.generation++
    await assert.rejects(service.applicationViewRequest({ sessionId, operation: 'action', actionKey: 'reset' }))
  }
})
