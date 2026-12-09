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
function fixture() {
  const calls = []
  let available = true
  let fail = false
  const service = new DesktopService({
    fetcher: async (url, options) => {
      calls.push({ url, ...options })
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
  await assert.rejects(navigate({ target: 'url', url: 'https://untrusted.example' }), { status: 400 })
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
