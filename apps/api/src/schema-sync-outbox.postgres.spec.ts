import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataSource, EntitySchema } from 'typeorm'
import { managedTables, checks } from '../../../.deploy/api/database-migrations.json'
import { AgentOutputMessage } from '../../../packages/server-ai/src/user-notification/notification.entities'
import {
  OutboxRevision,
  OutboxSend,
  OutboxType
} from '../../../packages/server-ai/src/user-notification/agent-outbox/outbox.entities'
import {
  SchemaMigrationBundle,
  synchronizeWithMigrations
} from '../../../packages/server/src/database/schema-migration'
import { loadSchemaMigrations } from './schema-migrations'

const outboxTables = ['agent_outbox_type', 'agent_outbox_revision', 'agent_outbox_send']
const constraints = [
  ['agent_outbox_type', 'agent_outbox_type_tenantId_fkey'],
  ['agent_outbox_type', 'agent_outbox_type_check'],
  ['agent_outbox_revision', 'agent_outbox_revision_tenantId_fkey'],
  ['agent_outbox_revision', 'agent_outbox_revision_typeId_fkey'],
  ['agent_outbox_send', 'agent_outbox_send_tenantId_fkey'],
  ['agent_outbox_send', 'agent_outbox_send_typeId_fkey']
]
const names = [
  '20261116090000-agent-output',
  '20261216010000-agent-outbox',
  '20261216020000-agent-outbox-rules',
  '20261217010000-agent-outbox-constraints'
]

