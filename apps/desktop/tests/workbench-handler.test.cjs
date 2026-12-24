const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const { DesktopService } = require('../electron/service.cjs')

// Exercise the renderer handler together with the real service across the IPC boundary.
const handlerCode = ts.transpileModule(readFileSync(join(__dirname, '../src/workbench.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText

function createHandler(service, onSession, desktop, connection, openConversation, openProject) {
  class HostError extends Error {
    constructor(error) {
      super(error.message)
      this.status = error.status
      this.key = error.key
    }
  }
  const exports = {}
  runInNewContext(handlerCode, {
    exports,
    window: { xpertDesktop: desktop },
    require(id) {
      if (id === '@xpert-ai/contracts') return require('@xpert-ai/contracts')
      if (id === '@xpert-ai/desktop-protocol') return require('@xpert-ai/desktop-protocol')
      if (id === './host')
        return {
          HostError,
          invoke: async (method, input) => {
            try {
              return await service[method](input)
            } catch (error) {
              throw new HostError(error)
            }
          }
        }
      if (id === '../electron/project-navigation.mjs') return require('../electron/project-navigation.mjs')
      if (id === '../electron/workbench-platform.mjs') return require('../electron/workbench-platform.mjs')
      throw new Error(`Unexpected import: ${id}`)
    }
  })
  return exports.createWorkbenchHandler(
    'local-copy',
    'https://xpert.example',
    onSession,
    connection,
    openConversation,
    openProject
  )
}

function fixture() {
  const sessions = []
  const service = new DesktopService({
    fetcher: async (url, options) => {
      if (url.includes('workbench-navigation'))
        return Response.json({
          conversationId: 'conversation-B',
          xpertId: 'assistant-B',
          threadId: 'thread-B',
          projectId: 'project-B'
        })
      const body = JSON.parse(options.body)
      sessions.push(body)
      if (body.project?.id === 'forbidden') return Response.json({ message: 'Forbidden' }, { status: 403 })
      return Response.json({ client_secret: `cs-x-${body.assistant.id}` })
    }
  })
  service.profile = { user: { id: 'user', tenantId: 'tenant' }, organizationId: 'org' }
  service.credentials = { token: 'account-token', refreshToken: 'refresh', tenantId: 'tenant' }
  service.bots = [{ id: 'local-copy', assistantId: 'assistant-A' }]
  const changes = []
  return { service, sessions, changes, handle: createHandler(service, (session) => changes.push(session)) }
}

function navigation(payload) {
  return { commandKey: 'workbench.navigation.open', hostType: 'agent', hostId: 'spoofed', viewKey: 'tasks', payload }
}
const conversation = navigation({ target: 'assistant.conversation', conversationId: 'conversation-B' })
const project = navigation({
  target: 'assistant.project',
  projectId: 'project-B',
  assistantId: 'spoofed',
  xpertId: 'spoofed'
})

test('project navigation and refresh retain the host-resolved Assistant after A to B navigation', async () => {
  const { handle, sessions, changes } = fixture()
  const opened = await handle(conversation)
  assert.equal(opened.session.assistantId, 'assistant-B')
  const selected = await handle(project)
  assert.equal(selected.session.assistantId, 'assistant-B')
  assert.equal(selected.session.threadId, null)
  const renewed = await handle(project)
  assert.equal(renewed.session.assistantId, 'assistant-B')
  assert.deepEqual(
    sessions.slice(1),
    Array(2).fill({
      assistant: { id: 'assistant-B' },
      project: { id: 'project-B' }
    })
  )
  assert.equal(changes.length, 2, 'refresh must not reset the current conversation or Shell grant')
})

test('a new host starts with its own Bot even when another host navigated to B', async () => {
  const { handle, service } = fixture()
  await handle(conversation)
  const other = createHandler(service, () => {})
  assert.equal((await other(project)).session.assistantId, 'assistant-A')
  assert.equal((await handle(project)).session.assistantId, 'assistant-B')
})

test('the first Project navigation after restore uses the host current Assistant and still authorizes its binding', async () => {
  const { service, sessions } = fixture()
  const changes = []
  const handle = createHandler(service, (session) => changes.push(session), undefined, {
    assistantId: () => 'restored-role',
    connect: async () => undefined
  })
  const denied = await handle(
    navigation({ target: 'assistant.project', projectId: 'forbidden', assistantId: 'spoofed' })
  )
  assert.equal(denied.success, false)
  assert.equal(changes.length, 0)
  const opened = await handle(project)
  assert.equal(opened.session.assistantId, 'restored-role')
  assert.deepEqual(sessions, [
    { assistant: { id: 'restored-role' }, project: { id: 'forbidden' } },
    { assistant: { id: 'restored-role' }, project: { id: 'project-B' } }
  ])
})

test('project authorization failures do not change the active Assistant or fall back to A', async () => {
  const { handle, sessions, changes } = fixture()
  await handle(conversation)
  const denied = await handle(navigation({ target: 'assistant.project', projectId: 'forbidden' }))
  assert.equal(denied.success, false)
  assert.equal(denied.code, 'forbidden')
  assert.equal(changes.length, 1)
  assert.deepEqual(sessions[1], { assistant: { id: 'assistant-B' }, project: { id: 'forbidden' } })
  assert.equal((await handle(project)).session.assistantId, 'assistant-B')
})

test('generic capture forwarding keeps shell activation separate from plugin payload claims', async () => {
  for (const userActivated of [true, false, undefined]) {
    const received = []
    const handle = createHandler({}, () => {}, {
      audioCapture: async (request) => {
        received.push(request)
        return { success: true, data: { status: 'starting' } }
      }
    })
    const payload = { delivery: { eventAction: 'event', chunkAction: 'chunk' }, userActivated: !userActivated }
    const result = await handle({
      commandKey: 'desktop.audio.capture.start',
      payload,
      userActivated,
      hostType: 'agent',
      hostId: 'assistant',
      viewKey: 'audio-view'
    })
    assert.equal(result.success, true)
    assert.equal(received.length, 1)
    assert.equal(received[0].userActivated, userActivated === true)
    assert.equal(received[0].payload, payload)
    assert.equal(received[0].botId, 'local-copy')
    assert.equal(received[0].viewKey, 'audio-view')
  }
})

test('web-only hosts report the missing Desktop capability and unknown audio commands stay unsupported', async () => {
  const handle = createHandler({}, () => {})
  assert.equal((await handle({ commandKey: 'desktop.audio.capture.start', payload: {} })).code, 'desktop_required')
  assert.equal((await handle({ commandKey: 'desktop.audio.capture.unknown', payload: {} })).code, 'unsupported')
})

const connectCommand = {
  commandKey: 'workspace.connector.connect',
  hostType: 'agent',
  hostId: 'assistant-A',
  viewKey: 'code-review',
  payload: { provider: 'github', assistantId: 'forged', bindingId: 'forged', organizationId: 'forged' }
}

test('provider commands prepare a trusted binding and reuse the connection flow until it finishes', async () => {
  const calls = []
  let complete
  const handle = createHandler(
    {
      preparePluginConnection: async (input) => {
        calls.push(['prepare', input])
        return { success: true, data: { assistantId: 'assistant-A', bindingId: 'binding' } }
      }
    },
    () => {},
    undefined,
    {
      assistantId: () => 'assistant-A',
      connect: (input) => {
        calls.push(['connect', input])
        return new Promise((resolve) => {
          complete = resolve
        })
      }
    }
  )
  let finished = false
  const first = handle(connectCommand).then((result) => {
    finished = true
    return result
  })
  const duplicate = handle(connectCommand)
  for (let i = 0; i < 10; i++) await Promise.resolve()
  assert.equal(finished, false, 'opening authorization must not report a connected account')
  assert.equal(calls.length, 2, 'duplicate clicks must not create another binding or authorization attempt')
  assert.equal(
    JSON.stringify(calls),
    JSON.stringify([
      ['prepare', { assistantId: 'assistant-A', provider: 'github' }],
      ['connect', { assistantId: 'assistant-A', bindingId: 'binding' }]
    ])
  )
  assert.equal((await handle({ ...connectCommand, payload: { provider: 'another' } })).code, 'connection_in_progress')
  complete({ status: 'connected' })
  assert.equal((await first).data.status, 'connected')
  assert.equal((await duplicate).success, true)
})

test('invalid providers and stale Assistant contexts cannot start authorization', async () => {
  let assistantId = 'assistant-A'
  let resolve
  let connected = false
  const handle = createHandler(
    {
      preparePluginConnection: () =>
        new Promise((done) => {
          resolve = done
        })
    },
    () => {},
    undefined,
    {
      assistantId: () => assistantId,
      connect: async () => {
        connected = true
        return { status: 'connected' }
      }
    }
  )
  assert.equal((await handle({ ...connectCommand, payload: { provider: '../github' } })).code, 'invalid_payload')
  assert.equal((await handle({ ...connectCommand, hostType: 'project' })).code, 'invalid_payload')
  assert.equal((await handle({ ...connectCommand, hostId: 'other' })).code, 'context_changed')
  const pending = handle(connectCommand)
  assistantId = 'other'
  resolve({ success: true, data: { assistantId: 'assistant-A', bindingId: 'binding' } })
  assert.equal((await pending).code, 'context_changed')
  assert.equal(connected, false)
})

test('connection failures retain actionable codes and cancellation never claims success as connected', async () => {
  for (const code of ['connector_not_installed', 'workspace_management_required']) {
    const handle = createHandler(
      { preparePluginConnection: async () => ({ success: false, code }) },
      () => {},
      undefined,
      {
        assistantId: () => 'assistant-A',
        connect: () => assert.fail('must not authorize')
      }
    )
    assert.equal((await handle(connectCommand)).code, code)
  }
  for (const [status, key, code] of [
    [401, undefined, 'authentication_required'],
    [403, undefined, 'forbidden'],
    [408, undefined, 'connection_timeout'],
    [409, undefined, 'context_changed'],
    [502, 'connection_navigation_failed', 'connection_navigation_failed'],
    [500, undefined, 'connection_failed']
  ]) {
    const handle = createHandler(
      {
        preparePluginConnection: async () => {
          throw { status, key, message: 'failure' }
        }
      },
      () => {},
      undefined,
      {
        assistantId: () => 'assistant-A',
        connect: () => assert.fail('must not authorize')
      }
    )
    assert.equal((await handle(connectCommand)).code, code)
  }
  const handle = createHandler(
    {
      preparePluginConnection: async () => ({
        success: true,
        data: { assistantId: 'assistant-A', bindingId: 'binding' }
      })
    },
    () => {},
    undefined,
    {
      assistantId: () => 'assistant-A',
      connect: async () => ({ status: 'cancelled' })
    }
  )
  assert.equal((await handle(connectCommand)).data.status, 'cancelled')
})

test('GitHub button reaches the real host preparation, browser handoff, and verified completion', async (t) => {
  let binding
  let creates = 0
  let active = false
  const calls = []
  const scope = { type: 'workspace', workspaceId: 'workspace' }
  const service = new DesktopService({
    fetcher: async (url, options) => {
      calls.push({ url, options })
      assert.equal(options.headers['organization-id'], 'org')
      assert.equal(options.headers['tenant-id'], 'tenant')
      assert.equal(options.headers['x-scope-level'], 'organization')
      if (url.includes('/api/ai/assistants/'))
        return Response.json({
          scope,
          workspaceScope: scope,
          canManageWorkspace: true,
          items: binding
            ? [
                {
                  bindingId: binding.id,
                  provider: 'github',
                  scope,
                  authorizationMode: 'shared',
                  status: active ? 'active' : 'disconnected',
                  granted: active,
                  canManage: true
                }
              ]
            : []
        })
      if (url.includes('/definitions?')) return Response.json([{ provider: 'github' }])
      if (options.method === 'POST') {
        creates++
        binding = { id: 'binding', ...JSON.parse(options.body) }
        return Response.json(binding)
      }
      return Response.json(binding ? [binding] : [])
    }
  })
  service.profile = { user: { id: 'user', tenantId: 'tenant' }, organizationId: 'org' }
  service.credentials = { token: 'test-token', tenantId: 'tenant' }
  service.bots = [{ id: 'local-copy', assistantId: 'assistant-A' }]
  const exports = {}
  runInNewContext(
    ts.transpileModule(readFileSync(join(__dirname, '../src/workspace-connection-flow.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText,
    { exports, setTimeout, clearTimeout }
  )
  const opened = []
  let browserOpened
  const opening = new Promise((resolve) => {
    browserOpened = resolve
  })
  const flow = exports.createWorkspaceConnectionFlow({
    assistantId: 'assistant-A',
    start: (request) => service.startPluginConnection(request),
    check: (attemptId) => service.checkPluginConnection({ attemptId }),
    cancel: (attemptId) => service.cancelPluginConnection({ attemptId }),
    open: async (target) => {
      opened.push(require('../electron/workbench-platform.mjs').platformCommandUrl('https://xpert.example', target))
      browserOpened()
    },
    onProgress() {},
    isFatal: () => true,
    invalidRequest: () => new Error('Invalid request')
  })
  t.after(() => flow.cancel())
  const handle = createHandler(service, () => {}, undefined, {
    assistantId: () => 'assistant-A',
    connect: flow.connect
  })
  let finished = false
  const pending = handle(connectCommand).then((result) => {
    finished = true
    return result
  })
  await opening
  assert.equal(finished, false)
  assert.equal(creates, 1)
  const url = new URL(opened[0])
  assert.equal(url.pathname, '/workspace-connection')
  assert.equal(url.searchParams.get('assistantId'), 'assistant-A')
  assert.equal(url.searchParams.get('bindingId'), 'binding')
  assert.equal(url.searchParams.get('organizationId'), 'org')
  await new Promise(setImmediate)
  active = true
  await flow.check()
  const result = await pending
  assert.equal(result.success, true)
  assert.equal(result.data.status, 'connected')
  assert.doesNotMatch(JSON.stringify(result), /test-token|org|binding/)
  assert.equal((await handle(connectCommand)).data.status, 'connected')
  assert.equal(creates, 1)
  assert.equal(opened.length, 1, 'already connected accounts do not open another authorization page')
})

const inbox = {
  hostType: 'agent',
  hostId: '20000000-0000-4000-8000-000000000001',
  viewKey: 'platform.event-inbox__inbox',
  commandKey: 'open_conversation',
  payload: { receiptId: '10000000-0000-4000-8000-000000000001' }
}
const inboxAction = {
  type: 'open_conversation',
  assistantId: inbox.hostId,
  conversationId: '30000000-0000-4000-8000-000000000001',
  threadId: 'original-thread'
}

function inboxFixture(lookup) {
  const { service } = fixture()
  let assistantId = inbox.hostId
  const opened = []
  service.request = async (path, options) => {
    const base = `/api/view-hosts/agent/${inbox.hostId}/views/${inbox.viewKey}`
    assert.equal(path, `${base}/data?selectionId=${inbox.payload.receiptId}`)
    assert.equal(options.scope, 'organization')
    return { item: await lookup(service) }
  }
  const handle = createHandler(
    service,
    () => {},
    undefined,
    { assistantId: () => assistantId },
    (action) => opened.push(action)
  )
  return {
    handle,
    opened,
    leave: () => {
      assistantId = undefined
    }
  }
}

test('the Assistant workbench opens the authorized thread for the exact inbox receipt', async () => {
  const { handle, opened } = inboxFixture(() => ({ id: inbox.payload.receiptId, conversationAction: inboxAction }))
  assert.equal((await handle(inbox)).success, true)
  assert.deepEqual(opened, [inboxAction])
})

test('the workbench ignores a forged destination and commands from other views or hosts', async () => {
  let reads = 0
  const { handle, opened } = inboxFixture(() => {
    reads++
  })
  for (const request of [
    { ...inbox, viewKey: 'another-view' },
    { ...inbox, hostType: 'user' },
    { ...inbox, hostId: 'another-assistant' },
    { ...inbox, payload: { ...inbox.payload, threadId: 'another-thread' } }
  ])
    assert.equal((await handle(request)).success, false)
  assert.equal(reads, 0)
  assert.deepEqual(opened, [])
})

test('a revoked, mismatched or stale receipt cannot navigate after the detail was displayed', async () => {
  for (const item of [
    { id: inbox.payload.receiptId },
    { id: 'another-receipt', conversationAction: inboxAction },
    { id: inbox.payload.receiptId, conversationAction: { ...inboxAction, assistantId: 'another-assistant' } }
  ]) {
    const { handle, opened } = inboxFixture(() => item)
    assert.equal((await handle(inbox)).success, false)
    assert.deepEqual(opened, [])
  }
  for (const change of ['assistant', 'organization', 'login']) {
    const { handle, opened, leave } = inboxFixture((service) => {
      if (change === 'assistant') leave()
      else if (change === 'organization') service.profile.organizationId = 'another-org'
      else service.generation++
      return { id: inbox.payload.receiptId, conversationAction: inboxAction }
    })
    assert.equal((await handle(inbox)).success, false)
    assert.deepEqual(opened, [])
  }
})

test('project pipelines use the app project host and never fall through to the browser', async () => {
  let external = 0,
    internal = 0
  const handler = createHandler(
    {},
    () => {},
    {
      openPlatform: () => {
        external++
        return true
      }
    },
    undefined,
    undefined,
    async (target) => {
      internal++
      assert.equal(target.projectId, 'project')
      return true
    }
  )
  const result = await handler({
    commandKey: 'workbench.navigation.open',
    payload: { target: 'project.pipelines', projectId: 'project' }
  })
  assert.equal(result.success, true)
  assert.equal(result.external, false)
  const invalid = await handler({
    commandKey: 'workbench.navigation.open',
    payload: { target: 'project.pipelines', projectId: '../other' }
  })
  assert.equal(invalid.success, false)
  assert.equal(internal, 1)
  assert.equal(external, 0)
})

test('cross-thread execution carries the authorized source view and its round through ChatKit normalization', async () => {
  const { service } = fixture()
  const positions = []
  const handler = createHandler(service, (_, view) => positions.push(view), undefined, {
    assistantId: () => 'assistant-A'
  })
  const focus = {
    pipelineInstanceId: '00000000-0000-4000-8000-000000000001',
    pipelineRoundId: '00000000-0000-4000-8000-000000000002',
    pipelineNodeId: '00000000-0000-4000-8000-000000000003',
    pipelineReturn: 'canvas',
    pipelineScale: 0.8,
    scrollLeft: 130,
    configure: true
  }
  const result = await handler({
    ...navigation({
      target: 'assistant.conversation',
      conversationId: 'conversation-B',
      executionId: 'execution',
      query: { parameters: focus }
    }),
    hostId: 'assistant-A',
    viewKey: 'platform.project-tasks__timeline'
  })
  assert.equal(result.success, true)
  assert.equal(positions[0].assistantId, 'assistant-A')
  assert.equal(positions[0].projectId, 'project-B')
  assert.equal(positions[0].parameters.pipelineRoundId, focus.pipelineRoundId)
  assert.equal(positions[0].parameters.scrollLeft, 130)
  assert.equal(positions[0].parameters.configure, undefined)
  assert.equal(positions[0].restoreLayout, true)
})

test('only the active project tasks view can update a history viewport', async () => {
  const { service } = fixture()
  const updates = []
  const handler = createHandler(service, () => {}, undefined, {
    assistantId: () => 'assistant-A',
    updateHistory: (id, fields) => updates.push([id, fields])
  })
  const request = {
    hostType: 'agent',
    hostId: 'assistant-A',
    viewKey: 'platform.project-tasks__timeline',
    commandKey: 'project.pipeline.history.update',
    payload: {
      visit: '3',
      parameters: { pipelineScale: 0.75, scrollLeft: 180, onlyBlocked: 'invalid', projectId: 'other' }
    }
  }
  assert.equal((await handler({ ...request, hostId: 'assistant-B' })).success, false)
  assert.equal((await handler({ ...request, viewKey: 'other' })).success, false)
  assert.equal((await handler(request)).success, true)
  assert.deepEqual(JSON.parse(JSON.stringify(updates)), [['3', { pipelineScale: 0.75, scrollLeft: 180 }]])
})

test('the project setup action opens only the explicitly chosen and authorized project assistant', async () => {
  const { service, sessions, changes } = fixture()
  const handle = createHandler(service, (session) => changes.push(session), undefined, {
    assistantId: () => 'assistant-A'
  })
  const request = {
    ...navigation({ target: 'assistant.project', projectId: 'project-B', xpertId: 'assistant-B' }),
    hostId: 'assistant-A',
    viewKey: 'chatkit.project-setup',
    userActivated: true
  }
  assert.equal((await handle({ ...request, userActivated: false })).success, false)
  assert.equal((await handle({ ...request, hostId: 'assistant-C' })).success, false)
  assert.equal((await handle({ ...request, payload: { ...request.payload, threadId: 'other' } })).success, false)
  assert.equal(sessions.length, 0)
  assert.equal((await handle({ ...request, payload: { ...request.payload, projectId: 'forbidden' } })).success, false)
  assert.equal(changes.length, 0)
  assert.equal((await handle(request)).success, true)
  assert.equal(changes[0].assistantId, 'assistant-B')
  assert.equal(changes[0].projectId, 'project-B')
  assert.deepEqual(sessions.at(-1), { assistant: { id: 'assistant-B' }, project: { id: 'project-B' } })
})

test('only the active assistant can suggest a new project and cannot assign roles or submit it', async () => {
  const seen = []
  const handle = createHandler({}, () => assert.fail('no automatic session'), undefined, {
    assistantId: () => 'active',
    createProject: (preset) => {
      seen.push({ ...preset })
      return true
    }
  })
  const payload = { applicationKey: 'studio:app', projectTypeKey: 'coding', sopKey: 'example@1' }
  const request = { hostType: 'agent', hostId: 'active', viewKey: 'sample', commandKey: 'project.create.open', payload }
  assert.equal((await handle({ ...request, hostId: 'other' })).success, false)
  assert.equal((await handle({ ...request, payload: { ...payload, appointmentIds: {} } })).success, false)
  assert.equal((await handle({ ...request, payload: { ...payload, sopKey: 'bad' } })).success, false)
  assert.equal((await handle(request)).success, true)
  assert.deepEqual(seen, [payload])
})

test('only built-in settings advertise sharing and only verified built-ins use signed-in view actions', async () => {
  const { service } = fixture()
  const commandKey = 'workbench.host.action'
  const viewKey = 'platform.assistant-settings__settings'
  const manifest = {
    key: viewKey,
    hostType: 'agent',
    slot: 'agent.workbench',
    view: { type: 'remote_component' },
    source: { provider: 'platform.assistant-settings' },
    actions: [{ key: 'saveSharing' }, { key: 'hostAction' }],
    clientCommands: []
  }
  const operations = []
  service.request = async (path, options) => {
    assert.equal(options.scope, 'organization')
    if (path.endsWith('/slots/agent.workbench/views')) return [manifest]
    operations.push([path, options.method, options.body])
    assert.equal(options.viewProjectId, 'project')
    return { success: true, data: { effect: 'result', value: { saved: true } } }
  }
  assert.equal(await service.assistantSharingAvailable('local-copy'), true)
  manifest.actions = []
  assert.equal(await service.assistantSharingAvailable('local-copy'), false)
  manifest.actions = [{ key: 'saveSharing' }, { key: 'hostAction' }]
  const handle = createHandler(service, () => assert.fail(), undefined, {
    assistantId: () => 'assistant-A',
    projectId: () => 'project'
  })
  const request = {
    commandKey,
    hostType: 'agent',
    hostId: 'assistant-A',
    viewKey,
    payload: { input: { sample: true } }
  }
  assert.equal((await handle(request)).success, false)
  manifest.clientCommands.push({ key: commandKey })
  assert.deepEqual(await handle(request), { saved: true })
  for (const patch of [{ viewKey: 'foreign' }, { hostId: 'assistant-B' }, { payload: { op: 'load', url: '/other' } }]) {
    assert.equal((await handle({ ...request, ...patch })).success, false)
  }
  manifest.source.plugin = 'plugin'
  assert.equal(await service.assistantSharingAvailable('local-copy'), false)
  assert.equal((await handle(request)).success, false)
  assert.deepEqual(operations, [
    [
      '/api/view-hosts/agent/assistant-A/views/platform.assistant-settings__settings/actions/hostAction',
      'POST',
      request.payload
    ]
  ])
})

test('sharing shortcut retains only the current project of the same organization and assistant', () => {
  const { sharingTarget } = require('../src/workbench-entry.ts')
  const current = { assistantId: 'a', projectId: 'project', organizationId: 'org' }
  const target = sharingTarget('a', 'org', current)
  assert.equal(target.projectId, 'project')
  assert.equal(target.parameters.section, 'sharing')
  assert.equal(sharingTarget('b', 'org', current).projectId, null)
  assert.equal(sharingTarget('a', 'other', current).projectId, null)
})

test('host actions handle local effects without returning their contents to the frame', async () => {
  const { runHostAction } = require('../electron/workbench-host-action.cjs')
  const fake = 'synthetic-only'
  const writes = [],
    urls = [],
    requests = []
  const system = () => ({
    clipboard: { writeText: (text) => writes.push(text) },
    shell: { openExternal: async (url) => urls.push(url) },
    dialog: { showSaveDialog: async () => ({ canceled: true }) }
  })
  let data
  const service = {
    config: { webUrl: 'https://web.example.test' },
    async request(path, options) {
      requests.push({ path, options })
      return { success: true, data }
    }
  }
  const call = (payload = { input: { sample: true } }, active = () => true) =>
    runHostAction(service, '/bound', null, payload, active, system)
  assert.deepEqual(await call({ clipboard: 'local' }), { saved: true })
  assert.equal((await call({ effect: 'clipboard', text: fake })).success, false)
  assert.equal(requests.length, 0)
  data = { effect: 'clipboard', text: fake }
  assert.deepEqual(await call(), { saved: true })
  assert.equal(requests[0].options.retry, false)
  assert.equal(requests[0].path, '/bound/actions/hostAction')
  let fresh = true
  assert.equal(
    (
      await call(undefined, () => {
        const old = fresh
        fresh = false
        return old
      })
    ).code,
    'stale_context'
  )
  assert.deepEqual(writes, ['local', fake])
  data = { effect: 'download', filename: '../file.yaml', content: fake }
  assert.equal((await call()).success, false)
  data = { effect: 'download', filename: 'file.yaml', content: fake }
  assert.deepEqual(await call(), { canceled: true })
  for (const url of [
    '//foreign.example',
    'file:///tmp/test',
    'javascript:alert(1)',
    'https://docs.xpertai.cn.evil.test'
  ]) {
    data = { effect: 'open', url }
    assert.equal((await call()).success, false)
  }
  for (const url of ['/local', 'https://docs.xpertai.cn/example']) {
    data = { effect: 'open', url }
    assert.deepEqual(await call(), { saved: true })
  }
  assert.deepEqual(urls, ['https://web.example.test/local', 'https://docs.xpertai.cn/example'])
  data = { token: fake }
  assert.deepEqual(await call(), { success: false, code: 'failed' })
})

test('application project command verifies the active assistant manifest, ignores forged payloads and blocks busy or stale contexts', async () => {
  const { WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND } = require('@xpert-ai/contracts')
  const assistantId = '22222222-2222-4222-8222-222222222222'
  const currentProjectId = '11111111-1111-4111-8111-111111111111'
  const organizationId = '33333333-3333-4333-8333-333333333333'
  const viewKey = 'sample.app__board'
  let declared = true
  const team = {
    projectType: { applicationKey: 'example:app', projectTypeKey: 'case' },
    assistants: [{ id: assistantId, name: 'Suite Assistant' }]
  }
  let activeAssistant = assistantId
  let activeProject = currentProjectId
  let dialogOpen = false
  let releasePreview
  let notifyPreviewStarted
  const previewStarted = new Promise((resolve) => {
    notifyPreviewStarted = resolve
  })
  let gated = false
  const opened = []
  const service = new DesktopService({
    fetcher: async (url) => {
      if (url.includes('/slots/agent.workbench/views'))
        return Response.json([
          {
            key: viewKey,
            hostType: 'agent',
            slot: 'agent.workbench',
            visible: true,
            clientCommands: declared ? [{ key: WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND }] : []
          }
        ])
      if (url.includes('/api/xpert-project/application-assistants')) {
        if (gated) {
          notifyPreviewStarted()
          await new Promise((resolve) => {
            releasePreview = resolve
          })
        }
        return Response.json(team)
      }
      throw new Error(`Unexpected URL: ${url}`)
    }
  })
  service.credentials = { token: 'test-token', tenantId: 'tenant' }
  service.profile = {
    user: { id: 'human', tenantId: 'tenant' },
    organizationId,
    organizations: [{ id: organizationId }]
  }
  service.bots = [{ id: 'local-copy', assistantId }]
  const handle = createHandler(service, () => assert.fail('no automatic session'), undefined, {
    assistantId: () => activeAssistant,
    projectId: () => activeProject,
    isApplicationProjectOpen: () => dialogOpen,
    createApplicationProject: (target) => {
      if (dialogOpen) return false
      dialogOpen = true
      opened.push(target)
      return true
    }
  })
  const request = {
    commandKey: WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND,
    hostType: 'agent',
    hostId: assistantId,
    viewKey,
    payload: { xpertId: 'forged', organizationId: 'forged', name: 'Forged' }
  }

  const plain = (value) => JSON.parse(JSON.stringify(value))
  assert.deepEqual(plain(await handle({ ...request, hostType: 'project' })), { success: false, code: 'forbidden' })
  assert.deepEqual(plain(await handle({ ...request, hostId: '44444444-4444-4444-8444-444444444444' })), {
    success: false,
    code: 'forbidden'
  })
  assert.deepEqual(plain(await handle({ ...request, resourceCard: true })), { success: false, code: 'forbidden' })

  declared = false
  assert.deepEqual(plain(await handle(request)), { success: false, code: 'forbidden' })
  assert.equal(opened.length, 0)

  declared = true
  gated = true
  const inFlight = handle(request)
  assert.deepEqual(plain(await handle(request)), { success: false, code: 'busy' })
  await previewStarted
  activeProject = null
  releasePreview()
  assert.deepEqual(plain(await inFlight), { success: false, code: 'context_changed' })
  assert.equal(opened.length, 0)

  gated = false
  activeProject = currentProjectId
  assert.deepEqual(plain(await handle(request)), { success: true, status: 'opened' })
  assert.deepEqual(plain(opened), [{ assistantId, projectId: currentProjectId, organizationId, viewKey, team }])
  assert.deepEqual(plain(await handle(request)), { success: false, code: 'busy' })
})
