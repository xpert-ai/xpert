const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DesktopService } = require('../electron/service.cjs')
const projectId = '11111111-1111-4111-8111-111111111111'
const assistantId = '22222222-2222-4222-8222-222222222222'
const organizationId = '33333333-3333-4333-8333-333333333333'
function fixture(respond) {
  const calls = []
  const service = new DesktopService({
    fetcher: async (url, options) => {
      calls.push({ url, body: options.body && JSON.parse(options.body), headers: options.headers })
      return Response.json(await respond(url, options))
    }
  })
  service.credentials = { token: 'test-token', tenantId: 'tenant' }
  service.profile = {
    user: { id: 'human', tenantId: 'tenant' },
    organizationId,
    organizations: [{ id: organizationId }]
  }
  return { service, calls }
}
test('directory follows every authorized page, deduplicates and retains distinct machine type keys', async () => {
  const { service, calls } = fixture((url) => ({
    total: 2,
    items: [
      {
        id: url.includes('skip=0') ? projectId : assistantId,
        name: 'Same name',
        applicationKey: url.includes('skip=0') ? 'a' : 'b',
        projectTypeKey: 'type',
        projectTypeSnapshot: { title: { en: 'Project type' }, applicationTitle: { en: 'Application' } }
      }
    ]
  }))
  const items = await service.projectDirectory({ organizationId })
  assert.equal(items.length, 2)
  assert.equal(items[0].projectTypeSnapshot.title, 'Project type')
  assert.equal(calls.length, 2)
  assert.ok(calls.every((call) => call.headers['organization-id'] === organizationId))
})
test('rejects an old organization and discards results after account generation changes', async () => {
  const { service, calls } = fixture(() => {
    service.generation++
    return { items: [], total: 0 }
  })
  await assert.rejects(service.projectDirectory({ organizationId: 'other' }), { status: 409 })
  assert.equal(calls.length, 0)
  await assert.rejects(service.projectDirectory({ organizationId }), { status: 409 })
})
test('selecting a project expert does not start a chat or a task; renewing a chat reauthorizes the binding', async () => {
  const { service, calls } = fixture((url) =>
    url.includes('/experts/')
      ? { id: assistantId, assistantId, name: 'Project expert' }
      : { client_secret: 'short-secret' }
  )
  const input = { organizationId, projectId, assistantId }
  await service.projectExpert(input)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].body, undefined)
  await service.projectChatSession(input)
  await service.projectChatSession(input)
  assert.equal(calls.filter((call) => call.url.includes('/experts/')).length, 3)
  assert.deepEqual(calls.at(-1).body, { assistant: { id: assistantId }, project: { id: projectId } })
})
test('type grouping uses both stable keys, and search never groups by title or status', () => {
  const { projectGroups } = require('../src/projects/project-groups.ts')
  const projects = [
    {
      id: projectId,
      name: 'Alpha',
      status: 'active',
      applicationKey: 'app-a',
      projectTypeKey: 'same',
      projectTypeSnapshot: { title: 'Same title' }
    },
    {
      id: assistantId,
      name: 'Beta',
      status: 'active',
      applicationKey: 'app-b',
      projectTypeKey: 'same',
      projectTypeSnapshot: { title: 'Same title' }
    },
    { id: organizationId, name: 'Historical' }
  ]
  const groups = projectGroups(projects, '')
  assert.equal(groups.length, 3)
  assert.equal(groups.filter((group) => group.title === 'Same title').length, 2)
  assert.equal(projectGroups(projects, 'alpha')[0].items[0].id, projectId)
  assert.equal(projectGroups(projects, 'missing').length, 0)
})
test('project-origin workbench navigation works without catalog membership and cannot silently change Project', async () => {
  const { service, calls } = fixture((url) =>
    url.includes('/experts/') ? { id: assistantId, assistantId, name: 'Expert' } : { client_secret: 'short-secret' }
  )
  service.bots = []
  const projectEntry = { organizationId, projectId, assistantId }
  const session = await service.workbenchSession({
    botId: assistantId,
    target: 'assistant.project',
    projectEntry,
    projectId
  })
  assert.equal(session.projectId, projectId)
  await assert.rejects(
    service.workbenchSession({
      botId: assistantId,
      target: 'assistant.project',
      projectEntry,
      projectId: organizationId
    }),
    { status: 403 }
  )
  assert.equal(calls.filter((call) => call.body).length, 1)
})

