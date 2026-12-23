const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

/** Exercise both deployment paths with the packaged SQL in a disposable database. */
async function verifyThreadOwnerIndexes(admin, connect, assets, hostBundle, migrate) {
  const migration = hostBundle.migrations.find(
    (item) => item.id === 'core.conversation.20261223000100-thread-process-owner'
  )
  const check = await fs.readFile(
    path.join(assets, 'ai/chat-conversation/migrations/checks/thread-process-owner-indexes.sql'),
    'utf8'
  )
  assert.ok(migration && hostBundle.checks.includes(migration.check) && hostBundle.checks.includes(check))
  await admin.query('CREATE DATABASE thread_owner_indexes')
  const db = await connect([], 'thread_owner_indexes')
  await db.query('CREATE TABLE chat_conversation_thread (id uuid PRIMARY KEY, metadata jsonb)')
  const previous = { managedTables: ['chat_run_owner_session'], migrations: [migration], checks: [migration.check] }
  const current = { ...previous, checks: [...previous.checks, check] }

  // Adding a deployment check must work on an installation that already recorded the original checksum.
  await migrate(db, previous)
  await migrate(db, current)
  await migrate(db, current, 'verify')
  await db.transaction(async (manager) => {
    await manager.query('SET LOCAL quote_all_identifiers = on')
    assert.deepEqual(await manager.query(check), [])
  })

  const boot = 'UQ_chat_run_owner_boot'
  const thread = 'IDX_chat_thread_process_owner'
  const live = "WHERE state <> 'revoked'"
  const version = "WHERE metadata->'chatkitRunLease'->>'version' = '2'"
  const owner = "(metadata->'chatkitRunLease'->>'ownerId')"
  await db.query('CREATE TABLE other_session (LIKE chat_run_owner_session)')
  const cases = [
    [boot, `CREATE INDEX "${boot}" ON chat_run_owner_session ("bootId") ${live}`],
    [boot, `CREATE UNIQUE INDEX "${boot}" ON chat_run_owner_session ("bootId")`],
    [boot, `CREATE UNIQUE INDEX "${boot}" ON chat_run_owner_session ("instanceId") ${live}`],
    [boot, `CREATE UNIQUE INDEX "${boot}" ON other_session ("bootId") ${live}`],
    [
      thread,
      `CREATE INDEX "${thread}" ON chat_conversation_thread ((metadata->'chatkitRunLease'->>'executionId'), id) ${version}`
    ],
    [
      thread,
      `CREATE INDEX "${thread}" ON chat_conversation_thread (${owner}, id) WHERE metadata->'chatkitRunLease'->>'version' = '1'`
    ],
    [thread, `CREATE INDEX "${thread}" ON chat_conversation_thread (id, ${owner}) ${version}`]
  ]
  for (const [name, ddl] of cases) {
    await db.query(`DROP INDEX "${name}"`)
    await db.query(ddl)
    // Every malformed index still passes the old name-only check. The deployment check must stop rollout.
    assert.deepEqual(await db.query(migration.check), [])
    for (const action of ['apply', 'verify']) {
      await assert.rejects(() => migrate(db, current, action), { message: 'SCHEMA_VERIFICATION_FAILED: ' + name }, ddl)
    }
    await db.query(`DROP INDEX "${name}"`)
    await db.query(migration.sql)
  }
  await migrate(db, current, 'verify')
  console.log('PASS Thread owner index definitions, repeated upgrade and same-name index drift on apply and verify')
}

module.exports = { verifyThreadOwnerIndexes }
