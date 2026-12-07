import { randomUUID } from 'node:crypto'
import { DataSource, QueryRunner, Repository } from 'typeorm'
import {
    COPILOT_CHECKPOINT_RETENTION_DAYS_SETTING,
    COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING
} from '@xpert-ai/contracts'
import { setDefaultTenantId } from '@xpert-ai/plugin-sdk'
import { CopilotCheckpoint } from './copilot-checkpoint.entity'
import { CopilotCheckpointRetentionService } from './retention.service'
import { buildCandidatePayloadSizesSql } from './retention.sql'

const connectionString = process.env.RETENTION_TEST_DATABASE_URL
const postgres = connectionString ? describe : describe.skip

postgres('default tenant checkpoint retention (PostgreSQL)', () => {
    const defaultTenantId = randomUUID()
    const otherTenantId = randomUUID()
    const organizationId = randomUUID()
    const database = new DataSource({ type: 'postgres', url: connectionString })
    let runner: QueryRunner
    let service: CopilotCheckpointRetentionService

    beforeAll(async () => {
        await database.initialize()
        runner = database.createQueryRunner()
        await runner.connect()
        // Connection-local fixtures shadow production table names; no persisted application data is touched.
        await runner.query(`
            CREATE TEMP TABLE tenant_setting ("tenantId" uuid, name text, value text);
            CREATE TEMP TABLE copilot_checkpoint (
                id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid, "createdAt" timestamptz,
                thread_id text, checkpoint_ns text, checkpoint_id text, parent_id text
            );
            ALTER TABLE copilot_checkpoint ADD COLUMN type text DEFAULT 'json', ADD COLUMN metadata bytea DEFAULT '{"parents":{}}', ADD COLUMN checkpoint bytea;
            CREATE TEMP TABLE copilot_checkpoint_writes (
                "tenantId" uuid, "organizationId" uuid, thread_id text, checkpoint_ns text, checkpoint_id text
            );
            ALTER TABLE copilot_checkpoint_writes ADD COLUMN "createdAt" timestamptz DEFAULT '2020-01-10', ADD COLUMN value bytea;
            CREATE TEMP TABLE chat_message (
                "tenantId" uuid, "organizationId" uuid, "deletedAt" timestamptz,
                "createdInThreadId" text, "inputCheckpoint" jsonb, "outputCheckpoint" jsonb
            );
            CREATE TEMP TABLE xpert_agent_execution ("tenantId" uuid, "organizationId" uuid, "threadId" text, status text, metadata jsonb);
            ALTER TABLE xpert_agent_execution ADD COLUMN "checkpointNs" text, ADD COLUMN "checkpointId" text;
            CREATE TEMP TABLE chat_conversation_thread ("threadId" text, "runControl" jsonb, "tenantId" text, "organizationId" text);
        `)
        service = new CopilotCheckpointRetentionService({ manager: runner.manager } as Repository<CopilotCheckpoint>)
    })

    beforeEach(async () => {
        setDefaultTenantId(defaultTenantId)
        await runner.query(`TRUNCATE pg_temp.tenant_setting, pg_temp.copilot_checkpoint,
            pg_temp.copilot_checkpoint_writes, pg_temp.chat_message, pg_temp.chat_conversation_thread, pg_temp.xpert_agent_execution`)
    })

    afterAll(async () => {
        setDefaultTenantId(null)
        await runner?.release()
        if (database.isInitialized) await database.destroy()
    })

    async function settings(tenantId: string, enabled: string, days = '20') {
        await runner.query('INSERT INTO tenant_setting VALUES ($1, $2, $3), ($1, $4, $5)', [
            tenantId,
            COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING,
            enabled,
            COPILOT_CHECKPOINT_RETENTION_DAYS_SETTING,
            days
        ])
    }

    async function checkpoint(
        tenantId: string | null,
        ageDays = 30,
        threadId = randomUUID(),
        parentId: string | null = null
    ) {
        const id = randomUUID()
        await runner.query(
            `INSERT INTO copilot_checkpoint VALUES
            ($1::uuid, $2, $3, now() - make_interval(days => $4), $5, '', $1::text, $6)`,
            [id, tenantId, organizationId, ageDays, threadId, parentId]
        )
        await runner.query(
            `INSERT INTO copilot_checkpoint (id,"tenantId","organizationId","createdAt",thread_id,checkpoint_ns,checkpoint_id)
            SELECT gen_random_uuid(), $1::uuid, $2::uuid, now(), $3, '', '~head'
            WHERE NOT EXISTS (SELECT 1 FROM copilot_checkpoint WHERE thread_id=$3 AND checkpoint_id='~head')`,
            [tenantId, organizationId, threadId]
        )
        await runner.query(`INSERT INTO copilot_checkpoint_writes VALUES ($1, $2, $3, '', $4)`, [
            tenantId,
            organizationId,
            threadId,
            id
        ])
        return { id, threadId }
    }

    it('cleans expired data across tenants using only the default policy and preserves recent data', async () => {
        await settings(defaultTenantId, 'true')
        await settings(otherTenantId, 'false', '3650')
        await checkpoint(defaultTenantId)
        await checkpoint(otherTenantId)
        await checkpoint(randomUUID())
        await checkpoint(null)
        const recent = await checkpoint(otherTenantId, 10)

        expect(await service.execute({ batchSize: 2 })).toMatchObject({
            deletedCheckpointCount: 4,
            deletedWriteCount: 4,
            batches: 2
        })
        expect(await runner.query("SELECT id FROM copilot_checkpoint WHERE checkpoint_id <> '~head'")).toEqual([
            { id: recent.id }
        ])
        expect(await runner.query('SELECT checkpoint_id FROM copilot_checkpoint_writes')).toEqual([
            { checkpoint_id: recent.id }
        ])
    })

    it.each([null, 'false'])('preserves all tenants when the default policy is %s', async (enabled) => {
        if (enabled !== null) await settings(defaultTenantId, enabled)
        await settings(otherTenantId, 'true', '1')
        const old = await checkpoint(otherTenantId, 100)
        expect(await service.execute()).toMatchObject({ deletedCheckpointCount: 0, deletedWriteCount: 0 })
        expect(await runner.query("SELECT id FROM copilot_checkpoint WHERE checkpoint_id <> '~head'")).toEqual([
            { id: old.id }
        ])
    })

    it('collects step history while retaining sealed outputs, edit inputs and run-controlled threads across tenants', async () => {
        await settings(defaultTenantId, 'true')
        const ancestor = await checkpoint(otherTenantId)
        const branch = await checkpoint(otherTenantId, 30, ancestor.threadId, ancestor.id)
        const input = await checkpoint(otherTenantId)
        const running = await checkpoint(otherTenantId)
        await checkpoint(otherTenantId)
        const outputRef = { checkpoints: [{ threadId: branch.threadId, checkpointNs: '', checkpointId: branch.id }] }
        const inputRef = { checkpoint: { threadId: input.threadId, checkpointNs: '', checkpointId: input.id } }
        await runner.query(`INSERT INTO chat_message VALUES ($1, $2, NULL, $3, $4, $5)`, [
            otherTenantId,
            organizationId,
            input.threadId,
            inputRef,
            outputRef
        ])
        await runner.query(`INSERT INTO chat_conversation_thread VALUES ($1, '{}')`, [running.threadId])

        expect(await service.execute()).toMatchObject({ deletedCheckpointCount: 2, deletedWriteCount: 2 })
        const remaining: Array<{ id: string }> = await runner.query(
            "SELECT id FROM copilot_checkpoint WHERE checkpoint_id <> '~head'"
        )
        expect(remaining.map(({ id }) => id).sort()).toEqual([branch.id, input.id, running.id].sort())
    })
    it('keeps transitive namespace parents of a recently written checkpoint and quarantines a thread with a broken reference', async () => {
        await settings(defaultTenantId, 'true', '5')
        const root = await checkpoint(otherTenantId)
        const thread = root.threadId
        const child = await checkpoint(otherTenantId, 30, thread)
        const leaf = await checkpoint(otherTenantId, 30, thread)
        const unrelated = await checkpoint(otherTenantId, 30, thread)
        for (const [ns, row] of [
            ['child', child],
            ['leaf', leaf]
        ] as const) {
            // Each namespace has a newer head so that only the dependency protects these older rows.
            await runner.query(
                `INSERT INTO copilot_checkpoint (id,"tenantId","organizationId","createdAt",thread_id,checkpoint_ns,checkpoint_id)
                VALUES (gen_random_uuid(),$1,$2,now(),$3,$4,'~head')`,
                [otherTenantId, organizationId, thread, ns]
            )
            await runner.query('UPDATE copilot_checkpoint SET checkpoint_ns=$1 WHERE id=$2', [ns, row.id])
            await runner.query('UPDATE copilot_checkpoint_writes SET checkpoint_ns=$1 WHERE checkpoint_id=$2', [
                ns,
                row.id
            ])
        }
        for (const [id, parents] of [
            [root.id, { child: child.id }],
            [child.id, { leaf: leaf.id }]
        ] as const) {
            await runner.query('UPDATE copilot_checkpoint SET metadata=$1 WHERE id=$2', [
                Buffer.from(JSON.stringify({ parents })),
                id
            ])
        }
        await runner.query('UPDATE copilot_checkpoint_writes SET "createdAt"=now() WHERE checkpoint_id=$1', [root.id])
        const broken = await checkpoint(otherTenantId)
        const sibling = await checkpoint(otherTenantId, 30, broken.threadId)
        await runner.query('UPDATE copilot_checkpoint SET metadata=$1 WHERE id=$2', [
            Buffer.from('{"parents":{"child":"missing"}}'),
            broken.id
        ])
        expect(await service.execute()).toMatchObject({ deletedCheckpointCount: 1, deletedWriteCount: 1 })
        const remaining = await runner.query(
            "SELECT checkpoint_id FROM copilot_checkpoint WHERE checkpoint_id <> '~head'"
        )
        expect(remaining.map((row) => row.checkpoint_id).sort()).toEqual(
            [root.id, child.id, leaf.id, broken.id, sibling.id].sort()
        )
        expect(
            await runner.query('SELECT 1 FROM copilot_checkpoint_writes WHERE checkpoint_id=$1', [unrelated.id])
        ).toHaveLength(0)
    })

    it('pins a failed execution input after owner cleanup, without pinning other scopes or successful runs', async () => {
        await settings(defaultTenantId, 'true')
        const failed = await checkpoint(otherTenantId),
            succeeded = await checkpoint(otherTenantId),
            foreign = await checkpoint(otherTenantId)
        for (const [row, status, tenantId] of [
            [failed, 'error', otherTenantId],
            [succeeded, 'success', otherTenantId],
            [foreign, 'error', defaultTenantId]
        ] as const) {
            await runner.query('INSERT INTO xpert_agent_execution VALUES ($1, $2, $3, $4, $5)', [
                tenantId,
                organizationId,
                row.threadId,
                status,
                { recovery: { version: 1, input: { threadId: row.threadId, checkpointNs: '', checkpointId: row.id } } }
            ])
        }
        expect(await service.execute()).toMatchObject({ deletedCheckpointCount: 2, deletedWriteCount: 2 })
        expect(await runner.query("SELECT id FROM copilot_checkpoint WHERE checkpoint_id <> '~head'")).toEqual([
            { id: failed.id }
        ])
    })

    it('recovers from a real PostgreSQL statement timeout without losing rolled-back writes', async () => {
        await settings(defaultTenantId, 'true', '5')
        for (let index = 0; index < 4; index++) await checkpoint(otherTenantId)
        await runner.query(`CREATE FUNCTION pg_temp.slow_checkpoint_delete() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN PERFORM pg_sleep(0.06); RETURN OLD; END $$;
            CREATE TRIGGER slow_checkpoint_delete BEFORE DELETE ON copilot_checkpoint
            FOR EACH ROW EXECUTE FUNCTION pg_temp.slow_checkpoint_delete()`)
        const originalQuery = runner.query.bind(runner)
        const query = jest
            .spyOn(runner, 'query')
            .mockImplementation((sql, params) =>
                originalQuery(
                    sql === "SET LOCAL statement_timeout = '10s'" ? "SET LOCAL statement_timeout = '200ms'" : sql,
                    params
                )
            )
        const rollback = runner.rollbackTransaction.bind(runner)
        const writesAfterRollback: number[] = []
        const rollbackSpy = jest.spyOn(runner, 'rollbackTransaction').mockImplementation(async () => {
            await rollback()
            const [{ count }] = await originalQuery('SELECT count(*)::int AS count FROM copilot_checkpoint_writes')
            writesAfterRollback.push(count)
        })
        try {
            expect(await service.execute({ batchSize: 4 })).toMatchObject({
                deletedCheckpointCount: 4,
                deletedWriteCount: 4,
                batches: 2,
                timeoutRetries: 1
            })
            expect(writesAfterRollback).toEqual([4])
            expect(await runner.query('SELECT 1 FROM copilot_checkpoint_writes')).toHaveLength(0)
            expect(await runner.query("SELECT 1 FROM copilot_checkpoint WHERE checkpoint_id='~head'")).toHaveLength(4)
        } finally {
            query.mockRestore()
            rollbackSpy.mockRestore()
            await runner.query(
                'DROP TRIGGER slow_checkpoint_delete ON copilot_checkpoint; DROP FUNCTION pg_temp.slow_checkpoint_delete()'
            )
        }
    })

    it('includes pending-write storage in the batch budget without counting another tenant', async () => {
        await settings(defaultTenantId, 'true', '5')
        const first = await checkpoint(otherTenantId)
        await checkpoint(otherTenantId)
        await runner.query('ALTER TABLE copilot_checkpoint_writes ALTER COLUMN value SET STORAGE EXTERNAL')
        await runner.query("UPDATE copilot_checkpoint_writes SET value=repeat('x',40*1024*1024)::bytea")
        await runner.query(
            `INSERT INTO copilot_checkpoint_writes
            ("tenantId","organizationId",thread_id,checkpoint_ns,checkpoint_id,value)
            VALUES ($1,$2,$3,'',$4,repeat('y',1024*1024)::bytea)`,
            [defaultTenantId, organizationId, first.threadId, first.id]
        )
        const [size] = await runner.query(buildCandidatePayloadSizesSql(), [[first.id]])
        expect(Number(size.payloadBytes)).toBeGreaterThanOrEqual(40 * 1024 * 1024)
        expect(Number(size.payloadBytes)).toBeLessThan(41 * 1024 * 1024)
        expect(await service.execute({ maxBatchesPerRun: 1 })).toMatchObject({
            deletedCheckpointCount: 1,
            deletedWriteCount: 1,
            batchLimitReached: true
        })
        expect(await runner.query("SELECT 1 FROM copilot_checkpoint WHERE checkpoint_id <> '~head'")).toHaveLength(1)
        expect(
            await runner.query('SELECT 1 FROM copilot_checkpoint_writes WHERE "tenantId"=$1', [defaultTenantId])
        ).toHaveLength(1)
    })
})
