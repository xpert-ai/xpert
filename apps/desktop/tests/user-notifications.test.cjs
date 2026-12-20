const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const {
  UserNotifications,
  createNotificationMethods,
  installUserNotifications
} = require('../electron/user-notifications.cjs')
const { DesktopService } = require('../electron/service.cjs')
const { dispatch } = require('../electron/dispatch.cjs')
const id = 'a1111111-1111-4111-8111-111111111111'
const snapshot = (version = '1') => ({
  supported: true,
  version,
  announcements: [{ id }],
  notifications: [],
  pendingCount: 0,
  hasMoreAnnouncements: false,
  hasMoreNotifications: false
})
function fixture(t, saved) {
  const service = {
    config: { apiUrl: 'https://api.example.test' },
    credentials: { token: 'secret' },
    profile: { user: { id: 'user-a', tenantId: 'tenant-a' }, organizationId: 'org' },
    generation: 1,
    request: t.mock.fn(async (path) => (path.endsWith('/dismissal') ? {} : snapshot())),
    persist: t.mock.fn(),
    assistantActivity: { invalidate: t.mock.fn() }
  }
  const notifications = new UserNotifications(service, saved)
  t.after(() => notifications.stop())
  notifications.sync()
  return { service, notifications }
}
test('legacy APIs receive only supported query parameters when desktop requests output notifications', async (t) => {
  const { service, notifications } = fixture(t)
  const methods = createNotificationMethods()
  service.request.mock.mockImplementation(async (path, options) => {
    const url = new URL(path, service.config.apiUrl)
    assert.equal(options.accept, 'application/json; profile="xpert-notifications-v4"')
    if (url.pathname.endsWith('/sync')) {
      assert.equal(url.search, '?client=desktop')
      return snapshot()
    }
    assert.equal(options.prefer, 'return=representation')
    assert.equal(url.search, '?offset=30')
    return { items: [], nextOffset: 30 }
  })
  assert.equal((await notifications.refresh()).announcements.length, 1)
  assert.equal((await methods.notificationList.call(service, 30)).nextOffset, 30)
})
test('older hosts retain agent output notifications after declining the action profile', async (t) => {
  const { service, notifications } = fixture(t)
  const older = snapshot()
  delete older.pendingCount
  const profiles = []
  service.request.mock.mockImplementation(async (_path, options) => {
    profiles.push(options.accept)
    return older
  })
  await notifications.refresh()
  assert.deepEqual(profiles, [
    'application/json; profile="xpert-notifications-v4"',
    'application/json; profile="xpert-notifications-v3"',
    'application/json; profile="xpert-notifications-v2"',
    'application/json; profile="xpert-agent-output-v1"'
  ])
})

