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

test('project creation discovers only available human project types and keeps organization scope', async () => {
  const type = { applicationKey: 'studio:app', projectTypeKey: 'coding' }
  const { service, calls } = fixture((url) =>
    url.endsWith('/types')
      ? {
          items: [
            { ...type, title: 'Coding', applicationTitle: 'Studio', available: true, binding: { kind: 'project' } },
            { ...type, available: true, binding: { kind: 'entity' } },
            { ...type, available: false, binding: { kind: 'project' } }
          ]
        }
      : url.endsWith('/options')
        ? { declared: false, installations: [] }
        : { id: projectId, name: 'Plain' }
  )
  assert.equal((await service.projectCreationTypes({ organizationId })).length, 1)
  await service.projectSetupOptions({ organizationId, projectType: type })
  assert.deepEqual(calls[1].body, { projectType: type })
  await service.createProject({
    organizationId,
    name: 'Plain',
    description: 'Goal',
    managementMode: 'advanced',
    projectType: type
  })
  assert.deepEqual(calls[2].body.projectType, type)
  for (const call of calls) assert.equal(call.headers['organization-id'], organizationId)
  await assert.rejects(service.projectSetupOptions({ organizationId: assistantId, projectType: type }), { status: 409 })
  await assert.rejects(service.projectSetupOptions({ organizationId, projectType: type, ownerUserId: assistantId }), {
    status: 400
  })
  assert.equal(calls.length, 3)
})

test('setup sends the effective settings and details once, rejects injected authority and stale responses', async () => {
  const { randomUUID } = require('node:crypto')
  const details = {
    organizationId,
    name: 'Demo',
    description: 'Goal',
    managementMode: 'advanced',
    requestId: randomUUID(),
    projectType: { applicationKey: 'sample:app', projectTypeKey: 'coding' },
    entryXpertId: assistantId,
    choice: { sopKey: 'sample@1', contributionKey: 'sample', templateRef: 'sample@1.0.0' }
  }
  const configuration = {
    ...details,
    appointmentIds: { developer: randomUUID() },
    initialSettings: { parameters: {} },
    previewDigest: 'e'.repeat(64)
  }
  let finish
  const { service, calls } = fixture((url) =>
    url.endsWith('/preview')
      ? {
          projectId,
          entries: [],
          requiresInstallationLink: false,
          scenarios: [],
          slots: [],
          appointmentIds: {},
          existing: [],
          additions: [],
          issues: []
        }
      : new Promise((resolve) => {
          finish = resolve
        })
  )
  await service.previewProjectSetup(details)
  assert.equal(calls[0].body.description, 'Goal')
  assert.equal(calls[0].body.managementMode, 'advanced')
  await assert.rejects(service.createProjectWithSetup({ ...configuration, installationId: randomUUID() }), {
    status: 400
  })
  const first = service.createProjectWithSetup(configuration)
  await assert.rejects(service.createProjectWithSetup(configuration), { status: 409 })
  assert.equal(calls.length, 2)
  assert.ok(calls[1].url.endsWith('/pipeline-setup/create'))
  assert.equal(calls[1].body.organizationId, undefined)
  assert.deepEqual(calls[1].body.initialSettings, configuration.initialSettings)
  service.generation++
  finish({ projectId })
  await assert.rejects(first, { status: 409 })
})

