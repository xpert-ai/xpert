import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ensureSuiteGroup } from './group.mjs'

function example() {
  const team = ['lead', 'one', 'two', 'three'].map((key) => ({ id: key, key, stage: 'published' }))
  const [orchestrator, ...roles] = team
  const installation = {
    schemaVersion: 'xpert-assistant-suite-release@1',
    orchestrator,
    roles,
    scope: { tenantId: 'tenant', organizationId: 'org', workspaceId: 'workspace' },
    status: 'completed',
    readyForTesting: true,
    entries: Object.fromEntries(team.map((m) => [m.key, m]))
  }
  const owner = { id: 'me', kind: 'user', role: 'owner', active: true }
  const members = [owner, { kind: 'assistant', subjectId: 'lead', active: true }]
  const writes = []
  let previous
  const request = async (method, path, body) => {
    if (method === 'GET') return { id: 'g', viewerParticipantId: 'me', title: 'Demo', xpertId: 'lead', members }
    writes.push(path)
    if (path === '') return { id: 'g' }
    assert.equal(body.kind, 'assistant')
    members.push({ kind: 'assistant', subjectId: body.subjectId, active: true })
  }
  const run = (extra = {}) =>
    ensureSuiteGroup({
      title: 'Demo',
      installation,
      previous,
      save: (v) => {
        previous = v
      },
      request,
      ...extra
    })
  return { members, writes, run, installation, request, receipt: () => previous }
}
test('provisions just the primary and three named roles, without sending, then verifies on re-run', async () => {
  const f = example()
  await f.run()
  await f.run()
  assert.deepEqual(f.writes, ['', '/g/members', '/g/members', '/g/members'])
  assert.equal(f.members.length, 5)
  f.members.push({ id: 'extra', kind: 'user', active: true })
  await assert.rejects(f.run(), /membership/)
})
test('never replays a creation with no known receipt', async () => {
  const f = example()
  await assert.rejects(
    f.run({
      request: async () => {
        throw Error('lost')
      }
    })
  )
  await assert.rejects(f.run(), /unknown/)
  assert.equal(f.writes.length, 0)
})
test('reconciles a lost invitation by membership, without a duplicate', async () => {
  const f = example()
  await assert.rejects(
    f.run({
      request: async (...args) => {
        const result = await f.request(...args)
        if (args[0] === 'POST' && args[1]) throw Error('timeout')
        return result
      }
    })
  )
  assert.deepEqual(f.receipt().confirmed, ['lead'])
  assert.equal(f.receipt().pending, 'one')
  const result = await f.run()
  assert.deepEqual(result.confirmed, result.ids)
  assert.equal(result.pending, undefined)
  assert.equal(f.writes.length, 4)
})
test('does not silently re-add a removed role or accept an incomplete suite', async () => {
  const f = example()
  await f.run()
  f.members.at(-1).active = false
  await assert.rejects(f.run(), /Membership changed/)
  f.installation.readyForTesting = false
  await assert.rejects(f.run(), /completed suite/)
  assert.equal(f.writes.length, 4)
})

async function interruptedGroup() {
  const f = example()
  let checkpoint
  await assert.rejects(
    f.run({
      save(state) {
        checkpoint = state
        if (state.confirmed?.length === 2 && !state.pending) throw Error('interrupted')
      }
    }),
    /interrupted/
  )
  assert.equal(checkpoint.status, 'joining')
  assert.deepEqual(checkpoint.confirmed, ['lead', 'one'])
  return { ...f, resume: () => f.run({ previous: checkpoint }), checkpoint }
}

test('never re-invites a confirmed member removed between invitations', async () => {
  const f = await interruptedGroup()
  f.members.pop()
  await assert.rejects(f.resume(), /Membership changed/)
  assert.deepEqual(f.writes, ['', '/g/members'])
})

test('stops on an independently added or deactivated suite member even if not yet invited', async () => {
  const f = await interruptedGroup()
  const other = { kind: 'assistant', subjectId: 'three', active: true }
  f.members.push(other)
  await assert.rejects(f.resume(), /Membership changed/)
  other.active = false
  await assert.rejects(f.resume(), /Membership changed/)
  assert.equal(f.writes.length, 2)
})

test('never replays an invitation with an unknown outcome and no active membership', async () => {
  const f = example()
  await assert.rejects(
    f.run({
      request(method, path, body) {
        if (method === 'POST' && path) throw Error('timeout')
        return f.request(method, path, body)
      }
    }),
    /timeout/
  )
  assert.equal(f.receipt().pending, 'one')
  await assert.rejects(f.run(), /Invitation result unknown/)
  assert.deepEqual(f.writes, [''])
})

test('refuses missing or inconsistent partial checkpoints and resumes a valid one', async () => {
  const f = await interruptedGroup()
  for (const changes of [{ confirmed: undefined }, { confirmed: ['lead', 'two'] }, { pending: 'three' }]) {
    await assert.rejects(f.run({ previous: { ...f.checkpoint, ...changes } }), /checkpoint/)
  }
  assert.equal(f.writes.length, 2)
  assert.equal((await f.resume()).status, 'ready')
  assert.equal(f.writes.length, 4)
})

test('upgrades legacy ready receipts only against complete, matching groups', async () => {
  const f = example()
  const legacy = { ...(await f.run()) }
  delete legacy.confirmed
  assert.deepEqual((await f.run({ previous: legacy })).confirmed, legacy.ids)
  f.members.pop()
  await assert.rejects(f.run({ previous: legacy }), /Membership changed/)
  assert.equal(f.writes.length, 4)
})

