import type { BootObservation } from '@xpert-ai/server-core'
import { getConfig } from '@xpert-ai/server-config'
import { randomUUID } from 'node:crypto'
import { defer, lastValueFrom } from 'rxjs'
import { ExecutionCancelledError } from '../execution-control/execution-cancelled.error'
import { mcpTestDatabase } from '../mcp-publication/testing/database'
import { installOwnerTables, testRegistry, testWriter } from './testing/process-owner.fixture'
import { ThreadProcessOwner } from './thread-process-owner'
import { agentEventSource, executeAgent } from './thread-run-context'
import { RUN_OWNER_KEY } from './thread-run-owner'
import { guardProducerWrite, withRunWriter } from './thread-run-writer'

const url = process.env.XPERT_PAUSE_TEST_DATABASE_URL
const integration = url ? describe : describe.skip

// Keep these checks independent of the Agent, SSE and recovery services that consume the guards.
integration('Thread ownership boundaries / PostgreSQL', () => {
    let fixture: Awaited<ReturnType<typeof mcpTestDatabase>>
    const writer = testWriter(randomUUID(), randomUUID())
    const ownerId = writer.binding.ownerId
    const bootId = randomUUID()

    beforeEach(async () => {
        fixture = await mcpTestDatabase(url)
        const { db } = fixture
        await db.query(`CREATE TABLE chat_conversation_thread (
            id uuid PRIMARY KEY, "threadId" text UNIQUE, "tenantId" uuid, "organizationId" uuid,
            metadata jsonb, "runControl" jsonb
        )`)
        await installOwnerTables(db, false)
        await db.query('INSERT INTO chat_run_owner_session (id,"instanceId","bootId") VALUES ($1,$2,$3)', [
            ownerId,
            'producer',
            bootId
        ])
    })
    afterEach(async () => {
        jest.restoreAllMocks()
        await fixture?.close()
    })

    const session = async () =>
        (
            await fixture.db.query(
                'SELECT state, revision, "suspectSince", "lastMissAt" FROM chat_run_owner_session WHERE id=$1',
                [ownerId]
            )
        )[0]

    // Script heartbeat observations and use real PostgreSQL transactions for competing state changes.
    function observer(self: BootObservation['status'] = 'matching', target: BootObservation['status'] = 'missing') {
        const registry = testRegistry()
        registry.observeBoots = async (expected) =>
            expected.map(({ instanceId, bootId: id }) => ({
                instanceId,
                bootId: id,
                status: id === bootId ? target : self
            }))
        return { registry, process: new ThreadProcessOwner(fixture.db, registry) }
    }

    async function prepareOverdueSession() {
        const healthy = observer().process
        await healthy.probe()
        expect(await session()).toMatchObject({ state: 'suspect', suspectSince: expect.any(Date) })
        const grace = Math.max(45, getConfig().threadOwnerGraceSeconds ?? 120)
        await fixture.db.query(
            `UPDATE chat_run_owner_session SET "suspectSince"=clock_timestamp()-$2::int*interval '1 second',
             "lastMissAt"=clock_timestamp()-interval '15 seconds' WHERE id=$1`,
            [ownerId, grace + 1]
        )
        return healthy
    }

    it('preserves confirmed misses across repeated scans by invalid observers', async () => {
        const healthy = await prepareOverdueSession()
        const before = await session()
        const stale = observer('replaced').process
        const expired = observer()
        expired.registry.isLeaseValid = () => false
        for (const peer of [
            stale,
            stale,
            stale,
            expired.process,
            observer('unknown').process,
            observer('missing').process
        ]) {
            await peer.probe()
            expect(await session()).toEqual(before)
        }
        await Promise.all([healthy.probe(), observer().process.probe()])
        expect(await session()).toMatchObject({ state: 'revoked', revision: String(Number(before.revision) + 1) })
    })

    it('preserves evidence if the observer is replaced during the final confirmation', async () => {
        await prepareOverdueSession()
        const before = await session()
        const peer = observer()
        const first = peer.registry.observeBoots
        const read = jest
            .spyOn(peer.registry, 'observeBoots')
            .mockImplementationOnce(first)
            .mockImplementationOnce(observer('replaced').registry.observeBoots)
        await peer.process.probe()
        expect(read).toHaveBeenCalledTimes(2)
        expect(await session()).toEqual(before)
    })

    it('discards a reset if the local lease expires while entering the transaction', async () => {
        await prepareOverdueSession()
        const before = await session()
        const peer = observer('matching', 'unknown')
        // The observer is valid when reading the batch, then loses its lease before the SQL update.
        jest.spyOn(peer.registry, 'isLeaseValid').mockReturnValueOnce(true).mockReturnValue(false)
        await peer.process.probe()
        expect(await session()).toEqual(before)
    })

    it('breaks the sequence when a valid observer cannot confirm the target', async () => {
        await prepareOverdueSession()
        await observer('matching', 'unknown').process.probe()
        expect(await session()).toMatchObject({ state: 'suspect', suspectSince: null, lastMissAt: null })
        await observer().process.probe()
        expect(await session()).toMatchObject({ state: 'suspect', suspectSince: expect.any(Date) })
        await observer('matching', 'matching').process.probe()
        expect((await session()).state).toBe('active')
    })

    async function prepareAttachedThreads() {
        const { db } = fixture
        const tenant = randomUUID()
        const other = testWriter(randomUUID(), randomUUID())
        const child = randomUUID()
        const root = writer.binding.executionId
        await db.query('INSERT INTO chat_run_owner_session (id,"instanceId","bootId") VALUES ($1,$2,$3)', [
            other.binding.ownerId,
            'other-producer',
            randomUUID()
        ])
        await db.query(`CREATE TABLE execution_control (
            "executionId" uuid PRIMARY KEY, "rootExecutionId" uuid, "threadId" text, "tenantId" uuid,
            "organizationId" uuid, "terminationCause" text, ownership jsonb
        )`)
        for (const current of [writer, other]) {
            await db.query(
                `INSERT INTO chat_conversation_thread (id,"threadId","tenantId","runControl",metadata)
                 VALUES ($1,$2,$3,$4,$5)`,
                [
                    randomUUID(),
                    current.threadId,
                    tenant,
                    { state: 'running', executionId: current.binding.executionId },
                    { [RUN_OWNER_KEY]: current.binding }
                ]
            )
        }
        const register = (executionId: string, rootId: string, policy: string) =>
            db.query(
                `INSERT INTO execution_control ("executionId","rootExecutionId","threadId","tenantId",ownership)
                 VALUES ($1,$2,$3,$4,$5)`,
                [executionId, rootId, writer.threadId, tenant, { policy }]
            )
        await register(root, root, 'attached')
        await register(child, root, 'attached')
        return { root, child, other, register }
    }

    it.each(['observable', 'iterator'])(
        'rejects a deferred %s borrowing a live claim from its reader',
        async (kind) => {
            const { db } = fixture
            const { root } = await prepareAttachedThreads()
            await db.query('CREATE TABLE chat_message (content text)')
            // Read the ambient writer inside the transaction, exactly where a borrowed claim would authorize a write.
            const write = (content: string) =>
                db.transaction(async (manager) => {
                    await guardProducerWrite(manager, root, undefined, writer.threadId)
                    await manager.query('INSERT INTO chat_message (content) VALUES ($1)', [content])
                })
            const output = await executeAgent(undefined, writer.threadId, root, async () =>
                defer(() => write('observable'))
            )
            const open = agentEventSource(undefined, async function* () {
                yield await write('iterator')
            })
            await withRunWriter(writer, async () => {
                const result = kind === 'observable' ? lastValueFrom(output) : open().next()
                await expect(result).rejects.toBeInstanceOf(ExecutionCancelledError)
                // The same owner must still be able to commit after the rejected producer has unwound.
                await write('reader')
            })
            expect(await db.query('SELECT content FROM chat_message')).toEqual([{ content: 'reader' }])
        }
    )

    it('confines attached children to the root Thread and rolls back a mismatched write', async () => {
        const { db } = fixture
        const { root, child, other, register } = await prepareAttachedThreads()
        const guard = (executionId: string, threadId?: string) =>
            db.transaction((manager) => guardProducerWrite(manager, executionId, writer, threadId))
        await guard(root, writer.threadId)
        await guard(child, writer.threadId)
        await guard(child)
        await expect(guard(root, other.threadId)).rejects.toBeInstanceOf(ExecutionCancelledError)
        await expect(
            db.transaction(async (manager) => {
                await manager.query(`UPDATE chat_conversation_thread SET "runControl"=NULL WHERE "threadId"=$1`, [
                    other.threadId
                ])
                await guardProducerWrite(manager, child, writer, other.threadId)
            })
        ).rejects.toBeInstanceOf(ExecutionCancelledError)
        const [row] = await db.query('SELECT "runControl" FROM chat_conversation_thread WHERE "threadId"=$1', [
            other.threadId
        ])
        expect(row.runControl.executionId).toBe(other.binding.executionId)
        for (const policy of ['detached', 'shared']) {
            const independent = randomUUID()
            await register(independent, independent, policy)
            await guard(independent, other.threadId)
        }
    })
})
