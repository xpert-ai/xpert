import { Logger } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { ChatConversationThread } from './conversation-thread.entity'
import { viewFixture } from './control-view/testing/view.test-fixture'
import { readRunLease, RUN_LEASE_KEY, RUN_LEASE_MS } from './thread-run-lease'
import { ThreadLeaseMaintenance, THREAD_MAINTENANCE_MS } from './thread-lease-maintenance'
import { ThreadMaintenanceScan } from './thread-maintenance-scan'
import { ThreadRunControlService } from './thread-run-control.service'
import { setTimeout as wait } from 'node:timers/promises'

const url = process.env.XPERT_PAUSE_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
jest.mock('i18next', () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }))
jest.setTimeout(30_000)

integration('thread renewal isolation / PostgreSQL', () => {
    let f: Awaited<ReturnType<typeof viewFixture>>
    beforeEach(async () => {
        f = await viewFixture(url)
    })
    afterEach(async () => {
        jest.restoreAllMocks()
        await f?.close()
    })
    const row = (threadId: string) => f.db.manager.findOneByOrFail(ChatConversationThread, { threadId })
    const expiry = async (threadId: string) => Date.parse(readRunLease((await row(threadId)).metadata)!.expiresAt)
    const second = async (owner = f.control) => {
        const threadId = randomUUID()
        const executionId = randomUUID()
        await f.db.manager.insert(ChatConversationThread, {
            ...f.tenant,
            threadId,
            conversationId: f.conversation.id,
            status: 'idle',
            metadata: { title: 'untouched' }
        })
        await owner.start(threadId, executionId)
        return threadId
    }

    // Opt in to a wall-clock check of the actual timer and the PostgreSQL expiry scan.
    const endurance = process.env.XPERT_LEASE_ENDURANCE === '1' ? it : it.skip
    endurance(
        'keeps the live owner for more than three lease periods and fences a stopped peer',
        async () => {
            const peer = new ThreadRunControlService(f.db.getRepository(ChatConversationThread), f.db, f.execution)
            const other = await second(peer)
            const stoppedId = (await row(other)).runControl.executionId
            const first = await expiry(f.threadId)
            const started = Date.now()
            f.control.onModuleInit()
            peer.onModuleInit()
            try {
                await wait(20_000)
                await peer.onModuleDestroy()
                const last = await expiry(other)
                expect(last).toBeGreaterThan(first)
                for (let sample = 1; sample <= 13; sample++) {
                    await wait(20_000)
                    expect(await expiry(f.threadId)).toBeGreaterThan(Date.now() + 45_000)
                    expect((await row(f.threadId)).status).toBe('busy')
                    if (Date.now() < last) expect(await expiry(other)).toBe(last)
                }
                expect(Date.now() - started).toBeGreaterThan(3 * RUN_LEASE_MS)
                expect((await row(other)).status).toBe('error')
                await expect(f.execution.admit(stoppedId, 'late-work')).rejects.toThrow()
                await expect(peer.start(other, stoppedId)).rejects.toThrow()
                expect((await row(other)).status).toBe('error')
            } finally {
                await Promise.all([peer.onModuleDestroy(), f.control.onModuleDestroy()])
            }
        },
        320_000
    )

    it('keeps the new owner after an earlier committed removal finishes late', async () => {
        const threadId = await second()
        const leases = new ThreadLeaseMaintenance(f.db, 'test-owner')
        const executionId = randomUUID()
        let committed: () => void
        let complete: () => void
        const afterRemoval = new Promise<void>((resolve) => (committed = resolve))
        const delay = new Promise<void>((resolve) => (complete = resolve))
        const remove = leases.transition(threadId, async (lease) => {
            await f.db.transaction(async (manager) => {
                const old = await manager.findOneOrFail(ChatConversationThread, {
                    where: { threadId },
                    lock: { mode: 'pessimistic_write' }
                })
                lease.release(old)
                old.runControl = null
                old.status = 'idle'
                await manager.save(old)
            })
            committed()
            await delay
        })
        try {
            await Promise.race([afterRemoval, remove])
            await leases.transition(threadId, (lease) =>
                f.db.transaction(async (manager) => {
                    const next = await manager.findOneOrFail(ChatConversationThread, {
                        where: { threadId },
                        lock: { mode: 'pessimistic_write' }
                    })
                    next.runControl = { executionId, state: 'running' }
                    next.status = 'busy'
                    lease.claim(next, executionId)
                    await manager.save(next)
                })
            )
            complete()
            await remove
            expect(leases.owns(threadId, executionId)).toBe(true)
            const time = Date.now() + THREAD_MAINTENANCE_MS
            jest.spyOn(Date, 'now').mockReturnValue(time)
            await leases.renew()
            expect(await expiry(threadId)).toBe(time + RUN_LEASE_MS)
        } finally {
            complete()
            await remove
            await leases.stop()
        }
    })

    it('reports overdue registration, urgent slack and application clock skew without raw ids', async () => {
        const warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        const issuedAt = (await expiry(f.threadId)) - RUN_LEASE_MS
        jest.spyOn(Date, 'now').mockReturnValue(issuedAt + 65_000)
        await f.control.maintainLeases(issuedAt + THREAD_MAINTENANCE_MS)
        expect(warnings).toHaveBeenCalledWith(
            expect.objectContaining({
                event: 'thread.lease.delayed',
                urgent: true,
                remainingMs: 25_000,
                delayMs: 50_000,
                lastIssuedAt: issuedAt,
                executionKey: expect.stringMatching(/^[a-f0-9]{16}$/)
            })
        )
        expect(warnings).toHaveBeenCalledWith(expect.objectContaining({ event: 'thread.lease.clock_skew' }))
        expect(JSON.stringify(warnings.mock.calls)).not.toContain(f.threadId)
        expect(JSON.stringify(warnings.mock.calls)).not.toContain(f.executionId)
        expect(await expiry(f.threadId)).toBe(Date.now() + RUN_LEASE_MS)
    })

    it('keeps healthy threads renewed while one row is held, and retries it after unlock', async () => {
        const other = await second()
        const warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        const before = await expiry(f.threadId)
        const time = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + THREAD_MAINTENANCE_MS)
        const transaction = f.db.createQueryRunner()
        await transaction.connect()
        await transaction.startTransaction()
        try {
            await transaction.manager.findOneOrFail(ChatConversationThread, {
                where: { threadId: f.threadId },
                lock: { mode: 'pessimistic_write' }
            })
            await f.control.maintainLeases()
            expect(await expiry(other)).toEqual(Date.now() + RUN_LEASE_MS)
            expect((await row(other)).metadata.title).toBe('untouched')
            expect(await expiry(f.threadId)).toBe(before)
            expect(warnings).toHaveBeenCalledWith(expect.objectContaining({ reason: 'lock_busy' }))
            expect(JSON.stringify(warnings.mock.calls)).not.toContain(f.threadId)
            expect(JSON.stringify(warnings.mock.calls)).not.toContain(f.executionId)
        } finally {
            await transaction.rollbackTransaction()
            await transaction.release()
        }
        time.mockReturnValue(Date.now() + THREAD_MAINTENANCE_MS)
        await f.control.maintainLeases()
        expect(await expiry(f.threadId)).toEqual(Date.now() + RUN_LEASE_MS)
    })

    it('renews over three lease periods while one scan is stalled, without reentering that scan', async () => {
        let unlock: () => void
        const scan = jest
            .spyOn(ThreadMaintenanceScan.prototype, 'run')
            .mockImplementationOnce(() => new Promise<void>((resolve) => (unlock = resolve)))
        const now = Date.now() + THREAD_MAINTENANCE_MS
        const time = jest.spyOn(Date, 'now').mockReturnValue(now)
        const stalled = f.control.maintainLeases()
        try {
            // Wait for the initial independent renewal to commit.
            for (let i = 0; i < 50 && (await expiry(f.threadId)) < now + RUN_LEASE_MS; i++)
                await new Promise((resolve) => setTimeout(resolve, 10))
            for (let step = 1; step <= 20; step++) {
                time.mockReturnValue(now + step * THREAD_MAINTENANCE_MS)
                await f.control.maintainLeases()
                expect(await expiry(f.threadId)).toBe(Date.now() + RUN_LEASE_MS)
            }
            expect(scan.mock.calls.length).toBe(22)
        } finally {
            unlock()
            await stalled
        }
    })

    it('does not take a lease back from another owner or extend an already expired one', async () => {
        const other = await second()
        const previous = await row(f.threadId)
        const metadata = {
            [RUN_LEASE_KEY]: { ...readRunLease(previous.metadata), owner: 'another' }
        }
        await f.db.manager.update(ChatConversationThread, { threadId: f.threadId }, { metadata })
        await f.control.maintainLeases()
        expect((await row(f.threadId)).metadata).toEqual(metadata)
        expect(f.control.displaySnapshotOwner(f.threadId, f.executionId)).toBeUndefined()
        const current = readRunLease((await row(other)).metadata)!
        await f.db.manager.update(
            ChatConversationThread,
            { threadId: other },
            {
                metadata: { [RUN_LEASE_KEY]: { ...current, expiresAt: new Date(0).toISOString() } }
            }
        )
        await f.control.maintainLeases()
        expect((await row(other)).status).toBe('error')
    })
})
