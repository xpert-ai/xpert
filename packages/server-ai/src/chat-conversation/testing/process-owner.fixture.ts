import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { InstanceRegistryService } from '@xpert-ai/server-core'
import type { DataSource } from 'typeorm'
import { processOwnerSchema } from '../../execution-control/control-admission'
import type { RunWriter } from '../thread-run-writer'

/** PostgreSQL-only suites model healthy API boots. Redis evidence is tested separately. */
export function testRegistry() {
    const registry = new InstanceRegistryService({ hGetAll: async () => ({}), eval: async () => null })
    registry.isLeaseValid = () => true
    registry.observeBoots = async (expected) =>
        expected.map(({ instanceId, bootId }) => ({ instanceId, bootId, status: 'matching' }))
    return registry
}

export async function installOwnerTables(db: DataSource, snapshots = true) {
    const migration = '20261223000100-thread-process-owner.sql'
    const sql = (file: string) => readFileSync(join(__dirname, '../migrations', file), 'utf8')
    await db.query(sql(migration))
    expect(await db.query(sql('checks/' + migration))).toEqual([])
    if (snapshots)
        await db.query(
            readFileSync(
                join(
                    __dirname,
                    '../../shared/stream/display-snapshot/migrations/20261025010000-run-display-snapshot.sql'
                ),
                'utf8'
            )
        )
}

export async function revokeOwner(db: DataSource, ownerId: string) {
    await db.query(
        `UPDATE chat_run_owner_session SET state='revoked', "revokedAt"=clock_timestamp(), reason='missing', revision=revision+1 WHERE id=$1`,
        [ownerId]
    )
}

export function testWriter(threadId: string, executionId: string): RunWriter {
    return {
        threadId,
        binding: { version: 2, executionId, claimId: randomUUID(), ownerId: randomUUID() },
        live: () => true,
        reconfirm: async () => {}
    }
}

export function unitOwner() {
    const id = randomUUID()
    let state = 'active'
    return {
        revoke: () => {
            state = 'revoked'
        },
        query(sql: string) {
            if (sql.startsWith('SELECT state FROM chat_run_owner_session')) return [{ state }]
            if (
                sql.includes('INSERT INTO chat_run_owner_session') ||
                sql.startsWith('SELECT id FROM chat_run_owner_session')
            )
                return [{ id }]
            if (sql.includes('FROM chat_run_display_snapshot')) return []
            return undefined
        },
        columns: processOwnerSchema.flatMap(({ table, columns }) =>
            columns.map((column) => ({ table_name: table, column_name: column }))
        )
    }
}