test('application project preview and creation verify the declaring view manifest and preserve project isolation', async () => {
  const { WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND } = require('@xpert-ai/contracts')
  const viewKey = 'sample.app__board'
  let declared = false
  let assistantsStatus = 200
  const projectType = { applicationKey: 'example:app', projectTypeKey: 'case' }
  let assistants = [{ id: assistantId, name: 'Entry Expert' }]
  let finishCreate
  let notifyCreateStarted
  const createStarted = new Promise((resolve) => {
    notifyCreateStarted = resolve
  })
  const calls = []
  const service = new DesktopService({
    fetcher: async (url, options) => {
      calls.push({
        url,
        method: options.method || 'GET',
        body: options.body && JSON.parse(options.body),
        headers: options.headers
      })
      if (url.includes('/experts/')) return Response.json({ id: assistantId, assistantId, name: 'Entry Expert' })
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
      if (url.includes('/api/xpert-project/application-assistants'))
        return Response.json(
          assistantsStatus === 200 ? { assistants, projectType } : { message: 'Project permission is required' },
          { status: assistantsStatus }
        )
      if (url.endsWith('/api/xpert-project/from-application')) {
        notifyCreateStarted()
        const payload = await new Promise((resolve) => {
          finishCreate = resolve
        })
        return Response.json(payload.body, { status: payload.status })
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
  service.bots = []

  const previewInput = { botId: 'project-only', assistantId, projectId, viewKey }
  assert.deepEqual(await service.previewApplicationProject(previewInput), {
    ok: false,
    result: { success: false, code: 'forbidden' }
  })
  assert.equal(
    calls.some((call) => call.url.includes('/application-assistants')),
    false
  )

  declared = true
  assert.deepEqual(await service.previewApplicationProject(previewInput), {
    ok: true,
    team: { assistants, projectType },
    organizationId
  })
  const viewCall = calls.find((call) => call.url.includes('/slots/agent.workbench/views'))
  assert.equal(viewCall.headers['x-xpert-view-project-id'], projectId)

  assistantsStatus = 403
  assert.deepEqual(await service.previewApplicationProject(previewInput), {
    ok: false,
    result: { success: false, code: 'forbidden' }
  })

  assistantsStatus = 200
  assistants = []
  assert.deepEqual(await service.previewApplicationProject(previewInput), {
    ok: false,
    result: { success: false, code: 'unavailable' }
  })
  assistants = [{ id: assistantId, name: 'Entry Expert' }]

  const createInput = {
    ...previewInput,
    organizationId,
    projectType,
    xpertIds: [assistantId],
    name: '  App Suite Project  '
  }
  await assert.rejects(service.createApplicationProject({ ...createInput, name: '   ' }), { status: 400 })
  await assert.rejects(service.createApplicationProject({ ...createInput, xpertIds: [] }), { status: 400 })

  const pending = service.createApplicationProject(createInput)
  assert.deepEqual(await service.previewApplicationProject(previewInput), {
    ok: false,
    result: { success: false, code: 'busy' }
  })
  await assert.rejects(service.createApplicationProject(createInput), { status: 409 })
  await createStarted
  const postCall = calls.find((call) => call.url.endsWith('/api/xpert-project/from-application'))
  assert.equal(postCall.method, 'POST')
  assert.deepEqual(postCall.body, {
    xpertId: assistantId,
    projectType,
    xpertIds: [assistantId],
    name: 'App Suite Project'
  })
  assert.equal(postCall.headers['organization-id'], organizationId)
  assert.equal(postCall.headers['x-scope-level'], 'organization')
  finishCreate({ status: 201, body: { id: projectId, name: 'App Suite Project' } })
  const created = await pending
  assert.equal(created.id, projectId)
  assert.equal(created.name, 'App Suite Project')
})

test('composer creates a sibling with the signed-in bot and selected App or ordinary type', async () => {
  const projectType = { applicationKey: 'example:app', projectTypeKey: 'hiring' }
  const general = { applicationKey: 'platform', projectTypeKey: 'general' }
  const { service, calls } = fixture((url) =>
    url.includes('/types?')
      ? { items: [{ ...projectType, creation: 'application' }] }
      : url.includes('/application-assistants?')
        ? { projectType, assistants: [{ id: assistantId, name: 'Entry' }] }
        : { id: projectId }
  )
  const scope = { botId: 'bot', assistantId, organizationId }
  const input = { ...scope, projectType, kind: 'application', name: '  B  ' }
  service.bots = [{ id: 'bot', assistantId }]
  await assert.rejects(service.chatProjectTypes({ ...scope, assistantId: projectId }), { status: 403 })
  await assert.rejects(service.createChatProject({ ...input, organizationId: projectId }), { status: 409 })
  await assert.rejects(service.createChatProject({ ...input, xpertIds: [projectId] }), { status: 400 })
  await assert.rejects(service.createChatProject({ ...input, kind: 'general' }), { status: 400 })
  assert.equal(calls.length, 0)
  assert.equal((await service.chatProjectTypes(scope)).items[0].creation, 'application')
  assert.ok(calls[0].url.endsWith('/api/xpert-project/types?xpertId=' + assistantId))
  assert.deepEqual(await service.createChatProject(input), { id: projectId })
  assert.ok(calls[1].url.endsWith('/api/xpert-project/from-application'))
  assert.deepEqual(calls[1].body, { xpertId: assistantId, name: 'B', projectType })
  await service.createChatProject({ ...input, kind: 'general', projectType: general })
  assert.ok(calls[2].url.endsWith('/api/xpert-project'))
  assert.deepEqual(calls[2].body, { xpertIds: [assistantId], name: 'B', projectType: general })
  assert.deepEqual((await service.chatProjectTeam(scope)).assistants, [{ id: assistantId, name: 'Entry' }])
  await service.createChatProject({ ...input, xpertIds: [assistantId] })
  assert.deepEqual(calls[4].body, { xpertId: assistantId, projectType, name: 'B', xpertIds: [assistantId] })
  await assert.rejects(service.createChatProject({ ...input, xpertIds: [projectId] }), { status: 400 })
})
