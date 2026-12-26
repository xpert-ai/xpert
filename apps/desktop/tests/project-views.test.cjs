const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DesktopService } = require('../electron/service.cjs')
const projectId = '11111111-1111-4111-8111-111111111111'
const organizationId = '22222222-2222-4222-8222-222222222222'
const conversationId = '33333333-3333-4333-8333-333333333333'
const scope = { projectId, organizationId }
const tasks = 'platform.project-tasks__timeline'
const config = 'platform.project-configuration__configuration'
const results = 'platform.agent-results__results'
const files = 'platform.workspace-files__files'
function fixture(contentHandler) {
  const calls = []
  let available = true
  let fail = false
  const service = new DesktopService({
    fetcher: async (url, options) => {
      calls.push({ url, ...options })
      const content = contentHandler?.(new URL(url).pathname, options)
      if (content) return content
      if (url.includes('/slots/'))
        return Response.json(
          available
            ? [tasks, config, results, files].map((key) => ({
                key,
                hostType: 'project',
                slot: key === config ? 'project.configuration' : key === files ? 'project.files' : 'task.management',
                view: { type: 'remote_component', protocolVersion: 1 },
                actions: [
                  { key: 'instructions' },
                  { key: 'skill-upload', transport: 'file' },
                  { key: 'upload', transport: 'file' }
                ],
                clientCommands: [{ key: 'workbench.navigation.open' }]
              }))
            : []
        )
      if (url.includes('/remote-component/entry')) return new Response('<html>Project View</html>')
      if (url.includes('/actions/'))
        return fail
          ? new Response('{}', { status: 403, headers: { 'content-type': 'application/json' } })
          : Response.json({ success: true })
      if (url.includes('/conversations'))
        return Response.json({
          items: [{ id: conversationId, projectId, threadId: 'thread', xpertId: organizationId }],
          total: 1
        })
      return Response.json({ items: [] })
    }
  })
  service.credentials = { token: 'fixture-only', tenantId: 'tenant' }
  service.profile = { organizationId, user: { id: 'user' } }
  return {
    service,
    calls,
    revoke: () => {
      available = false
    },
    deny: () => {
      fail = true
    }
  }
}
const library = {
  hostType: 'project',
  slot: 'project.content',
  key: 'example.spaces',
  view: { type: 'remote_component', protocolVersion: 1 },
  clientCommands: ['workbench.content.resolve', 'workbench.navigation.open', 'assistant.context.set'].map((key) => ({
    key
  })),
  fileAccess: { purposes: ['download'] }
}
const editor = {
  ...library,
  key: 'example.editor',
  workbench: { openMode: 'on-demand' },
  actions: [{ key: 'document.session' }],
  clientCommands: [{ key: 'workbench.content.status', required: true }, { key: 'workbench.content.link' }]
}
test('library discovers authorized project content and uses server resolution for in-project editor navigation', async (t) => {
  let views = [
    library,
    editor,
    { ...library, key: 'hidden', visible: false },
    { ...library, key: 'private', slot: 'project.files' },
    { ...library, key: 'incompatible', clientCommands: [{ key: 'assistant.context.set', required: true }] }
  ]
  const target = { viewKey: editor.key, selectionId: organizationId, parameters: { page: 'document' } }
  const { service, calls } = fixture((path) => {
    if (path.endsWith('/slots/project.content/views')) return Response.json(views)
    if (path.endsWith('/content-files/resolve')) return Response.json(target)
  })
  await assert.rejects(service.projectContentViews({ ...scope, organizationId: projectId }), { status: 403 })
  assert.equal(calls.length, 0)
  const listed = await service.projectContentViews(scope)
  assert.deepEqual(
    listed.map((view) => view.key),
    [library.key, editor.key]
  )
  assert.equal(listed[0].clientCommands.length, 2)
  await assert.rejects(service.openProjectView({ ...scope, viewKey: library.key }), { status: 403 })
  const home = await service.openProjectView({ ...scope, content: true, viewKey: library.key })
  const doc = await service.openProjectView({ ...scope, content: true, viewKey: editor.key })
  t.after(() => {
    service.closeProjectView(home.sessionId)
    service.closeProjectView(doc.sessionId)
  })
  assert.match((await fetch(home.entryUrl)).headers.get('content-security-policy'), /connect-src 'none'/)
  const policy = (await fetch(doc.entryUrl)).headers.get('content-security-policy')
  assert.ok(
    policy.includes('connect-src ' + new URL(service.config.apiUrl).origin.replace(/^http/, 'ws') + '/socket.io/;')
  )
  const command = (commandKey, payload, sessionId = home.sessionId) =>
    service.projectContentCommand({ sessionId, commandKey, payload })
  const source = { resourceId: conversationId, providerKey: 'platform.content.catalog' }
  const { navigation } = await command('workbench.content.resolve', source)
  assert.deepEqual(navigation, { ...target, target: 'workbench.view' })
  assert.deepEqual(JSON.parse(calls.at(-1).body), source)
  assert.equal(calls.at(-1).url.endsWith('/xpert-project/' + projectId + '/content-files/resolve'), true)
  assert.deepEqual((await command('workbench.navigation.open', navigation)).location, navigation)
  await assert.rejects(command('workbench.navigation.open', { ...navigation, viewKey: files }), { status: 403 })
  await assert.rejects(command('workbench.navigation.open', { ...navigation, projectId: organizationId }), {
    status: 400
  })
  await assert.rejects(command('workbench.content.link', source), { status: 403 })
  const { url } = await command('workbench.content.link', { ...source, blockId: 'anchor' }, doc.sessionId)
  assert.equal(new URL(url).pathname, '/project/' + projectId + '/library')
  assert.equal(new URL(url).searchParams.get('viewSelection'), organizationId)
  assert.equal(new URL(url).searchParams.get('contentResource'), conversationId)
  assert.equal(JSON.parse(new URL(url).searchParams.get('viewParameters')).blockId, 'anchor')
  assert.equal(url.includes('fixture-only'), false)
  await service.projectViewRequest({ sessionId: doc.sessionId, operation: 'action', actionKey: 'document.session' })
  assert.equal(calls.at(-1).headers['x-xpert-view-project-id'], projectId)
  views = [library]
  await assert.rejects(command('workbench.navigation.open', navigation), { status: 403 })
  await assert.rejects(service.projectViewRequest({ sessionId: doc.sessionId, operation: 'data' }), { status: 403 })
})
test('library downloads use short-lived, purpose-bound grants without passing host credentials to the frame', async (t) => {
  const root = '/api/ai/workspace-files/view-sessions'
  const base = root + '/' + conversationId
  let url = '/api/workspace-files/content/' + conversationId + '/' + organizationId + '/demo.txt'
  const { service, calls } = fixture((path, options) => {
    if (path.endsWith('/slots/project.content/views')) return Response.json([library])
    if (path === root) return Response.json({ sessionId: conversationId })
    if (path === base + '/grants') return Response.json({ url, fileName: 'demo.txt', mimeType: 'text/plain', size: 3 })
    if (path === base + '/grants/' + organizationId + '/content/demo.txt') return new Response('abc')
    if (path === base && options.method === 'DELETE') return Response.json({ success: true })
  })
  const { sessionId } = await service.openProjectView({ ...scope, content: true, viewKey: library.key })
  t.after(() => service.closeProjectView(sessionId))
  const access = (purpose) =>
    service.projectViewRequest({ sessionId, operation: 'access', input: { fileKey: 'document', purpose } })
  await assert.rejects(access('preview'), { status: 403 })
  assert.equal(
    calls.some((call) => call.url.endsWith(root)),
    false
  )
  assert.deepEqual(await access('download'), {
    fileName: 'demo.txt',
    mimeType: 'text/plain',
    size: 3,
    url: 'data:text/plain;base64,YWJj'
  })
  assert.equal(JSON.parse(calls.find((call) => call.url.endsWith(root)).body).hostId, projectId)
  assert.equal(calls.at(-1).method, 'DELETE')
  url = 'https://untrusted.example/content'
  await assert.rejects(access('download'), { status: 403 })
  assert.equal(calls.at(-1).method, 'DELETE')
  assert.equal(
    calls.some((call) => call.url.includes('untrusted.example')),
    false
  )
})
test('project Views use server-owned project slots and opaque entries without an Assistant session', async (t) => {
  const { service, calls } = fixture()
  const session = await service.openProjectView({ ...scope, viewKey: tasks })
  t.after(() => service.closeProjectView(session.sessionId))
  assert.equal(session.manifest.key, tasks)
  assert.equal((await fetch(session.entryUrl)).status, 200)
  assert.equal(JSON.stringify(session).includes('fixture-only'), false)
  assert.ok(calls.every((call) => call.url.includes(`/view-hosts/project/${projectId}/`)))
  assert.ok(calls.every((call) => call.headers['organization-id'] === organizationId))
  assert.ok(calls.every((call) => call.headers['x-scope-level'] === 'organization'))
  await service.projectViewRequest({
    sessionId: session.sessionId,
    operation: 'data',
    query: { parameters: { initialTab: 'pipeline' }, filters: [] }
  })
  assert.equal(new URL(calls.at(-1).url).searchParams.get('parameters'), '{"initialTab":"pipeline"}')
  await service.closeProjectView(session.sessionId)
  assert.equal((await fetch(session.entryUrl)).status, 404)
  await assert.rejects(service.projectViewRequest({ sessionId: session.sessionId, operation: 'data' }), { status: 403 })
})
test('project Views reject unregistered destinations, stale organizations, revoked manifests and late entry responses', async () => {
  const { service, calls, revoke } = fixture()
  await assert.rejects(service.openProjectView({ ...scope, organizationId: projectId, viewKey: tasks }), {
    status: 403
  })
  await assert.rejects(service.openProjectView({ ...scope, viewKey: '../other' }), { status: 403 })
  assert.equal(calls.length, 0)
  const opened = await service.openProjectView({ ...scope, viewKey: config })
  revoke()
  await assert.rejects(service.projectViewRequest({ sessionId: opened.sessionId, operation: 'data' }), { status: 403 })
  service.generation++
  assert.equal((await fetch(opened.entryUrl)).status, 404)
  await service.closeProjectView(opened.sessionId)
  const other = fixture().service
  const request = other.request.bind(other)
  other.request = async (...args) => {
    const response = await request(...args)
    if (args[0].endsWith('/entry')) other.generation++
    return response
  }
  await assert.rejects(other.openProjectView({ ...scope, viewKey: tasks }), { status: 403 })
})
test('project View actions honor declared transport, upload bytes and do not replay rejected writes', async (t) => {
  const { service, calls, deny } = fixture()
  const { sessionId } = await service.openProjectView({ ...scope, viewKey: config })
  t.after(() => service.closeProjectView(sessionId))
  await assert.rejects(service.projectViewRequest({ sessionId, operation: 'action', actionKey: 'skill-upload' }), {
    status: 403
  })
  await service.projectViewRequest({
    sessionId,
    operation: 'file',
    actionKey: 'skill-upload',
    file: { name: 'skill.zip', type: 'application/zip', data: Buffer.from('zip fixture').toString('base64') }
  })
  const upload = calls.find((call) => call.url.endsWith('/skill-upload/file'))
  assert.ok(upload.body instanceof FormData)
  assert.equal(await upload.body.get('file').text(), 'zip fixture')
  assert.equal(upload.headers['Content-Type'], undefined)
  deny()
  await assert.rejects(
    service.projectViewRequest({
      sessionId,
      operation: 'action',
      actionKey: 'instructions',
      input: { content: 'draft' }
    }),
    { status: 403 }
  )
  assert.equal(calls.filter((call) => call.url.endsWith('/instructions')).length, 1)
})
test('task View navigation stays within its project, resolves conversations and preserves selection', async (t) => {
  const { service } = fixture()
  const { sessionId } = await service.openProjectView({ ...scope, viewKey: tasks })
  t.after(() => service.closeProjectView(sessionId))
  const navigate = (payload) =>
    service.projectViewCommand({ sessionId, commandKey: 'workbench.navigation.open', payload })
  assert.deepEqual(
    await navigate({ target: 'assistant.project', projectId, viewKey: results, selectionId: conversationId }),
    { target: 'view', viewKey: results, selectionId: conversationId, parameters: undefined }
  )
  assert.deepEqual(
    await navigate({ target: 'assistant.conversation', conversationId, threadId: 'thread', xpertId: organizationId }),
    {
      target: 'conversation',
      conversationId
    }
  )
  assert.deepEqual(
    await navigate({
      target: 'assistant.execution',
      projectId,
      conversationId,
      threadId: 'thread',
      xpertId: organizationId,
      executionId: conversationId,
      parameters: { initialTab: 'pipeline' }
    }),
    { target: 'conversation', conversationId, executionId: conversationId }
  )
  await assert.rejects(navigate({ target: 'assistant.project', projectId: organizationId, viewKey: results }), {
    status: 403
  })
  await assert.rejects(navigate({ target: 'assistant.conversation', conversationId, threadId: 'foreign' }), {
    status: 403
  })
  await assert.rejects(navigate({ target: 'assistant.project', projectId, viewKey: 'unregistered' }), { status: 403 })
  const application = await navigate({ target: 'project.application', projectId })
  assert.equal(application.target, 'external')
  assert.equal(new URL(application.url).pathname, `/project/${projectId}/application`)
  assert.equal(new URL(application.url).searchParams.get('organizationId'), organizationId)
  await assert.rejects(navigate({ target: 'project.application', projectId, pipelineInstanceId: conversationId }), {
    status: 400
  })
  await assert.rejects(navigate({ target: 'url', url: 'https://untrusted.example' }), { status: 400 })
})

