// Real PostgreSQL acceptance. No database means failure, never a silently skipped pass.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { randomBytes, createHash } = require('node:crypto')
const ts = require('typescript')
const { DataSource, EntitySchema } = require('typeorm')
const { verifyLegacyAdoption } = require('./schema-migration-legacy-fixture.cjs')
const { seedContentDocuments, verifyContentDocuments } = require('./schema-migration-content-fixture.cjs')
const { verifyLegacyCompatibility } = require('./schema-migration-compatibility-fixture.cjs')
const { verifyCatalogRevisions } = require('./schema-migration-catalog-fixture.cjs')
const { verifyArtifactGrantMigrations } = require('./schema-migration-artifact-grants-fixture.cjs')
const { verifyDatabaseSuperset } = require('./schema-migration-superset-fixture.cjs')
const { verifyThreadOwnerIndexes } = require('./schema-migration-thread-owner-fixture.cjs')
const root = path.resolve(__dirname, '../..')
const silent = {
  log() {},
  logMigration() {},
  logSchemaBuild() {},
  logQuery() {},
  logQueryError() {},
  logQuerySlow() {}
}

async function verifyExecutionReviewUpgrade(source, bundle, migrate) {
  const audit = bundle.migrations.find(({ id }) => id === 'ai.evolution-reviews.20261115020000-execution-review-audit')
  assert.ok(audit && bundle.checks.includes(audit.check), 'receipt audit migration must be packaged and verified')
  await migrate(source, {
    ...bundle,
    migrations: bundle.migrations.filter((item) => item !== audit),
    checks: bundle.checks.filter((check) => check !== audit.check)
  })
  const [before] = await source.query(`
    WITH t AS (INSERT INTO tenant(name) VALUES ('receipt-upgrade') RETURNING id),
         o AS (INSERT INTO organization("tenantId", name, currency, "defaultValueDateType")
               SELECT id, 'receipt-upgrade', 'USD', 'TODAY' FROM t RETURNING id),
         u AS (INSERT INTO "user"("tenantId", email) SELECT id, 'receipt-upgrade@example.invalid' FROM t RETURNING id),
         r AS (SELECT gen_random_uuid() AS id, gen_random_uuid() AS execution)
    INSERT INTO agent_evolution_execution_review
      (id, "tenantId", "organizationId", "targetId", "executionId", "projectId", "conversationId", "bundleHash", receipt)
    SELECT r.id, t.id, o.id, 'intent', r.execution, gen_random_uuid(), gen_random_uuid(), 'hash',
           jsonb_build_object('receiptId', r.id, 'executionId', r.execution, 'versionId', 'v1',
                              'disposition', 'confirmed', 'use', 'case_only', 'originalLabel', 'refund',
                              'expectedLabel', 'refund', 'reviewerId', u.id, 'reviewedAt', '2026-10-01T12:34:56.000Z')
    FROM t, o, u, r RETURNING id, "tenantId", "organizationId", receipt`)
  await migrate(source, bundle)
  const after = await source.getRepository('ExecutionReviewEntity').findOneOrFail({
    where: { id: before.id },
    relations: { tenant: true, organization: true, createdBy: true, updatedBy: true }
  })
  assert.deepEqual(after.receipt, before.receipt)
  assert.equal(after.tenant.id, before.tenantId)
  assert.equal(after.organization.id, before.organizationId)
  assert.equal(after.createdBy.id, before.receipt.reviewerId)
  assert.equal(after.updatedBy.id, before.receipt.reviewerId)
  assert.equal(after.createdAt.toISOString(), before.receipt.reviewedAt)
  assert.equal(after.updatedAt.toISOString(), before.receipt.reviewedAt)
  console.log('PASS execution review upgrade preserves the receipt, original reviewer and review time through TypeORM')
}

