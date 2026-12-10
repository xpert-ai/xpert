// Applications share migration history without handing unregistered SQL tables back to TypeORM.
const assert = require('node:assert/strict')
const { EntitySchema } = require('typeorm')

async function verifyDatabaseSuperset(admin, connect, migrate) {
  const database = 'schema_superset'
  await admin.query(`CREATE DATABASE ${database}`)
  const shared = (upgraded = false) =>
    new EntitySchema({
      name: 'SharedRecord',
      tableName: 'shared_record',
      columns: {
        id: { type: Number, primary: true },
        ...(upgraded ? { label: { type: String, default: 'base-upgrade' } } : {})
      }
    })
  const sqlOwned = (name, tableName) =>
    new EntitySchema({
      name,
      tableName,
      columns: {
        id: { type: Number, primary: true },
        must_not_be_synced: { type: String, nullable: true }
      }
    })
  const sharedSql = sqlOwned('SharedSql', 'shared_sql')
  const extensionSql = sqlOwned('ExtensionSql', 'extension_sql')
  const extensionOrdinary = new EntitySchema({
    name: 'ExtensionOrdinary',
    tableName: 'extension_ordinary',
    columns: {
      id: { type: Number, primary: true },
      sharedId: { type: Number },
      payload: { type: 'jsonb' }
    },
    foreignKeys: [{ target: 'SharedRecord', columnNames: ['sharedId'], referencedColumnNames: ['id'] }]
  })
  const constraintCheck = (table, constraint) =>
    `SELECT '${constraint}' AS missing WHERE NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conrelid='${table}'::regclass AND conname='${constraint}')`
  const sharedCheck = constraintCheck('shared_sql', 'shared_positive')
  const extensionCheck = constraintCheck('extension_sql', 'extension_positive')
  const baseBundle = {
    managedTables: ['shared_sql'],
    migrations: [
      {
        id: 'shared-base',
        name: 'SharedBase1792454400000',
        phase: 'before-sync',
        baseline: true,
        sql: `CREATE TABLE shared_sql(id integer PRIMARY KEY, CONSTRAINT shared_positive CHECK(id>0));
        INSERT INTO shared_sql VALUES(1)`,
        check: sharedCheck
      }
    ],
    checks: [sharedCheck]
  }
  const extendedBundle = {
    managedTables: [...baseBundle.managedTables, 'extension_sql', 'extension_journal'],
    migrations: [
      ...baseBundle.migrations,
      {
        id: 'extension-base',
        name: 'ExtensionBase1792454401000',
        phase: 'after-sync',
        baseline: false,
        sql: `CREATE TABLE extension_sql(
          id integer PRIMARY KEY, shared_id integer NOT NULL REFERENCES shared_record(id),
          payload jsonb NOT NULL, CONSTRAINT extension_positive CHECK(id>0));
        CREATE INDEX extension_payload ON extension_sql USING gin(payload);
        CREATE TABLE extension_journal(id integer PRIMARY KEY, event text NOT NULL);
        INSERT INTO extension_journal VALUES(1,'installed')`,
        check: extensionCheck
      }
    ],
    checks: [...baseBundle.checks, extensionCheck]
  }
  const extended = await connect([shared(), sharedSql, extensionSql, extensionOrdinary], database)
  await migrate(extended, extendedBundle)
  await extended.query(`INSERT INTO shared_record VALUES(1);
    INSERT INTO extension_sql VALUES(7,1,'{"retained":true}');
    INSERT INTO extension_ordinary VALUES(9,1,'{"retained":true}')`)
  const originalNames = extendedBundle.migrations.map(({ name }) => name)
  const extensionTables = ['extension_sql', 'extension_journal', 'extension_ordinary']
  const snapshot = async () => ({
    rows: await Promise.all(extensionTables.map((table) => extended.query(`SELECT * FROM ${table} ORDER BY id`))),
    columns: await extended.query(
      `SELECT table_name,column_name,data_type,is_nullable,column_default
      FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=ANY($1::text[])
      ORDER BY table_name,ordinal_position`,
      [extensionTables]
    ),
    constraints: await extended.query(
      `SELECT t.relname,c.conname,pg_get_constraintdef(c.oid) AS definition
      FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname=current_schema() AND t.relname=ANY($1::text[]) ORDER BY t.relname,c.conname`,
      [extensionTables]
    ),
    indexes: await extended.query(
      `SELECT tablename,indexname,indexdef FROM pg_indexes
      WHERE schemaname=current_schema() AND tablename=ANY($1::text[]) ORDER BY tablename,indexname`,
      [extensionTables]
    ),
    history: await extended.query('SELECT * FROM xpert_schema_migrations WHERE name=ANY($1::text[]) ORDER BY name', [
      originalNames
    ]),
    checksums: await extended.query(
      'SELECT * FROM xpert_schema_migration_checksums WHERE name=ANY($1::text[]) ORDER BY name',
      [originalNames]
    )
  })
  const before = await snapshot()
  const base = await connect([shared(), sharedSql], database)
  // The extensions include a SQL-owned entity, a SQL-only journal and an ordinary entity;
  // none are loaded by the base application, and no table-name allowlist is supplied.
  for (const action of ['apply', 'apply', 'verify', 'baseline']) {
    await migrate(base, baseBundle, action)
    assert.deepEqual(await snapshot(), before)
  }

  const upgrade = {
    id: 'shared-upgrade',
    name: 'SharedUpgrade1792454402000',
    phase: 'after-sync',
    baseline: false,
    sql: 'ALTER TABLE shared_sql ADD COLUMN upgraded boolean NOT NULL DEFAULT false',
    check: `SELECT 'shared-upgrade' AS missing WHERE NOT EXISTS (
      SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
      AND table_name='shared_sql' AND column_name='upgraded')`
  }
  const upgradedBaseBundle = {
    ...baseBundle,
    migrations: [...baseBundle.migrations, upgrade],
    checks: [...baseBundle.checks, upgrade.check]
  }
  const upgradedBase = await connect([shared(true), sharedSql], database)
  await assert.rejects(() => migrate(upgradedBase, upgradedBaseBundle, 'verify'), /MIGRATIONS_PENDING/)
  await migrate(upgradedBase, upgradedBaseBundle)
  await migrate(upgradedBase, upgradedBaseBundle, 'verify')
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual(await base.query('SELECT * FROM shared_record'), [{ id: 1, label: 'base-upgrade' }])
  assert.deepEqual(await base.query('SELECT * FROM shared_sql'), [{ id: 1, upgraded: false }])

  const upgradedExtendedBundle = {
    ...extendedBundle,
    migrations: [...extendedBundle.migrations, upgrade],
    checks: [...extendedBundle.checks, upgrade.check]
  }
  const resumedExtended = await connect([shared(true), sharedSql, extensionSql, extensionOrdinary], database)
  for (const action of ['apply', 'apply', 'verify']) {
    await migrate(resumedExtended, upgradedExtendedBundle, action)
    assert.deepEqual(await snapshot(), before)
  }
  const allHistory = await extended.query('SELECT * FROM xpert_schema_migrations ORDER BY name')
  const allChecksums = await extended.query('SELECT * FROM xpert_schema_migration_checksums ORDER BY name')
  assert.equal(allHistory.length, upgradedExtendedBundle.migrations.length)
  assert.equal(allChecksums.length, upgradedExtendedBundle.migrations.length)
  console.log(
    'PASS extended application -> base upgrade -> extended application preserves extension tables, rows, constraints, indexes and migration history'
  )

  for (const action of ['apply', 'verify', 'baseline']) {
    // Loaded SQL entities must remain explicitly SQL-owned even with synchronization disabled.
    await assert.rejects(
      () => migrate(upgradedBase, { ...upgradedBaseBundle, managedTables: [] }, action),
      /SQL_TABLE_OWNERSHIP_REMOVED/
    )
    await assert.rejects(() => migrate(resumedExtended, upgradedBaseBundle, action), /SQL_TABLE_OWNERSHIP_REMOVED/)
    const metadata = resumedExtended.getMetadata('ExtensionSql')
    metadata.synchronize = false
    try {
      await assert.rejects(() => migrate(resumedExtended, upgradedBaseBundle, action), /SQL_TABLE_OWNERSHIP_REMOVED/)
      assert.equal(metadata.synchronize, false)
    } finally {
      metadata.synchronize = true
    }
  }
  const editedSharedMigration = {
    ...upgradedBaseBundle,
    migrations: upgradedBaseBundle.migrations.map((migration, index) =>
      index ? migration : { ...migration, sql: `${migration.sql}; SELECT 1` }
    )
  }
  for (const action of ['apply', 'verify', 'baseline']) {
    await assert.rejects(() => migrate(upgradedBase, editedSharedMigration, action), /MIGRATION_CHECKSUM_MISMATCH/)
  }
  await extended.query('ALTER TABLE extension_sql DROP CONSTRAINT extension_positive')
  await migrate(upgradedBase, upgradedBaseBundle, 'verify')
  await assert.rejects(
    () => migrate(resumedExtended, upgradedExtendedBundle, 'verify'),
    /SCHEMA_VERIFICATION_FAILED: extension_positive/
  )
  await extended.query('ALTER TABLE extension_sql ADD CONSTRAINT extension_positive CHECK(id>0)')
  await migrate(resumedExtended, upgradedExtendedBundle, 'verify')
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual(await extended.query('SELECT * FROM xpert_schema_migrations ORDER BY name'), allHistory)
  assert.deepEqual(await extended.query('SELECT * FROM xpert_schema_migration_checksums ORDER BY name'), allChecksums)
  assert.ok(base.entityMetadatas.every(({ synchronize }) => synchronize))
  assert.ok(resumedExtended.entityMetadatas.every(({ synchronize }) => synchronize))
  console.log('PASS loaded SQL ownership, shared checksums and application-scoped schema checks remain enforced')
}

module.exports = { verifyDatabaseSuperset }
