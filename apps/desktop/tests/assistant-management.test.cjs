const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createAssistantManagementMethods } = require('../electron/assistant-management.cjs')
class ClientError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}
function fixture(request) {
  return {
    ...createAssistantManagementMethods(ClientError),
    generation: 1,
    profile: { organizationId: 'organization' },
    bots: [{ id: 'copy', assistantId: 'shared' }],
    request
  }
}
const access = { canManage: true, name: 'Shared assistant', archived: false }
test('management resolves copies, keeps organization scope and exposes only management metadata', async () => {
  const service = fixture(async (path, options) => {
    assert.equal(path, '/api/xpert/shared/management')
    assert.equal(options.scope, 'organization')
    return { ...access, internal: 'private' }
  })
  assert.deepEqual(await service.assistantManagement({ botId: 'copy' }), access)
  await assert.rejects(service.archiveAssistant({ botId: 'injected' }), { status: 403 })
})
test('denied management cannot reach deletion, and transient read errors stay visible', async () => {
  const calls = []
  const service = fixture(async (path) => {
    calls.push(path)
    throw new ClientError('denied', 403)
  })
  assert.deepEqual(await service.assistantManagement({ botId: 'copy' }), { canManage: false })
  await assert.rejects(service.deleteAssistant({ botId: 'copy', confirmation: access.name }), { status: 403 })
  assert.ok(calls.every((path) => path.endsWith('/management')))
  service.request = async () => {
    throw new ClientError('offline', 503)
  }
  await assert.rejects(service.assistantManagement({ botId: 'copy' }), /offline/)
})
test('archive sends one non-retried write and preserves incomplete cleanup evidence', async () => {
  const receipt = { archived: true, triggerCleanupComplete: false }
  const service = fixture(async (path, options) => {
    assert.equal(path, '/api/xpert/shared/archive')
    assert.deepEqual(options, { method: 'POST', scope: 'organization', retry: false, body: {} })
    return receipt
  })
  assert.deepEqual(await service.archiveAssistant({ botId: 'copy' }), receipt)
})
test('invalid archive receipts are reported as unconfirmed without another write', async () => {
  let writes = 0
  const service = fixture(async () => {
    writes++
    return null
  })
  await assert.rejects(service.archiveAssistant({ botId: 'copy' }), /not confirmed/)
  assert.equal(writes, 1)
})
test('permanent deletion requires the current shared name and never retries an uncertain write', async () => {
  let writes = 0
  const service = fixture(async (path, options) => {
    if (path.endsWith('/management')) return access
    writes++
    assert.equal(path, '/api/xpert/shared')
    assert.deepEqual(options, { method: 'DELETE', scope: 'organization', retry: false })
    throw new ClientError('result unknown', 503)
  })
  await assert.rejects(
    service.deleteAssistant({ botId: 'copy', confirmation: 'assistant-internal-key' }),
    /Enter the assistant name/
  )
  assert.equal(writes, 0)
  await assert.rejects(service.deleteAssistant({ botId: 'copy', confirmation: access.name }), /result unknown/)
  assert.equal(writes, 1)
})
test('an expert renamed after opening confirmation cannot be deleted with its previous display name', async () => {
  let name = access.name
  let writes = 0
  const service = fixture(async (path) => {
    if (path.endsWith('/management')) return { ...access, name }
    writes++
    return {}
  })
  const opened = await service.assistantManagement({ botId: 'copy' })
  name = 'Renamed shared expert'
  await assert.rejects(
    service.deleteAssistant({ botId: 'copy', confirmation: opened.name }),
    /Enter the assistant name/
  )
  assert.equal(writes, 0)
  await service.deleteAssistant({ botId: 'copy', confirmation: name })
  assert.equal(writes, 1)
})
test('switching organization during confirmation cannot delete in the new session', async () => {
  const service = fixture(async () => {
    service.generation++
    return access
  })
  await assert.rejects(service.deleteAssistant({ botId: 'copy', confirmation: access.name }), { status: 409 })
})