async function main() {
  const workspaceData = process.env.NX_WORKSPACE_DATA_DIRECTORY || path.join(root, '.nx')
  await fs.mkdir(workspaceData, { recursive: true })
  const temporary = await fs.mkdtemp(path.join(workspaceData, 'schema-migration-test-'))
  // The emitted fixture must resolve the same dependencies even when Nx data lives outside the checkout.
  await fs.symlink(path.join(root, 'node_modules'), path.join(temporary, 'node_modules'), 'junction')
  const program = ts.createProgram(
    [
      path.join(root, 'packages/server/src/database/schema-migration.ts'),
      path.join(root, 'packages/server/src/database/application-data-source.ts'),
      path.join(root, 'apps/api/src/schema-migrations.ts')
    ],
    {
      rootDir: root,
      outDir: temporary,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      skipLibCheck: true,
      strictNullChecks: true,
      noEmitOnError: true
    }
  )
  const diagnostics = ts.getPreEmitDiagnostics(program)
  assert.equal(
    diagnostics.length,
    0,
    ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCurrentDirectory: () => root,
      getCanonicalFileName: (file) => file,
      getNewLine: () => '\n'
    })
  )
  program.emit()
  const { synchronizeWithMigrations, withSchemaLock, SCHEMA_LOCK_KEY } = require(
    path.join(temporary, 'packages/server/src/database/schema-migration.js')
  )
  const { loadSchemaMigrations } = require(path.join(temporary, 'apps/api/src/schema-migrations.js'))
  const { initializeApplicationDataSource } = require(
    path.join(temporary, 'packages/server/src/database/application-data-source.js')
  )
  const container = `xpert-schema-test-${randomBytes(6).toString('hex')}`
  const password = randomBytes(24).toString('hex')
  const docker = (...args) =>
    execFileSync('docker', args, {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, POSTGRES_PASSWORD: password }
    }).trim()
  let admin, containerId
  const sources = []
  try {
    containerId = docker(
      'run',
      '--rm',
      '-d',
      '--name',
      container,
      '-p',
      '127.0.0.1::5432',
      '-e',
      'POSTGRES_PASSWORD',
      '--tmpfs',
      '/var/lib/postgresql/data',
      'pgvector/pgvector:pg15'
    )
    const options = {
      type: 'postgres',
      host: '127.0.0.1',
      port: Number(docker('port', containerId, '5432/tcp').split(':').at(-1)),
      username: 'postgres',
      password,
      database: 'postgres',
      synchronize: false,
      migrationsRun: false,
      installExtensions: false,
      uuidExtension: 'pgcrypto',
      logger: silent
    }
    for (let i = 0; i < 60; i++) {
      admin = new DataSource(options)
      try {
        await admin.initialize()
        break
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }
    assert.ok(admin.isInitialized, 'PostgreSQL must start')
    // The outbox suite otherwise skips PostgreSQL cases when run without a database URL.
    execFileSync(
      process.execPath,
      [
        require.resolve('jest/bin/jest'),
        '--config',
        'apps/api/jest.config.ts',
        '--runInBand',
        '--runTestsByPath',
        'apps/api/src/schema-sync-outbox.postgres.spec.ts'
      ],
      {
        cwd: root,
        stdio: 'inherit',
        env: {
          ...process.env,
          NOTIFICATIONS_PG_URL: `postgres://postgres:${password}@127.0.0.1:${options.port}/postgres`
        }
      }
    )
    await admin.query('CREATE DATABASE fixture')
    const entity = (extra = false) => [
      new EntitySchema({
        name: 'Owned',
        tableName: 'sql_owned',
        columns: {
          id: { type: Number, primary: true },
          must_not_be_synced: { type: String, nullable: true }
        }
      }),
      new EntitySchema({
        name: 'Ordinary',
        tableName: 'ordinary',
        columns: {
          id: { type: Number, primary: true },
          ownedId: { type: Number, nullable: true },
          ...(extra ? { label: { type: String, default: 'new' } } : {})
        },
        foreignKeys: [{ target: 'Owned', columnNames: ['ownedId'], referencedColumnNames: ['id'] }]
      })
    ]
    const connect = async (entities, database = 'fixture', logger = silent) => {
      const source = new DataSource({ ...options, database, entities, logger })
      await source.initialize()
      sources.push(source)
      return source
    }
    await verifyDatabaseSuperset(admin, connect, synchronizeWithMigrations)
    const source = await connect(entity())
    const constraintCheck =
      "SELECT 'owned-check' AS missing WHERE NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='sql_owned'::regclass AND conname='owned_positive')"
    const bundle = {
      managedTables: ['sql_owned'],
      checks: [constraintCheck],
      migrations: [
        {
          id: 'owned-base',
          name: 'OwnedBase1792454400000',
          phase: 'before-sync',
          baseline: true,
          sql: 'CREATE TABLE sql_owned(id integer PRIMARY KEY, CONSTRAINT owned_positive CHECK(id>0))',
          check: constraintCheck
        },
        {
          id: 'owned-data',
          name: 'OwnedData1792454401000',
          phase: 'after-sync',
          baseline: true,
          sql: 'INSERT INTO sql_owned VALUES(1)',
          check: "SELECT 'owned-data' AS missing WHERE NOT EXISTS(SELECT 1 FROM sql_owned WHERE id=1)"
        }
      ]
    }
    for (const sql of [
      'BEGIN; CREATE TABLE unsafe(id int); COMMIT;',
      'CREATE INDEX CONCURRENTLY unsafe ON ordinary(id)'
    ]) {
      await assert.rejects(
        () =>
          synchronizeWithMigrations(source, {
            ...bundle,
            migrations: [{ ...bundle.migrations[0], sql }]
          }),
        /UNSUPPORTED_TRANSACTION_CONTROL/
      )
    }
    await synchronizeWithMigrations(source, bundle)
    await source.query('INSERT INTO ordinary(id,"ownedId") VALUES(1,1)')
    await synchronizeWithMigrations(source, bundle)
    assert.equal((await source.query('SELECT count(*)::int AS n FROM sql_owned'))[0].n, 1)
    assert.equal(
      (await source.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name='sql_owned'"))[0]
        .n,
      1
    )
    const evolved = await connect(entity(true))
    await synchronizeWithMigrations(evolved, bundle)
    assert.equal((await evolved.query('SELECT label FROM ordinary WHERE id=1'))[0].label, 'new')
    await synchronizeWithMigrations(evolved, bundle, 'verify')
    console.log('PASS native TypeORM migrations, ordinary-table evolution, cross-owner FK and SQL-table exclusion')

    // A plugin may have installed tables before it becomes unavailable. Omitting
    // only its metadata must preserve those tables, rows, indexes and constraints.
    const optionalPlugin = (recovered = false) =>
      new EntitySchema({
        name: 'OptionalPlugin',
        tableName: 'optional_plugin',
        columns: {
          id: { type: Number, primary: true },
          ordinaryId: { type: Number },
          payload: { type: 'jsonb' },
          ...(recovered ? { label: { type: String, default: 'recovered' } } : {})
        },
        foreignKeys: [{ target: 'Ordinary', columnNames: ['ordinaryId'], referencedColumnNames: ['id'] }]
      })
    const withPlugin = await connect([...entity(true), optionalPlugin()])
    await synchronizeWithMigrations(withPlugin, bundle)
    await withPlugin.query(`
      INSERT INTO optional_plugin VALUES(7,1,'{"retained":true}');
      ALTER TABLE optional_plugin ADD CONSTRAINT plugin_positive CHECK (id > 0);
      CREATE INDEX plugin_payload ON optional_plugin USING gin(payload)
    `)
    const pluginStructure = async () => ({
      columns: await evolved.query(
        "SELECT column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_name='optional_plugin' ORDER BY ordinal_position"
      ),
      constraints: await evolved.query(
        "SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='optional_plugin'::regclass ORDER BY conname"
      ),
      indexes: await evolved.query(
        "SELECT indexname,indexdef FROM pg_indexes WHERE tablename='optional_plugin' ORDER BY indexname"
      )
    })
    const pluginBefore = await pluginStructure()
    for (const action of ['apply', 'apply', 'verify']) {
      await synchronizeWithMigrations(evolved, bundle, action)
      assert.deepEqual(await pluginStructure(), pluginBefore)
      assert.deepEqual(await evolved.query('SELECT * FROM optional_plugin'), [
        { id: 7, ordinaryId: 1, payload: { retained: true } }
      ])
    }
    const recoveredPlugin = await connect([...entity(true), optionalPlugin(true)])
    await synchronizeWithMigrations(recoveredPlugin, bundle)
    assert.deepEqual(await recoveredPlugin.query('SELECT payload,label FROM optional_plugin'), [
      { payload: { retained: true }, label: 'recovered' }
    ])
    await assert.rejects(
      () =>
        connect([
          ...entity(true),
          new EntitySchema({
            name: 'DependentPlugin',
            tableName: 'dependent_plugin',
            columns: { id: { type: Number, primary: true }, pluginId: { type: Number } },
            foreignKeys: [{ target: 'OptionalPlugin', columnNames: ['pluginId'], referencedColumnNames: ['id'] }]
          })
        ]),
      /was not found/
    )
    assert.equal((await evolved.query("SELECT to_regclass('dependent_plugin') AS name"))[0].name, null)
    console.log(
      'PASS unavailable plugin tables survive repeated migration, recover later, and missing entity references block DDL'
    )

    const branch = {
      ...bundle,
      migrations: [
        ...bundle.migrations,
        {
          id: 'older-branch',
          name: 'OlderBranch1792454399000',
          phase: 'after-sync',
          baseline: false,
          sql: 'INSERT INTO sql_owned VALUES(2)',
          check: 'SELECT NULL::text AS missing WHERE false'
        }
      ]
    }
    const concurrent = await connect(entity(true))
    await Promise.all([synchronizeWithMigrations(evolved, branch), synchronizeWithMigrations(concurrent, branch)])
    assert.equal((await evolved.query('SELECT count(*)::int AS n FROM sql_owned'))[0].n, 2)
    const failed = {
      ...branch,
      migrations: [
        ...branch.migrations,
        {
          id: 'failure',
          name: 'Failure1792454402000',
          phase: 'after-sync',
          baseline: false,
          sql: 'CREATE TABLE rollback_probe(id int); SELECT 1/0',
          check: 'SELECT NULL::text AS missing WHERE false'
        }
      ]
    }
    await assert.rejects(() => synchronizeWithMigrations(evolved, failed), /22012/)
    assert.equal((await evolved.query("SELECT to_regclass('rollback_probe') AS name"))[0].name, null)
    const changed = {
      ...branch,
      migrations: branch.migrations.map((migration, index) =>
        index === 0 ? { ...migration, sql: migration.sql + '; SELECT 1' } : migration
      )
    }
    await assert.rejects(() => synchronizeWithMigrations(evolved, changed), /MIGRATION_CHECKSUM_MISMATCH/)
    await assert.rejects(
      () => synchronizeWithMigrations(evolved, { ...branch, managedTables: [] }),
      /SQL_TABLE_OWNERSHIP_REMOVED/
    )
    console.log('PASS concurrent deployments, older migration, transactional rollback and immutable SQL ownership')

    await evolved.query('ALTER TABLE sql_owned DROP CONSTRAINT owned_positive')
    await assert.rejects(() => synchronizeWithMigrations(evolved, branch), /SCHEMA_VERIFICATION_FAILED/)
    assert.equal((await evolved.query('SELECT count(*)::int AS n FROM sql_owned'))[0].n, 2)
    await evolved.query('ALTER TABLE sql_owned ADD CONSTRAINT owned_positive CHECK(id>0)')
    await evolved.query('DROP TABLE xpert_schema_migrations,xpert_schema_migration_checksums')
    await assert.rejects(() => synchronizeWithMigrations(evolved, bundle), /BASELINE_REQUIRED/)
    await evolved.query('ALTER TABLE sql_owned DROP CONSTRAINT owned_positive')
    await assert.rejects(() => synchronizeWithMigrations(evolved, bundle, 'baseline'), /SCHEMA_VERIFICATION_FAILED/)
    assert.equal((await evolved.query("SELECT to_regclass('xpert_schema_migrations') AS name"))[0].name, null)
    assert.equal((await evolved.query('SELECT count(*)::int AS n FROM xpert_schema_migration_checksums'))[0].n, 0)
    await evolved.query('ALTER TABLE sql_owned ADD CONSTRAINT owned_positive CHECK(id>0)')
    await synchronizeWithMigrations(evolved, bundle, 'baseline')
    await synchronizeWithMigrations(evolved, bundle)
    assert.equal((await evolved.query('SELECT count(*)::int AS n FROM sql_owned'))[0].n, 2)
    console.log('PASS structure drift blocks rollout; verified TypeORM baseline preserves existing rows')

    const lock = evolved.createQueryRunner()
    await lock.query('SELECT pg_advisory_lock($1,$2)', [...SCHEMA_LOCK_KEY])
    let completed = false
    const waiting = withSchemaLock(concurrent, async () => {
      completed = true
    })
    try {
      await new Promise((resolve) => setTimeout(resolve, 150))
      assert.equal(completed, false)
    } finally {
      await lock.query('SELECT pg_advisory_unlock($1,$2)', [...SCHEMA_LOCK_KEY])
      await lock.release()
    }
    await waiting
    console.log('PASS host and legacy-plugin DDL share a PostgreSQL session lock')

    const assets = path.join(temporary, 'database-migrations')
    for (const [name, input] of [
      ['core', 'packages/server/src'],
      ['ai', 'packages/server-ai/src']
    ]) {
      const scan = async (relative = '') => {
        for (const entry of await fs.readdir(path.join(root, input, relative), { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name === 'node_modules') continue
          const directory = path.join(relative, entry.name)
          if (entry.name === 'migrations')
            await fs.cp(path.join(root, input, directory), path.join(assets, name, directory), { recursive: true })
          else await scan(directory)
        }
      }
      await scan()
    }
    for (const name of ['current.sql', 'types.sql'])
      await fs.copyFile(
        path.join(root, 'packages/server/src/database/platform-baseline', name),
        path.join(assets, 'core/database/platform-baseline', name)
      )
    await fs.copyFile(
      path.join(root, '.deploy/api/database-migrations.json'),
      path.join(assets, 'database-migrations.json')
    )
    const hostBundle = await loadSchemaMigrations(assets)
    await verifyThreadOwnerIndexes(admin, connect, assets, hostBundle, synchronizeWithMigrations)
    await verifyArtifactGrantMigrations(admin, connect, hostBundle, synchronizeWithMigrations)
    await verifyCatalogRevisions(admin, connect, hostBundle, synchronizeWithMigrations)
    assert.ok(hostBundle.migrations.length > 0)
    const manifestPath = path.join(assets, 'database-migrations.json')
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
    for (const baselineChecks of [[], ['../outside.sql'], ['missing.sql']]) {
      await fs.writeFile(manifestPath, JSON.stringify({ ...manifest, baselineChecks }))
      await assert.rejects(() => loadSchemaMigrations(assets))
    }
    await fs.writeFile(manifestPath, JSON.stringify(manifest))
    require('reflect-metadata')
    process.env.DB_TYPE = 'postgres'
    require('ts-node').register({
      project: path.join(root, 'tsconfig.base.json'),
      transpileOnly: true,
      compilerOptions: { module: 'commonjs' }
    })
    require('tsconfig-paths').register({
      baseUrl: root,
      paths: require(path.join(root, 'tsconfig.base.json')).compilerOptions.paths
    })
    const { coreEntities } = require(path.join(root, 'packages/server/src/core/entities'))
    const { ALL_AI_ENTITIES } = require(path.join(root, 'packages/server-ai/src/core/entities'))
    const host = await connect([...coreEntities, ...ALL_AI_ENTITIES], 'postgres', {
      ...silent,
      logQueryError: (error, query) => console.error(String(error).slice(0, 300), query.slice(0, 300))
    })
    await verifyExecutionReviewUpgrade(host, hostBundle, synchronizeWithMigrations)
    await synchronizeWithMigrations(host, hostBundle)
    await synchronizeWithMigrations(host, hostBundle, 'verify')
    const publication = hostBundle.migrations.find(
      ({ id }) => id === 'core.agent-plugin.20261209020000-pipeline-publication'
    )
    assert.ok(publication && hostBundle.checks.includes(publication.check))
    await host.query('DROP INDEX agent_plugin_publication_request')
    await assert.rejects(() => synchronizeWithMigrations(host, hostBundle, 'verify'), /SCHEMA_VERIFICATION_FAILED/)
    await host.query(
      'CREATE UNIQUE INDEX agent_plugin_publication_request ON agent_plugin_publication ("tenantId", "scopeKey", "requestId")'
    )
    await synchronizeWithMigrations(host, hostBundle, 'verify')
    console.log('PASS pipeline publication verification detects a missing request uniqueness index')
    await verifyContentDocuments(host, hostBundle, synchronizeWithMigrations, root)
    for (const environment of ['development', 'production']) {
      const previous = process.env.NODE_ENV
      process.env.NODE_ENV = environment
      try {
        const startup = await initializeApplicationDataSource(
          {
            ...options,
            entities: [...coreEntities, ...ALL_AI_ENTITIES],
            synchronize: true,
            migrationsRun: true,
            dropSchema: true,
            installExtensions: true
          },
          (config) => new DataSource(config)
        )
        sources.push(startup)
        await synchronizeWithMigrations(startup, hostBundle, 'verify')
      } finally {
        if (previous === undefined) delete process.env.NODE_ENV
        else process.env.NODE_ENV = previous
      }
    }
    console.log('PASS development and production API initialization preserve all SQL-managed constraints')
    // Re-adopt the legacy baseline without erasing newer migrations that already ran.
    // The independent legacy fixture below covers installations with no migration history.
    const baselineNames = hostBundle.migrations
      .filter((migration) => migration.baseline)
      .map((migration) => migration.name)
    await host.query('DELETE FROM xpert_schema_migrations WHERE name = ANY($1::text[])', [baselineNames])
    await host.query('DELETE FROM xpert_schema_migration_checksums WHERE name = ANY($1::text[])', [baselineNames])
    await synchronizeWithMigrations(host, hostBundle, 'baseline')
    await synchronizeWithMigrations(host, hostBundle)
    await synchronizeWithMigrations(host, hostBundle, 'verify')
    await host.query('ALTER TABLE xpert_project_pipeline_instance DROP CONSTRAINT pipeline_instance_project_fk')
    await assert.rejects(() => synchronizeWithMigrations(host, hostBundle), /SCHEMA_VERIFICATION_FAILED/)
    assert.equal(
      (await host.query('SELECT count(*)::int AS n FROM xpert_schema_migrations'))[0].n,
      hostBundle.migrations.length
    )
    console.log(
      'PASS complete host installation and adoption, repeat synchronization, packaged SQL discovery and Pipeline drift rejection'
    )

    // Reproduce production: previous release has no content entities/tables, then an emergency SQL repair.
    const contentMigration = hostBundle.migrations.find((item) => item.id.startsWith('ai.content-documents.'))
    assert.ok(contentMigration, 'content migration must be discovered in packaged assets')
    const contentTables = [
      'content_document',
      'content_revision',
      'content_proposal',
      'content_comment',
      'content_location_change'
    ]
    const previousBundle = {
      ...hostBundle,
      managedTables: hostBundle.managedTables.filter((table) => !contentTables.includes(table)),
      migrations: hostBundle.migrations.filter((item) => item !== contentMigration),
      checks: hostBundle.checks.filter((check) => check !== contentMigration.check)
    }
    await admin.query('CREATE DATABASE content_repair')
    const priorEntities = [...coreEntities, ...ALL_AI_ENTITIES].filter(
      (entity) => !contentTables.includes(host.getMetadata(entity).tableName)
    )
    const prior = await connect(priorEntities, 'content_repair')
    await synchronizeWithMigrations(prior, previousBundle)
    assert.equal((await prior.query("SELECT to_regclass('content_document') AS name"))[0].name, null)
    const emergencySql = await fs.readFile(
      path.join(root, 'packages/server-ai/src/content-resource/documents/migrations/20261021_content_documents.sql'),
      'utf8'
    )
    await prior.query(emergencySql)
    await seedContentDocuments(prior)
    const repairedRows = await prior.query('SELECT to_jsonb(d) AS row FROM content_document d ORDER BY id')
    const repaired = await connect([...coreEntities, ...ALL_AI_ENTITIES], 'content_repair')
    await synchronizeWithMigrations(repaired, hostBundle)
    await synchronizeWithMigrations(repaired, hostBundle, 'verify')
    assert.deepEqual(
      await repaired.query('SELECT to_jsonb(d) AS row FROM content_document d ORDER BY id'),
      repairedRows
    )
    await verifyContentDocuments(repaired, hostBundle, synchronizeWithMigrations, root)
    console.log(
      'PASS prior production release -> emergency repair -> registered migration preserves existing documents'
    )

    // Reconstruct the pre-runner deployment path, independently of the new baseline SQL.
    // The inventory pins the historical scripts, so this is not a freshly migrated DB with its history deleted.
    // Exclude tables introduced after the baseline so only their migrations create them.
    const { USER_NOTIFICATION_ENTITIES } = require(
      path.join(root, 'packages/server-ai/src/user-notification/notification.entities')
    )
    const notificationTables = USER_NOTIFICATION_ENTITIES.map((entity) => host.getMetadata(entity).tableName)
    const postBaselineTables = [
      ...notificationTables,
      'agent_evolution_execution_review',
      'artifact_use_grant',
      'artifact_use_grant_audit',
      'resource_analysis_execution',
      'xpert_project_pipeline_event_delivery',
      'xpert_project_pipeline_sop_handoff',
      'agent_plugin_publication'
    ]
    await admin.query('CREATE DATABASE legacy')
    const historical = await connect(
      [...coreEntities, ...ALL_AI_ENTITIES].filter(
        (entity) => !postBaselineTables.includes(host.getMetadata(entity).tableName)
      ),
      'legacy'
    )
    await historical.query('CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS vector')
    await historical.synchronize()
    const legacy = await connect([...coreEntities, ...ALL_AI_ENTITIES], 'legacy')
    const inventory = JSON.parse(
      await fs.readFile(path.join(root, 'packages/server/src/database/platform-baseline/legacy-inventory.json'), 'utf8')
    )
    for (const entry of inventory) {
      const sql = await fs.readFile(path.join(root, entry.source), 'utf8')
      assert.equal(createHash('sha256').update(sql).digest('hex'), entry.sha256, entry.source)
      try {
        await legacy.query(sql)
      } catch (error) {
        throw new Error(`${entry.source}: ${error.message}`)
      }
    }
    const postBaselineTableNames = async () =>
      (
        await legacy.query('SELECT to_regclass(name)::text AS name FROM unnest($1::text[]) AS name', [
          postBaselineTables
        ])
      ).map((row) => row.name)
    assert.deepEqual(
      await postBaselineTableNames(),
      postBaselineTables.map(() => null)
    )
    const verifyPreserved = await verifyLegacyCompatibility(legacy, hostBundle, synchronizeWithMigrations, root)
    await verifyLegacyAdoption(legacy, hostBundle, synchronizeWithMigrations)
    assert.deepEqual(await postBaselineTableNames(), postBaselineTables)
    await verifyPreserved()
    console.log('PASS legacy Entity synchronization + 38 original SQL scripts -> baseline -> apply -> verify')
  } finally {
    for (const source of sources) if (source.isInitialized) await source.destroy()
    if (admin?.isInitialized) await admin.destroy()
    if (containerId) docker('rm', '-f', containerId)
    await fs.rm(temporary, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