// Package just the message prerequisite and the outbox chain through the actual API loader.
async function loadOutboxBundle() {
  const root = await mkdtemp(join(tmpdir(), 'schema-sync-outbox-'))
  const directory = 'ai/user-notification/migrations'
  const source = join(__dirname, '../../../packages/server-ai/src/user-notification/migrations')
  const paths = names.map((name) => `${directory}/checks/${name}.sql`)
  try {
    await mkdir(join(root, 'core'))
    await mkdir(join(root, directory, 'checks'), { recursive: true })
    for (const file of ['component.json', ...names.flatMap((name) => [name + '.sql', 'checks/' + name + '.sql'])]) {
      await cp(join(source, file), join(root, directory, file))
    }
    await writeFile(
      join(root, 'database-migrations.json'),
      JSON.stringify({ managedTables, checks: checks.filter((path) => paths.includes(path)), baseline: [] })
    )
    return await loadSchemaMigrations(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

it('keeps the outbox SQL-owned and verifies every migration on repeat apply and verify', async () => {
  const bundle = await loadOutboxBundle()
  expect(bundle.managedTables).toEqual(expect.arrayContaining([...outboxTables, 'agent_output_message']))
  for (const migration of bundle.migrations) expect(bundle.checks).toContain(migration.check)
})

const pg = process.env.NOTIFICATIONS_PG_URL ? describe : describe.skip
pg('schema-sync with PostgreSQL outbox migrations', () => {
  let bundle: SchemaMigrationBundle
  let schema: string
  let db: DataSource
  const ordinary = new EntitySchema({
    name: 'Ordinary',
    tableName: 'ordinary',
    columns: { id: { type: 'uuid', primary: true }, value: { type: 'int' } },
    indices: [{ name: 'ix_ordinary_value', columns: ['value'] }]
  })
  const connect = ({ outbox = true, message = true } = {}) =>
    new DataSource({
      type: 'postgres',
      url: process.env.NOTIFICATIONS_PG_URL,
      schema,
      // Keep session settings in the search_path and quoting probes on the synchronization connection.
      extra: { options: '-c search_path=' + schema, max: 1 },
      installExtensions: false,
      uuidExtension: 'pgcrypto',
      entities: [
        ordinary,
        ...(message ? [AgentOutputMessage] : []),
        ...(outbox ? [OutboxType, OutboxRevision, OutboxSend] : [])
      ]
    }).initialize()

  beforeAll(async () => {
    bundle = await loadOutboxBundle()
  })
  beforeEach(async () => {
    schema = 'outbox_sync_' + randomUUID().replace(/-/g, '')
    db = await connect()
    await db.query(`CREATE SCHEMA "${schema}"`)
    await db.query('CREATE TABLE tenant(id uuid PRIMARY KEY)')
  })
  afterEach(async () => {
    if (!db?.isInitialized) return
    try {
      await db.query(`DROP SCHEMA "${schema}" CASCADE`)
    } finally {
      await db.destroy()
    }
  })

  async function runOriginalSql() {
    for (const migration of bundle.migrations.slice(1, 3)) await db.query(migration.sql)
  }

  async function verify() {
    await synchronizeWithMigrations(db, bundle, 'verify')
    for (const check of bundle.checks) expect(await db.query(check)).toEqual([])
    for (const entity of [OutboxType, OutboxRevision, OutboxSend]) {
      expect(db.getMetadata(entity).synchronize).toBe(true)
      await db.getRepository(entity).find({ take: 1 })
    }
    expect(await db.query("SELECT to_regclass('ix_ordinary_value') AS name")).toEqual([{ name: 'ix_ordinary_value' }])
  }

  it('preserves SQL-first constraints and still synchronizes ordinary indexes', async () => {
    const [output] = bundle.migrations
    await synchronizeWithMigrations(db, { managedTables, migrations: [output], checks: [output.check] })
    await runOriginalSql()
    const ids = () =>
      db.query(
        'SELECT oid FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND conname = ANY($1) ORDER BY oid',
        [constraints.map(([, name]) => name)]
      )
    const before = await ids()
    expect(before).toHaveLength(6)
    await db.query('DROP INDEX ix_ordinary_value')
    await synchronizeWithMigrations(db, bundle)
    await verify()
    expect(await ids()).toEqual(before)
  })

  it('supports a clean sync, manual SQL replay and a second sync', async () => {
    await synchronizeWithMigrations(db, bundle)
    await verify()
    await runOriginalSql()
    await synchronizeWithMigrations(db, bundle)
    await verify()
  })

  function legacyBundle() {
    const [output, origin, rules] = bundle.migrations
    return {
      managedTables: managedTables.filter((table) => !outboxTables.includes(table)),
      migrations: [output, origin, rules],
      checks: [output.check]
    }
  }

  // Without any history the existing tables require adoption review. A partial schema is not a platform baseline.
  it('keeps the baseline gate for ORM-only outbox tables without SQL history', async () => {
    const orm = await connect({ message: false })
    try {
      await orm.synchronize()
    } finally {
      await orm.destroy()
    }
    await expect(synchronizeWithMigrations(db, bundle)).rejects.toThrow('BASELINE_REQUIRED')
    expect(
      await db.query(
        "SELECT to_regclass('agent_output_message') AS message, to_regclass('xpert_schema_migrations') AS history"
      )
    ).toEqual([{ message: null, history: null }])
  })

  // Other SQL history exists, but neither of the original outbox migrations is recorded.
  it('adopts ORM-created tables when only the message prerequisite has run', async () => {
    const [output] = bundle.migrations
    await synchronizeWithMigrations(db, { ...legacyBundle(), migrations: [output] })
    expect(await db.query('SELECT name FROM xpert_schema_migrations')).toEqual([{ name: output.name }])
    expect(await db.query(bundle.migrations[3].check)).toHaveLength(constraints.length)
    await synchronizeWithMigrations(db, bundle)
    await verify()
  })

  // Both historical outbox migrations are recorded. Only the forward repair can run.
  it.each([true, false])('repairs recorded legacy migrations (TypeORM created tables first: %s)', async (ormFirst) => {
    const [, , rules, repair] = bundle.migrations
    const legacy = legacyBundle()
    if (ormFirst) {
      await synchronizeWithMigrations(db, legacy)
    } else {
      const sqlFirst = await connect({ outbox: false })
      try {
        await synchronizeWithMigrations(sqlFirst, legacy)
      } finally {
        await sqlFirst.destroy()
      }
      expect(await db.query(repair.check)).toEqual([])
      await synchronizeWithMigrations(db, legacy)
    }
    expect(await db.query(rules.check)).toEqual([])
    expect(await db.query(repair.check)).toEqual(
      expect.arrayContaining(constraints.map(([, missing]) => ({ missing })))
    )
    const history = () => db.query('SELECT name, checksum FROM xpert_schema_migration_checksums ORDER BY name')
    const original = await history()
    expect(original).toHaveLength(3)
    await synchronizeWithMigrations(db, bundle)
    expect(await history()).toEqual(expect.arrayContaining(original))
    await synchronizeWithMigrations(db, bundle)
    await verify()
  })

  it.each(['agent_outbox_revision', 'tenant'])('never repairs %s from a later schema', async (table) => {
    const other = schema + '_other'
    await synchronizeWithMigrations(db, legacyBundle())
    await db.query(`CREATE SCHEMA "${other}"`)
    try {
      await db.query(`SET search_path TO "${schema}", "${other}"`)
      await db.query(`ALTER TABLE "${schema}"."${table}" SET SCHEMA "${other}"`)
      const otherConstraints = () =>
        db.query('SELECT oid FROM pg_constraint WHERE conrelid = to_regclass($1) ORDER BY oid', [other + '.' + table])
      const before = await otherConstraints()
      expect(before).toHaveLength(1) // Only the primary key.
      await expect(synchronizeWithMigrations(db, bundle)).rejects.toThrow('42P01')
      await expect(synchronizeWithMigrations(db, bundle, 'verify')).rejects.toThrow('MIGRATIONS_PENDING')
      expect(await otherConstraints()).toEqual(before)
      expect(await db.query(bundle.migrations[3].check)).toContainEqual({ missing: table })

      await db.query(`ALTER TABLE "${other}"."${table}" SET SCHEMA "${schema}"`)
      await synchronizeWithMigrations(db, bundle)
      // Even a complete, already repaired table in the second schema cannot satisfy repeat checks.
      await db.query(`ALTER TABLE "${schema}"."${table}" SET SCHEMA "${other}"`)
      const repaired = await otherConstraints()
      await rejectDrift(table)
      expect(await otherConstraints()).toEqual(repaired)
    } finally {
      await db.query(`DROP SCHEMA "${other}" CASCADE`)
    }
  })

  async function rejectDrift(name: string) {
    for (const action of ['verify', 'apply'] as const) {
      await expect(synchronizeWithMigrations(db, bundle, action)).rejects.toThrow('SCHEMA_VERIFICATION_FAILED: ' + name)
    }
  }

  const legacyDrift = [
    ['agent_outbox_revision.typeId', 'ALTER TABLE agent_outbox_revision ALTER COLUMN "typeId" DROP NOT NULL'],
    [
      'uq_outbox_call',
      'DROP INDEX uq_outbox_call; CREATE INDEX uq_outbox_call ON agent_outbox_send ("tenantId","organizationId","assistantId","actorId","callKey")'
    ],
    ['agent_outbox_send.recipients', 'ALTER TABLE agent_outbox_send DROP COLUMN recipients']
  ]
  it.each(legacyDrift)('rolls back the pending repair on legacy drift of %s', async (name, sql) => {
    await synchronizeWithMigrations(db, legacyBundle())
    await db.query(sql)
    await expect(synchronizeWithMigrations(db, bundle)).rejects.toThrow('SCHEMA_VERIFICATION_FAILED: ' + name)
    await expect(synchronizeWithMigrations(db, bundle, 'verify')).rejects.toThrow('MIGRATIONS_PENDING')
    expect(await db.query(bundle.migrations[3].check)).toEqual(
      expect.arrayContaining(constraints.map(([, missing]) => ({ missing })))
    )
  })

  it.each([
    ...legacyDrift,
    ['agent_outbox_type.archived', 'ALTER TABLE agent_outbox_type ALTER COLUMN archived SET DEFAULT true'],
    ['agent_outbox_revision.createdAt', 'ALTER TABLE agent_outbox_revision ALTER COLUMN "createdAt" DROP DEFAULT'],
    ['agent_outbox_send.version', 'ALTER TABLE agent_outbox_send ALTER COLUMN version SET DEFAULT 1'],
    ['agent_outbox_send.name', 'ALTER TABLE agent_outbox_send ALTER COLUMN name TYPE varchar(40)'],
    ['agent_outbox_send.primary-key', 'ALTER TABLE agent_outbox_send DROP CONSTRAINT agent_outbox_send_pkey'],
    [
      'ix_outbox_revision',
      'DROP INDEX ix_outbox_revision; CREATE INDEX ix_outbox_revision ON agent_outbox_revision (version,"typeId")'
    ],
    [
      'ix_outbox_send_quota',
      'DROP INDEX ix_outbox_send_quota; CREATE INDEX ix_outbox_send_quota ON agent_outbox_send ("typeId","createdAt") WHERE test'
    ],
    [
      'ix_outbox_send_history',
      'DROP INDEX ix_outbox_send_history; CREATE INDEX ix_outbox_send_history ON agent_outbox_revision ("tenantId","organizationId","assistantId","createdAt",id)'
    ]
  ])('rejects structural drift of %s on both verify and apply', async (name, sql) => {
    await synchronizeWithMigrations(db, bundle)
    await db.query(sql)
    expect(await db.query(bundle.migrations[3].check)).toEqual([{ missing: name }])
    await rejectDrift(name)
  })

  it('accepts quoted identifiers without accepting a different publication check', async () => {
    await db.query('SET quote_all_identifiers = on')
    await synchronizeWithMigrations(db, bundle)
    await synchronizeWithMigrations(db, bundle, 'verify')
    await db.query(`ALTER TABLE agent_outbox_type DROP CONSTRAINT agent_outbox_type_check,
      ADD CONSTRAINT agent_outbox_type_check CHECK ((published IS NULL) = (live IS NULL) AND (archived OR published IS NULL))`)
    await rejectDrift('agent_outbox_type_check')
  })

  it('detects each dropped constraint, rejects drift on repeat apply and supports idempotent repair', async () => {
    const repair = bundle.migrations[3]
    await synchronizeWithMigrations(db, bundle)
    for (const [table, name] of constraints) {
      await db.query(`ALTER TABLE ${table} DROP CONSTRAINT "${name}"`)
      expect(await db.query(repair.check)).toEqual([{ missing: name }])
      await expect(synchronizeWithMigrations(db, bundle, 'verify')).rejects.toThrow(name)
      await expect(synchronizeWithMigrations(db, bundle)).rejects.toThrow(name)
      await db.query(repair.sql)
      await db.query(repair.sql)
      await verify()
    }
  })

  it('rejects incorrect definitions, unvalidated constraints and names on another table', async () => {
    await synchronizeWithMigrations(db, bundle)
    await db.query(`
      ALTER TABLE agent_outbox_type DROP CONSTRAINT agent_outbox_type_check,
        ADD CONSTRAINT agent_outbox_type_check CHECK (published IS NULL OR live IS NOT NULL);
      ALTER TABLE agent_outbox_revision DROP CONSTRAINT "agent_outbox_revision_typeId_fkey",
        ADD CONSTRAINT "agent_outbox_revision_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES tenant(id);
      ALTER TABLE agent_outbox_send DROP CONSTRAINT "agent_outbox_send_typeId_fkey",
        ADD CONSTRAINT "agent_outbox_send_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES agent_outbox_type(id) NOT VALID,
        DROP CONSTRAINT "agent_outbox_send_tenantId_fkey",
        ADD CONSTRAINT "agent_outbox_send_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES tenant(id);
      ALTER TABLE agent_outbox_type DROP CONSTRAINT "agent_outbox_type_tenantId_fkey";
      ALTER TABLE agent_outbox_send ADD CONSTRAINT "agent_outbox_type_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES tenant(id) ON DELETE CASCADE;
      ALTER TABLE agent_outbox_revision DROP CONSTRAINT "agent_outbox_revision_tenantId_fkey",
        ADD CONSTRAINT "agent_outbox_revision_tenantId_fkey" FOREIGN KEY ("actorId") REFERENCES tenant(id) ON DELETE CASCADE;
    `)
    const missing = await db.query(bundle.migrations[3].check)
    expect(missing).toEqual(expect.arrayContaining(constraints.map(([, name]) => ({ missing: name }))))
  })
})