test('offline dismissal is persisted, suppresses stale snapshots and retries idempotently', async (t) => {
  const { service, notifications } = fixture(t)
  await notifications.refresh()
  notifications.dismiss(id)
  const key = notifications.accountKey
  assert.deepEqual(notifications.dismissals[key], [id])
  assert.equal(notifications.snapshot.announcements.length, 0)
  service.request.mock.mockImplementation(async (path) => {
    if (path.endsWith('/dismissal')) throw Object.assign(new Error('offline'), { status: 503 })
    return snapshot()
  })
  await notifications.refresh()
  assert.equal(notifications.snapshot.announcements.length, 0)
  const restarted = fixture(t, notifications.dismissals)
  restarted.service.request.mock.mockImplementation(async (path) =>
    path.endsWith('/dismissal') ? {} : { ...snapshot('2'), announcements: [] }
  )
  await restarted.notifications.refresh()
  assert.deepEqual(restarted.notifications.dismissals[key], [])
  assert.equal(restarted.notifications.snapshot.announcements.length, 0)
})
test('late old-account responses and pending dismissals cannot enter the new account', async (t) => {
  const { service, notifications } = fixture(t)
  let resolve
  service.request.mock.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  const old = notifications.refresh()
  notifications.dismiss(id)
  service.profile = { ...service.profile, user: { id: 'user-b', tenantId: 'tenant-b' } }
  service.generation++
  notifications.sync()
  resolve(snapshot('old'))
  await old
  assert.equal(notifications.snapshot, null)
  service.request.mock.mockImplementation(async () => snapshot('new'))
  await notifications.refresh()
  assert.equal(notifications.snapshot.version, 'new')
  assert.equal(notifications.snapshot.announcements.length, 1)
  assert.equal(service.request.mock.calls.filter((call) => call.arguments[0].endsWith('/dismissal')).length, 0)
})
test('old servers disable the new path without changing existing activity; 403 is not treated as old', async (t) => {
  const { service, notifications } = fixture(t)
  service.request.mock.mockImplementation(async () => {
    throw Object.assign(new Error('old'), { status: 404 })
  })
  assert.equal(await notifications.refresh(), null)
  assert.equal(notifications.unsupported, true)
  service.generation++
  notifications.sync()
  service.request.mock.mockImplementation(async () => {
    throw Object.assign(new Error('denied'), { status: 403 })
  })
  await assert.rejects(notifications.refresh())
  assert.equal(notifications.unsupported, false)
  assert.equal(service.assistantActivity.invalidate.mock.callCount(), 0)
})
test('the main-process connection stays alive without a window and closes on quit', async (t) => {
  const { service, notifications } = fixture(t)
  let streamController
  service.request.mock.mockImplementation(async (path) => {
    if (path.endsWith('/stream'))
      return new Response(
        new ReadableStream({
          start(controller) {
            streamController = controller
          },
          cancel() {}
        }),
        { headers: { 'Content-Type': 'text/event-stream' } }
      )
    return snapshot()
  })
  const app = new EventEmitter()
  installUserNotifications({ app, notifications, getWindow: () => undefined })
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(streamController)
  streamController.enqueue(
    new TextEncoder().encode(
      'event: change\ndata: {"schemaVersion":1,"type":"sync.required","eventId":"' + id + '"}\n\n'
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 650))
  assert.equal(notifications.snapshot.version, '1')
  assert.equal(service.assistantActivity.invalidate.mock.callCount(), 1)
  app.emit('will-quit')
  assert.equal(notifications.started, false)
  assert.equal(notifications.controller.signal.aborted, true)
  streamController.close()
})
test('the host allowlist validates identifiers and never exposes an arbitrary notification request', async () => {
  const service = new DesktopService({ storage: { read: () => null, write: () => {} } })
  assert.equal((await dispatch(service, 'notificationDismiss', '../another-user')).status, 400)
  assert.equal((await dispatch(service, 'notificationHistory', -1)).status, 400)
  assert.equal((await dispatch(service, 'notificationRequest', '/admin')).status, 403)
})
test('disk storage retains dismissal retries after a real service restart', async (t) => {
  const fs = require('node:fs')
  const directory = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'notification-storage-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const storage = require('../electron/storage.cjs').createStorage(directory, { isEncryptionAvailable: () => false })
  const key = JSON.stringify(['https://api.example.test', 'tenant', 'user'])
  storage.write({ config: {}, credentials: null, sidebars: {}, notificationDismissals: { [key]: [id] } })
  assert.deepEqual(storage.read().notificationDismissals, { [key]: [id] })
})

test('v2-only hosts retain pending Project actions and use the negotiated profile for list and read', async (t) => {
  const { service, notifications } = fixture(t)
  service.userNotifications = notifications
  const older = snapshot()
  delete older.pendingCount
  const profiles = []
  service.request.mock.mockImplementation(async (path, options) => {
    profiles.push(options.accept)
    if (path.includes('/sync'))
      return options.accept.endsWith('v3"') || options.accept.endsWith('v4"')
        ? older
        : { ...snapshot(), pendingCount: 2 }
    return { read: true, items: [] }
  })
  await notifications.refresh()
  assert.equal(notifications.snapshot.pendingCount, 2)
  const methods = createNotificationMethods()
  await methods.notificationList.call(service, 0)
  await methods.notificationRead.call(service, id)
  assert.deepEqual(profiles, [
    'application/json; profile="xpert-notifications-v4"',
    'application/json; profile="xpert-notifications-v3"',
    'application/json; profile="xpert-notifications-v2"',
    'application/json; profile="xpert-notifications-v2"',
    'application/json; profile="xpert-notifications-v2"'
  ])
})

test('v3 hosts retain generic Workbench notifications without requiring pipeline support', async (t) => {
  const { service, notifications } = fixture(t)
  service.userNotifications = notifications
  const older = snapshot()
  delete older.pendingCount
  const profiles = []
  service.request.mock.mockImplementation(async (path, options) => {
    profiles.push(options.accept)
    if (path.includes('/sync')) return options.accept.endsWith('v4"') ? older : { ...snapshot(), pendingCount: 2 }
    return { read: true, items: [] }
  })
  await notifications.refresh()
  assert.equal(notifications.snapshot.pendingCount, 2)
  const methods = createNotificationMethods()
  await methods.notificationList.call(service, 30)
  await methods.notificationRead.call(service, id)
  assert.deepEqual(profiles, [
    'application/json; profile="xpert-notifications-v4"',
    'application/json; profile="xpert-notifications-v3"',
    'application/json; profile="xpert-notifications-v3"',
    'application/json; profile="xpert-notifications-v3"'
  ])
})

