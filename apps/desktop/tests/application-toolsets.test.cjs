const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DesktopService } = require('../electron/service.cjs')
const { dispatch } = require('../electron/dispatch.cjs')

const app = { pluginName: '@test/app', appName: 'bid' }
const requirement = {
  key: 'image-tools',
  pluginName: '@test/images',
  provider: 'images',
  label: { en_US: 'Image tools', zh_Hans: '图像工具' },
  providerAvailable: true,
  options: [{ id: 'source', name: 'Images', workspaceName: 'Organization', credentials: 'never-expose' }]
}
function fixture(override = () => undefined) {
  const calls = []
  const detail = {
    application: { ...app, id: 'app-id', displayName: 'Bid', config: {} },
    status: { status: 'not_installed', initializationAccess: 'allowed' },
    preflight: {
      supported: true,
      canInitialize: true,
      embeddingModels: [],
      visionModels: [],
      toolsetRequirements: [structuredClone(requirement)]
    }
  }
  const service = new DesktopService({
    fetcher: async (url, options) => {
      const path = new URL(url).pathname
      const body = options.body ? JSON.parse(options.body) : undefined
      calls.push({ path, body, ...options })
      calls.at(-1).body = body
      let result = await override(path, body, detail)
      if (result === undefined) {
        if (path.endsWith('/detail')) result = detail
        else if (path.endsWith('/initialize')) result = { status: 'ready', xpertId: 'assistant' }
        else if (path.endsWith('/credentials-schema'))
          result = [{ name: 'api_key', type: 'secret-input', required: true }]
        else if (path.endsWith('/tools'))
          result = [{ identity: { name: 'image', label: 'Generate image' }, schema: { type: 'object' } }]
        else if (path.endsWith('/prepare'))
          result = { status: 'configuring', workspaceId: 'server-workspace', canDiscardConfiguration: true }
        else if (path.endsWith('/instance')) result = { id: 'managed', credentials: 'never-expose' }
        else if (path.endsWith('/bind-toolset')) result = { status: 'configuring' }
        else throw new Error(`Unexpected request: ${path}`)
      }
      return result instanceof Response ? result : new Response(JSON.stringify(result))
    }
  })
  service.credentials = { token: 'account-secret', tenantId: 'tenant' }
  service.profile = { organizationId: 'organization' }
  return { service, calls, detail }
}

test('tool preflight includes configuring state and localized authorized options without credentials', async () => {
  const { service, detail } = fixture()
  detail.status.status = 'configuring'
  detail.status.canDiscardConfiguration = true
  const response = await dispatch(service, 'applicationSetup', app)
  assert.equal(response.ok, true)
  assert.equal(response.value.application.status, 'configuring')
  assert.equal(response.value.canConfigure, true)
  assert.equal(response.value.canDiscardConfiguration, true)
  assert.equal(response.value.toolsetRequirements[0].label, 'Image tools')
  assert.doesNotMatch(JSON.stringify(response), /never-expose|account-secret/)
})

test('native clients cannot initialize apps directly or edit credentials on ready installations', async () => {
  const { service, calls, detail } = fixture()
  assert.equal(service.initializeApplication, undefined)
  assert.equal((await dispatch(service, 'initializeApplication', app)).ok, false)
  assert.equal(calls.length, 0)
  detail.status = { status: 'ready', xpertId: 'already-installed', initializationAccess: 'allowed' }
  await assert.rejects(service.applicationToolsetSetup({ ...app, key: requirement.key }), { status: 409 })
  assert.equal(
    calls.some((call) => call.path.endsWith('/initialize')),
    false
  )
})

