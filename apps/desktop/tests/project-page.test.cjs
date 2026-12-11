const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DesktopService } = require('../electron/service.cjs')
const { inlineAvatar } = require('./fixtures/avatar.cjs')
const projectId = '11111111-1111-4111-8111-111111111111'
const organizationId = '22222222-2222-4222-8222-222222222222'
const conversationId = '33333333-3333-4333-8333-333333333333'
const scope = { projectId, organizationId }
function fixture(respond) {
  const calls = []
  const service = new DesktopService({
    fetcher: async (url, options) => {
      calls.push({ url, body: options.body && JSON.parse(options.body), headers: options.headers })
      const result = await respond(url, options)
      return result instanceof Response ? result : Response.json(result)
    }
  })
  service.credentials = { token: 'fixture-only', tenantId: 'tenant' }
  service.profile = {
    organizationId,
    user: { id: 'user', tenantId: 'tenant' },
    organizations: [{ id: organizationId }]
  }
  return { service, calls }
}
test('native overview normalizes actual paginated API collections and omits credentials and authoring internals', async () => {
  const { service, calls } = fixture((url) =>
    url.includes('/conversations')
      ? { items: [], total: 120 }
      : url.includes('/default-assistant')
        ? { assistantId: conversationId }
        : url.includes('/access')
          ? { role: 'member', capabilities: { canRead: true, canEdit: false, canManage: false, canUse: true } }
          : url.includes('/xperts')
            ? {
                items: [
                  { id: conversationId, name: 'Expert', description: { en: 'Help' }, agentConfig: { private: true } }
                ],
                total: 1
              }
            : {
                project: { id: projectId, name: 'Project', workspace: { private: true } },
                tasks: { items: [], total: 105 },
                assetTotal: 18,
                automations: { items: [], total: 3 },
                activities: { items: [{ id: 'activity', summary: 'Updated' }], total: 22 },
                token: 'must-not-cross'
              }
  )
  const data = await service.projectPage(scope)
  assert.equal(data.defaultAssistantId, conversationId)
  assert.equal(data.taskTotal, 105)
  assert.equal(data.conversationTotal, 120)
  assert.equal(data.assetTotal, undefined)
  assert.equal(data.automationTotal, 3)
  assert.equal(data.activities[0].summary, 'Updated')
  assert.equal(data.experts[0].name, 'Expert')
  assert.equal(data.token, undefined)
  assert.equal(data.project.workspace, undefined)
  assert.equal(data.experts[0].agentConfig, undefined)
  assert.ok(calls.every(({ headers }) => headers['organization-id'] === organizationId))
})
test('native project commands reject stale organizations, invalid identifiers and scope overrides', async () => {
  const { service, calls } = fixture(() => ({}))
  await assert.rejects(service.projectPage({ ...scope, organizationId: projectId }), { status: 409 })
  await assert.rejects(service.projectPage({ ...scope, projectId: 'invalid' }), { status: 400 })
  await assert.rejects(service.projectPage({ ...scope, ownerId: 'override' }), { status: 400 })
  assert.equal(calls.length, 0)
})
test('project experts preserve configured avatars through the same parser as the assistant directory', async () => {
  let avatar
  const { service } = fixture((url) =>
    url.includes('/conversations')
      ? { items: [], total: 0 }
      : url.includes('/default-assistant')
        ? { assistantId: conversationId }
        : url.includes('/access')
          ? { role: 'member', capabilities: { canRead: true, canEdit: false, canManage: false, canUse: true } }
          : url.includes('/xperts')
            ? { items: [{ id: conversationId, name: 'Expert', avatar }], total: 1 }
            : {
                project: { id: projectId, name: 'Project' },
                tasks: { items: [], total: 0 },
                assetTotal: 0,
                automations: { total: 0 },
                activities: { items: [] }
              }
  )
  for (const configured of [
    { emoji: { id: 'gear', unified: '2699-fe0f' }, background: '#e0f2fe' },
    { url: inlineAvatar, appearance: { version: 1, kind: 'image' } },
    { url: 'https://example.test/expert.webp' },
    { appearance: { version: 1, kind: 'character', id: 'bosi', color: '#0f766e' } },
    { url: 'file:///private/invalid.png' },
    undefined
  ]) {
    avatar = configured
    const expert = (await service.projectPage(scope)).experts[0]
    assert.equal(expert.assistantId, conversationId)
    assert.deepEqual(expert.avatar, configured ?? null)
    assert.deepEqual(expert.avatarEmoji, configured?.emoji ?? null)
    assert.equal(expert.avatarUrl, configured?.url?.startsWith('file:') ? null : (configured?.url ?? null))
  }
})
test('conversation entry resolves its assistant and thread from the project, rejecting cross-project records', async () => {
  let returnedProject = projectId
  const { service } = fixture(() => ({
    items: [{ id: conversationId, projectId: returnedProject, threadId: 'thread', xpertId: organizationId }],
    total: 1
  }))
  const item = await service.projectConversation({ ...scope, conversationId })
  assert.equal(item.threadId, 'thread')
  assert.equal(item.xpertId, organizationId)
  returnedProject = organizationId
  await assert.rejects(service.projectConversation({ ...scope, conversationId }), { status: 502 })
})
test('late responses from a prior account are discarded', async () => {
  const { service } = fixture(() => {
    service.generation++
    return []
  })
  await assert.rejects(service.projectConversations(scope), { status: 409 })
})
test('shared default selection uses the authorized project route and preserves server denials', async () => {
  const { service, calls } = fixture((url, options) => {
    assert.ok(url.endsWith(`/xpert-project/${projectId}/default-assistant`))
    assert.equal(options.method, 'PUT')
    return { assistantId: conversationId }
  })
  assert.deepEqual(await service.setProjectDefaultAssistant({ ...scope, assistantId: conversationId }), {
    assistantId: conversationId
  })
  assert.deepEqual(calls[0].body, { assistantId: conversationId })
  assert.equal(calls[0].headers['organization-id'], organizationId)
  await assert.rejects(service.setProjectDefaultAssistant({ ...scope, assistantId: 'invalid' }), { status: 400 })
  await assert.rejects(
    service.setProjectDefaultAssistant({ ...scope, assistantId: conversationId, ownerId: 'injected' }),
    { status: 400 }
  )
  await assert.rejects(
    service.setProjectDefaultAssistant({ ...scope, organizationId: conversationId, assistantId: conversationId }),
    { status: 409 }
  )
  assert.equal(calls.length, 1)
  const denied = fixture(() => new Response(JSON.stringify({ message: 'Manager access required' }), { status: 403 }))
  await assert.rejects(denied.service.setProjectDefaultAssistant({ ...scope, assistantId: conversationId }), {
    status: 403
  })
})