test('project task navigation hands an Assistant View to the top-level Workbench', async (t) => {
  const { service } = fixture()
  const { sessionId } = await service.openProjectView({ ...scope, viewKey: tasks })
  t.after(() => service.closeProjectView(sessionId))
  service.resolveWorkbenchEntry = async (target) => ({
    ...target,
    source: target,
    bot: { id: target.assistantId, assistantId: target.assistantId, name: 'Finance', description: '' }
  })
  const viewKey = 'finance__finance-workbench'
  const selectionId = conversationId
  const result = await service.projectViewCommand({
    sessionId,
    commandKey: 'workbench.navigation.open',
    payload: {
      target: 'assistant.project',
      projectId,
      xpertId: organizationId,
      viewKey,
      selectionId,
      parameters: { month: '2026-01' }
    }
  })
  assert.deepEqual(result, {
    target: 'workbench',
    navigation: {
      target: 'workbench.view',
      assistantId: organizationId,
      organizationId,
      projectId,
      viewKey,
      selectionId,
      parameters: { month: '2026-01' }
    }
  })
})

test('shared Files entry permits only local previews and accepts empty file uploads', async (t) => {
  const { service, calls } = fixture()
  const fileView = await service.openProjectView({ ...scope, viewKey: files })
  const taskView = await service.openProjectView({ ...scope, viewKey: tasks })
  t.after(async () => {
    await service.closeProjectView(fileView.sessionId)
    await service.closeProjectView(taskView.sessionId)
  })
  const filePolicy = (await fetch(fileView.entryUrl)).headers.get('content-security-policy')
  const taskPolicy = (await fetch(taskView.entryUrl)).headers.get('content-security-policy')
  assert.ok(filePolicy.includes('frame-src blob: about:'))
  assert.ok(filePolicy.includes("connect-src 'none'"))
  assert.ok(!filePolicy.includes('allow-same-origin'))
  assert.ok(taskPolicy.includes("frame-src 'none'"))
  await service.projectViewRequest({
    sessionId: fileView.sessionId,
    operation: 'file',
    actionKey: 'upload',
    input: { path: 'notes' },
    file: { name: 'empty.md', type: 'text/plain', data: '' }
  })
  const upload = calls.find((call) => call.url.endsWith('/upload/file'))
  assert.equal(upload.body.get('file').size, 0)
  assert.deepEqual(JSON.parse(upload.body.get('input')), { path: 'notes' })
})