test('directory preferences survive restart, preserve expert settings and isolate account, organization and server', () => {
  let saved
  const storage = {
    read: () => saved,
    write: (value) => {
      saved = structuredClone(value)
    }
  }
  const { service } = fixture(() => ({}))
  service.storage = storage
  service.updateSidebar({ action: 'layout', width: 400, collapsed: false })
  const preferences = {
    display: 'merged',
    sort: 'manual',
    order: [assistantId, projectId, assistantId],
    pinned: [projectId, projectId]
  }
  service.saveProjectDirectoryPreferences({ organizationId, preferences })
  const expected = { ...preferences, order: [assistantId, projectId], pinned: [projectId] }
  const resumed = new DesktopService({ storage })
  resumed.profile = structuredClone(service.profile)
  resumed.credentials = service.credentials
  assert.deepEqual(resumed.projectDirectoryPreferences({ organizationId }), expected)
  assert.equal(resumed.sidebarState().width, 400)
  resumed.updateSidebar({ action: 'layout', width: 300, collapsed: false })
  assert.deepEqual(resumed.projectDirectoryPreferences({ organizationId }), expected)
  const defaults = { display: 'grouped', sort: 'updated', order: [], pinned: [] }
  resumed.profile.organizationId = assistantId
  assert.deepEqual(resumed.projectDirectoryPreferences({ organizationId: assistantId }), defaults)
  assert.throws(() => resumed.saveProjectDirectoryPreferences({ organizationId, preferences }), { status: 409 })
  resumed.profile = structuredClone(service.profile)
  resumed.profile.user.id = 'other-user'
  assert.deepEqual(resumed.projectDirectoryPreferences({ organizationId }), defaults)
  resumed.profile = structuredClone(service.profile)
  resumed.config.apiUrl = 'http://localhost:9999'
  assert.deepEqual(resumed.projectDirectoryPreferences({ organizationId }), defaults)
  for (const bad of [
    { ...preferences, sort: 'name' },
    { ...preferences, order: ['not-a-project'] },
    { ...preferences, pinned: ['invalid'] }
  ])
    assert.throws(() => service.saveProjectDirectoryPreferences({ organizationId, preferences: bad }), { status: 400 })
})

test('existing project preferences gain empty pins without losing grouping or manual order', () => {
  const { service } = fixture(() => ({}))
  const legacy = { display: 'merged', sort: 'manual', order: [projectId, assistantId] }
  const key = JSON.stringify([
    service.config.apiUrl,
    service.profile.user.tenantId,
    service.profile.user.id,
    organizationId
  ])
  service.sidebars[key] = { projects: legacy }
  assert.deepEqual(service.projectDirectoryPreferences({ organizationId }), { ...legacy, pinned: [] })
})

test('updated and manual orders remain stable across grouping, filtering, unseen projects and moves', () => {
  const { sortDirectoryProjects, moveDirectoryProject } = require('../src/projects/project-directory-model.ts')
  const { projectGroups } = require('../src/projects/project-groups.ts')
  const items = [
    { id: 'a', name: 'Alpha', updatedAt: '2026-12-01T00:00:00Z' },
    { id: 'b', name: 'Beta', updatedAt: '2026-12-08T00:00:00Z' },
    { id: 'c', name: 'Charlie', updatedAt: null }
  ]
  const updated = sortDirectoryProjects(items, { sort: 'updated', order: ['a', 'c', 'b'] })
  assert.deepEqual(
    updated.map((x) => x.id),
    ['b', 'a', 'c']
  )
  assert.deepEqual(
    projectGroups(updated, '')[0].items.map((x) => x.id),
    ['b', 'a', 'c']
  )
  const order = moveDirectoryProject(['b', 'a', 'c'], 'c', 'b')
  assert.deepEqual(order, ['c', 'b', 'a'])
  assert.deepEqual(moveDirectoryProject(order, 'c', 'b', true), ['b', 'c', 'a'])
  assert.deepEqual(moveDirectoryProject(order, 'missing', 'b'), order)
  const manual = sortDirectoryProjects([...items, { id: 'd', name: 'New', updatedAt: '2026-12-09T00:00:00Z' }], {
    sort: 'manual',
    order
  })
  assert.deepEqual(
    manual.map((x) => x.id),
    ['c', 'b', 'a', 'd']
  )
  assert.equal(projectGroups(manual, 'Beta')[0].items[0].id, 'b')
  assert.deepEqual(
    items.map((x) => x.id),
    ['a', 'b', 'c']
  )
})

test('creation trims names, sends only ordinary project inputs and prevents concurrent duplicate writes', async () => {
  let release
  const wait = new Promise((resolve) => {
    release = resolve
  })
  const { service, calls } = fixture(async () => {
    await wait
    return { id: projectId, name: 'New', updatedAt: '2026-12-09T00:00:00Z' }
  })
  const input = { organizationId, name: ' New ', description: ' Goal ', managementMode: 'simple' }
  for (const invalid of [
    { ...input, name: '  ' },
    { ...input, ownerId: assistantId },
    { ...input, managementMode: 'other' }
  ])
    await assert.rejects(service.createProject(invalid), { status: 400 })
  assert.equal(calls.length, 0)
  const pending = service.createProject(input)
  await assert.rejects(service.createProject(input), { status: 409 })
  assert.equal(calls.length, 1)
  release()
  const result = await pending
  assert.equal(result.id, projectId)
  assert.deepEqual(calls[0].body, {
    name: 'New',
    description: 'Goal',
    status: 'active',
    settings: { managementMode: 'simple' }
  })
  assert.equal(calls[0].headers['organization-id'], organizationId)
  assert.equal(calls[0].headers['x-scope-level'], 'organization')
})

test('creation preserves permission denials and never replays an uncertain POST', async () => {
  const { service } = fixture(() => ({}))
  let count = 0
  service.fetcher = async () => {
    count++
    return Response.json({ message: 'Project permission is required' }, { status: 403 })
  }
  const input = { organizationId, name: 'New', description: '', managementMode: 'simple' }
  await assert.rejects(service.createProject(input), { status: 403, message: 'Project permission is required' })
  assert.equal(count, 1)
  service.fetcher = async () => {
    count++
    throw Error('connection lost')
  }
  await assert.rejects(service.createProject(input), { status: 503 })
  assert.equal(count, 2)
  service.fetcher = async () => {
    count++
    service.generation++
    return Response.json({ id: projectId, name: 'Created' })
  }
  await assert.rejects(service.createProject(input), { status: 409 })
  assert.equal(count, 3)
})