const script = fileURLToPath(new URL('../init-assistant-group.mjs', import.meta.url))
const execute = promisify(execFile)
async function cliFixture(t) {
  const f = example()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-group-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const installation = path.join(dir, 'suite.json')
  const manifest = path.join(dir, 'private', 'group.json')
  fs.writeFileSync(installation, JSON.stringify(f.installation))
  const calls = []
  const me = { status: 200, body: { tenantId: 'tenant' } }
  const server = http.createServer(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    const send = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    calls.push(req.method + ' ' + req.url)
    if (req.url === '/api/auth/login') return send({ token: 'fixture-only', user: me.body })
    assert.equal(req.headers.authorization, 'Bearer fixture-only')
    assert.equal(req.headers['tenant-id'], 'tenant')
    if (req.url === '/api/user/me') {
      assert.equal(req.headers['x-scope-level'], 'tenant')
      assert.equal(req.headers['organization-id'], undefined)
      return send(me.body, me.status)
    }
    assert.equal(req.headers['x-scope-level'], 'organization')
    assert.equal(req.headers['organization-id'], 'org')
    assert.match(req.url, /^\/api\/ai\/groups(?:\/g(?:\/members)?)?$/)
    send((await f.request(req.method, req.url.slice('/api/ai/groups'.length), raw ? JSON.parse(raw) : null)) ?? {})
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const args = [
    script,
    '--api-url',
    'http://127.0.0.1:' + server.address().port + '/api',
    '--installation-file',
    installation,
    '--manifest-file',
    manifest,
    '--title',
    'Demo',
    '--no-keychain'
  ]
  const run = async (flags = [], env = {}) => {
    const result = await execute(process.execPath, [...args, ...flags], { env }).catch((error) => error)
    const output = result.stdout + result.stderr
    assert.doesNotMatch(output, /fixture-only|other-tenant/)
    return { code: result.code ?? 0, output }
  }
  return { run, calls, me, manifest, writes: f.writes }
}

test('dry run works without credentials and neither contacts the API nor creates the receipt directory', async (t) => {
  const f = await cliFixture(t)
  const result = await f.run(['--dry-run'])
  assert.equal(result.code, 0, result.output)
  assert.match(result.output, /Dry run only. No API request was sent/)
  const invalid = await f.run(['--dry-run=true', '--token', 'fixture-only'])
  assert.notEqual(invalid.code, 0)
  assert.match(invalid.output, /does not accept a value/)
  assert.deepEqual(f.calls, [])
  assert.equal(fs.existsSync(path.dirname(f.manifest)), false)
})

test('verifies a token before all group requests and resumes from a private completed receipt', async (t) => {
  const f = await cliFixture(t)
  const result = await f.run(['--token', 'fixture-only'])
  assert.equal(result.code, 0, result.output)
  assert.deepEqual(f.calls.slice(0, 2), ['GET /api/user/me', 'POST /api/ai/groups'])
  assert.equal(fs.statSync(f.manifest).mode & 0o777, 0o600)
  const data = fs.readFileSync(f.manifest, 'utf8')
  assert.doesNotMatch(data, /fixture-only/)
  assert.equal(JSON.parse(data).status, 'ready')
  f.me.body = { user: { tenantId: 'tenant' } }
  const resumed = await f.run([], { XPERT_TOKEN: 'fixture-only', XPERT_TENANT_ID: 'tenant' })
  assert.equal(resumed.code, 0, resumed.output)
  assert.deepEqual(f.calls.slice(-2), ['GET /api/user/me', 'GET /api/ai/groups/g'])
  assert.equal(f.writes.length, 4)
})

test('refuses wrong, missing or unauthorized token identity even with a matching requested tenant', async (t) => {
  const f = await cliFixture(t)
  for (const [status, body] of [
    [200, { tenantId: 'other-tenant' }],
    [200, {}],
    [403, { tenantId: 'tenant' }]
  ]) {
    Object.assign(f.me, { status, body })
    const result = await f.run(['--token', 'fixture-only', '--tenant-id', 'tenant'])
    assert.notEqual(result.code, 0)
    assert.match(result.output, /Authentication could not be verified for the suite tenant/)
  }
  assert.deepEqual(f.calls, Array(3).fill('GET /api/user/me'))
  assert.equal(fs.existsSync(path.dirname(f.manifest)), false)
})

test('rejects conflicting tenant options and environment before contacting the API', async (t) => {
  const f = await cliFixture(t)
  for (const [option, env] of [
    ['other-tenant', 'tenant'],
    ['tenant', 'other-tenant']
  ]) {
    const result = await f.run(['--token', 'fixture-only', '--tenant-id', option], { XPERT_TENANT_ID: env })
    assert.notEqual(result.code, 0)
    assert.match(result.output, /Configured tenant does not match/)
  }
  assert.deepEqual(f.calls, [])
})

test('checks the authenticated login tenant and avoids a redundant profile request', async (t) => {
  const f = await cliFixture(t)
  const login = { XPERT_USERNAME: 'fixture', XPERT_PASSWORD: 'fixture-only' }
  f.me.body = { tenantId: 'other-tenant' }
  const denied = await f.run([], login)
  assert.notEqual(denied.code, 0)
  assert.match(denied.output, /Authentication could not be verified/)
  assert.deepEqual(f.calls, ['POST /api/auth/login'])
  f.me.body = { tenantId: 'tenant' }
  const success = await f.run([], login)
  assert.equal(success.code, 0, success.output)
  assert.deepEqual(f.calls.slice(1, 3), ['POST /api/auth/login', 'POST /api/ai/groups'])
})
