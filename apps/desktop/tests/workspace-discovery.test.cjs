const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { DesktopService } = require('../electron/service.cjs')

function fixture() {
  const service = new DesktopService()
  const user = { id: randomUUID(), name: 'Ada' }
  const organizationId = randomUUID()
  service.profile = { organizationId, user }
  const items = []
  const requests = []
  const statuses = { personal: [], organization: [] }
  function add(name, scope, properties = {}) {
    const item = {
      id: randomUUID(),
      name,
      organizationId,
      createdById: user.id,
      createdAt: '2026-12-01T01:02:03Z',
      capabilities: { canRead: true, canWrite: true },
      ...properties
    }
    if (scope) {
      const installationId = randomUUID()
      item.settings = {
        access: { visibility: 'private' },
        system: { kind: 'plugin-app', applicationInstallationId: installationId }
      }
      statuses[scope].push({ installationId, workspaceId: item.id, installationScope: scope })
    }
    items.push(item)
    return item
  }
  service.request = async (path, options) => {
    assert.equal(options.scope, 'organization')
    requests.push(path)
    if (path === '/api/xpert-workspace/my?purpose=runtime') return { items }
    if (path.startsWith('/api/plugin-applications/status?installationScope=')) return statuses[path.split('=')[1]]
    throw new Error('Unavailable')
  }
  return { add, service, requests, statuses }
}

test('same-name app workspaces use installation identity, not authoring visibility or order', async () => {
  const { service, add, requests } = fixture()
  const personal = add('Factory', 'personal')
  const shared = add('Factory', 'organization', { capabilities: { canRun: true } })
  add('Factory', 'organization', { organizationId: randomUUID() })
  add('Factory', 'personal', { capabilities: { canRead: false, canRun: false } })
  assert.deepEqual(await service.discoveryWorkspaces(), [
    { id: personal.id, name: 'Factory', scope: 'personal', canWrite: true, canManage: false },
    { id: shared.id, name: 'Factory', scope: 'organization', canWrite: false, canManage: false }
  ])
  assert.equal(requests.length, 3)
})

test('only duplicates in the same scope receive creation details with no extra identity fields', async () => {
  const { service, add, requests } = fixture()
  const createdById = randomUUID()
  add('Factory', 'personal')
  add('Factory', 'organization')
  add('Factory', 'organization', { createdById })
  add('Factory', 'organization', { createdById, createdAt: 'invalid' })
  const request = service.request
  service.request = async (path, options) => {
    if (!path.startsWith('/api/user/')) return request(path, options)
    requests.push(path)
    assert.equal(options.scope, 'organization')
    return { id: createdById, fullName: 'Lin', email: 'private@example.invalid' }
  }
  const options = await service.discoveryWorkspaces()
  assert.deepEqual(
    options.map((row) => row.disambiguation),
    [
      undefined,
      { creator: 'Ada', createdAt: '2026-12-01T01:02:03.000Z' },
      { creator: 'Lin', createdAt: '2026-12-01T01:02:03.000Z' },
      { creator: 'Lin', createdAt: null }
    ]
  )
  assert.equal(requests.filter((path) => path.startsWith('/api/user/')).length, 1)
})

test('default and shared workspaces use explicit scope, private membership alone is inconclusive', async () => {
  const { service, add, requests } = fixture()
  for (const kind of ['org-default', 'user-default', 'tenant-default'])
    add('Default', null, { settings: { system: { kind } } })
  for (const visibility of ['organization-shared', 'tenant-shared', 'private'])
    add('Team', null, { settings: { access: { visibility } } })
  assert.deepEqual(
    (await service.discoveryWorkspaces()).map((row) => row.scope),
    ['organization', 'personal', 'tenant', 'organization', 'tenant', null]
  )
  assert.equal(requests.length, 1)
})

test('failed or stale scope and creator lookups keep the choices without mislabeling them', async () => {
  const { service, add, statuses } = fixture()
  add('Factory', 'personal', { createdById: randomUUID() })
  add('Factory', 'organization', { createdById: null })
  statuses.organization[0].installationId = randomUUID()
  const request = service.request
  service.request = async (path, options) => {
    if (path.endsWith('=personal')) throw new Error('Access denied')
    return request(path, options)
  }
  const options = await service.discoveryWorkspaces()
  assert.equal(options.length, 2)
  for (const row of options) {
    assert.equal(row.scope, null)
    assert.equal(row.disambiguation.creator, null)
  }
})

test('switching organizations while reading installation metadata discards stale results', async () => {
  const { service, add } = fixture()
  add('Factory', 'personal')
  const request = service.request
  service.request = async (path, options) => {
    if (path.includes('installationScope=')) service.profile.organizationId = randomUUID()
    return request(path, options)
  }
  await assert.rejects(service.discoveryWorkspaces(), { status: 409 })
})