test('account changes during fallback discard the response without sending further old-account requests', async (t) => {
  const { service, notifications } = fixture(t)
  const older = snapshot()
  delete older.pendingCount
  const profiles = []
  service.request.mock.mockImplementation(async (_path, options) => {
    profiles.push(options.accept)
    if (profiles.length === 2) {
      service.profile = { ...service.profile, user: { id: 'user-b', tenantId: 'tenant-b' } }
      service.generation++
      notifications.sync()
    }
    return older
  })
  await notifications.refresh()
  assert.equal(notifications.snapshot, null)
  assert.deepEqual(profiles, [
    'application/json; profile="xpert-notifications-v4"',
    'application/json; profile="xpert-notifications-v3"'
  ])
})

function pipelineFixture(t) {
  const { randomUUID } = require('node:crypto')
  const { notifications, service } = fixture(t)
  service.userNotifications = notifications
  Object.assign(service, createNotificationMethods())
  const target = {
    target: 'project.pipelines',
    organizationId: 'org',
    projectId: randomUUID(),
    pipelineInstanceId: randomUUID(),
    pipelineRoundId: randomUUID(),
    pipelineNodeId: randomUUID()
  }
  const item = {
    id,
    kind: 'action.required',
    source: { provider: 'project.pipeline.recovery' },
    presentation: { state: 'pending', workbench: target }
  }
  notifications.snapshot = { ...snapshot(), notifications: [item] }
  const graph = {
    projectId: target.projectId,
    instance: { id: target.pipelineInstanceId, title: 'Run A' },
    roundId: target.pipelineRoundId,
    nodes: [
      { id: randomUUID(), projection: { title: 'Other' } },
      { id: target.pipelineNodeId, projection: { title: 'Test' } }
    ]
  }
  service.request.mock.mockImplementation(async () => graph)
  return { notifications, service, graph, item, target }
}
test('notification labels read only the selected round under the authorized organization and return two names', async (t) => {
  const { service, target } = pipelineFixture(t)
  const expected = { run: 'Run A', node: 'Test' }
  const results = await Promise.all([
    dispatch(service, 'notificationPipelineLabel', id),
    service.notificationPipelineLabel(id)
  ])
  assert.deepEqual(results, [{ ok: true, value: expected }, expected])
  assert.equal(service.request.mock.callCount(), 1)
  const [path, options] = service.request.mock.calls[0].arguments
  assert.equal(
    path,
    `/api/xpert-project/${target.projectId}/pipelines/${target.pipelineInstanceId}/graph?roundId=${target.pipelineRoundId}`
  )
  assert.equal(options.scope, 'organization')
  assert.equal(options.organizationId, 'org')
})
test('unknown notices, invalid targets, different organizations and unrelated actions never read project graphs', async (t) => {
  const { service, item, target } = pipelineFixture(t)
  assert.equal(await service.notificationPipelineLabel(require('node:crypto').randomUUID()), null)
  for (const change of [{ organizationId: 'other' }, { pipelineNodeId: undefined }, { projectId: '../other' }]) {
    item.presentation.workbench = { ...target, ...change }
    assert.equal(await service.notificationPipelineLabel(id), null)
  }
  item.presentation.workbench = target
  item.source.provider = 'other'
  assert.equal(await service.notificationPipelineLabel(id), null)
  assert.equal(service.request.mock.callCount(), 0)
})
test('an unrelated graph or an intervening organization change cannot label a notification', async (t) => {
  const { service, graph } = pipelineFixture(t)
  for (const change of [
    { projectId: 'different' },
    { instance: { id: 'other', title: 'Other' } },
    { roundId: 'other' },
    { nodes: [] }
  ]) {
    service.request.mock.mockImplementation(async () => ({ ...graph, ...change }))
    assert.equal(await service.notificationPipelineLabel(id), null)
  }
  service.request.mock.mockImplementation(async () => {
    service.profile.organizationId = 'other'
    return graph
  })
  assert.equal(await service.notificationPipelineLabel(id), null)
})
test('an older failure from an authorized list page gets its node label only for that workspace', async (t) => {
  const { service, notifications, item, graph } = pipelineFixture(t)
  notifications.snapshot = snapshot()
  item.kind = 'pipeline.event'
  item.presentation.eventKind = 'pipeline.error'
  service.request.mock.mockImplementation(async (path) =>
    path.includes('/user-notifications?') ? { items: [item] } : graph
  )
  await service.notificationList(30)
  assert.deepEqual(await service.notificationPipelineLabel(id), { run: 'Run A', node: 'Test' })
  service.generation++
  assert.equal(await service.notificationPipelineLabel(id), null)
})