test('new tool configuration validates before preparing a workspace and saves then binds server-owned IDs', async () => {
  const { service, calls } = fixture()
  const setup = await dispatch(service, 'applicationToolsetSetup', { ...app, key: requirement.key })
  assert.equal(setup.ok, true)
  assert.equal(setup.value.fields[0].type, 'secret-input')
  assert.ok(calls.every((call) => call.method === 'GET'))
  const save = {
    ...app,
    key: requirement.key,
    name: 'New images',
    credentials: { api_key: 'input-secret' },
    tools: ['image']
  }
  for (const invalid of [
    { ...save, credentials: {} },
    { ...save, tools: [] },
    { ...save, tools: ['forged'] },
    { ...save, credentials: { api_key: 'x', injected: 'y' } }
  ])
    await assert.rejects(service.saveApplicationToolset(invalid), { status: 400 })
  assert.ok(calls.every((call) => call.method === 'GET'))
  const result = await service.saveApplicationToolset({
    ...save,
    workspaceId: 'forged',
    provider: 'forged',
    id: 'forged'
  })
  assert.deepEqual(result, { key: requirement.key, toolsetId: 'managed' })
  const writes = calls.filter((call) => call.method === 'POST')
  assert.deepEqual(
    writes.map((call) => call.path),
    [
      '/api/plugin-applications/prepare',
      '/api/xpert-toolset/builtin-provider/images/instance',
      '/api/plugin-applications/bind-toolset'
    ]
  )
  assert.equal(writes[1].body.workspaceId, 'server-workspace')
  assert.equal(writes[1].body.id, undefined)
  assert.deepEqual(writes[1].body.credentials, save.credentials)
  assert.equal(writes[1].body.tools[0].enabled, true)
  assert.deepEqual(writes[2].body, { ...app, key: requirement.key, toolsetId: 'managed' })
  assert.ok(writes.every((call) => call.headers['x-scope-level'] === 'organization'))
  assert.doesNotMatch(JSON.stringify(result), /secret/)
})

test('editing preserves saved secrets in the host and uses explicit disabled/enabled tool flags', async () => {
  const { service, calls, detail } = fixture((path) => {
    if (path === '/api/xpert-toolset/managed')
      return {
        id: 'managed',
        type: 'images',
        workspaceId: 'server-workspace',
        name: 'Managed',
        tools: [{ id: 'tool', name: 'image', enabled: false }]
      }
    if (path.endsWith('/credentials')) return { api_key: 'saved-secret' }
  })
  detail.preflight.toolsetRequirements[0].configuredToolsetId = 'managed'
  const setup = await service.applicationToolsetSetup({ ...app, key: requirement.key })
  assert.equal(setup.fields[0].hasValue, true)
  assert.equal(setup.fields[0].value, undefined)
  assert.equal(setup.tools[0].enabled, false)
  assert.doesNotMatch(JSON.stringify(setup), /saved-secret/)
  await service.saveApplicationToolset({
    ...app,
    key: requirement.key,
    name: 'Edited',
    credentials: {},
    tools: ['image']
  })
  const write = calls.find((call) => call.path.endsWith('/instance'))
  assert.equal(write.body.credentials.api_key, 'saved-secret')
  assert.equal(write.body.id, 'managed')
  assert.equal(write.body.tools[0].id, 'tool')
})

test('provider schemas requiring advanced controls fail closed without preparing or writing', async () => {
  const { service, calls } = fixture((path) =>
    path.endsWith('/credentials-schema') ? [{ name: 'model', type: 'copilot-model' }] : undefined
  )
  assert.equal((await service.applicationToolsetSetup({ ...app, key: requirement.key })).supported, false)
  await assert.rejects(
    service.saveApplicationToolset({ ...app, key: requirement.key, name: 'Tool', credentials: {}, tools: ['image'] }),
    { status: 400 }
  )
  assert.ok(calls.every((call) => call.method === 'GET'))
})

test('providers without credentials can configure tools and only the remote flow can discard', async () => {
  const { service, calls } = fixture((path) => {
    if (path.endsWith('/credentials-schema')) return []
  })
  await service.saveApplicationToolset({
    ...app,
    key: requirement.key,
    name: 'Seedream',
    credentials: {},
    tools: ['image']
  })
  assert.ok(calls.some((call) => call.method === 'POST'))
  assert.equal((await dispatch(service, 'discardApplicationConfiguration', app)).ok, false)
  assert.equal(
    calls.some((call) => call.path.endsWith('/discard-configuration')),
    false
  )
})
