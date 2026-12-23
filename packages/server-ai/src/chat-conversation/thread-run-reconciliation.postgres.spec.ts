import { randomUUID } from 'node:crypto'
import { NotFoundException } from '@nestjs/common'
import { ExecutionControl } from '../execution-control/execution-control.entity'
import { viewFixture } from './control-view/testing/view.test-fixture'
import { ChatConversationThread } from './conversation-thread.entity'
import { installOwnerTables, testRegistry, testWriter } from './testing/process-owner.fixture'
import { ThreadProcessOwner } from './thread-process-owner'
import { RUN_OWNER_KEY } from './thread-run-owner'
import { ThreadRunReconciliation } from './thread-run-reconciliation'
import { ThreadRunWriterRegistry } from './thread-run-writer-registry'

const url = process.env.XPERT_PAUSE_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
jest.mock('i18next', () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }))

integration('independent Thread reconciliation scans / PostgreSQL', () => {
    let f: Awaited<ReturnType<typeof viewFixture>>
    let scans: ThreadRunReconciliation
    let observer: ThreadProcessOwner
    let writers: ThreadRunWriterRegistry
    const recover = jest.fn().mockResolvedValue(true)
    const drain = jest.fn().mockResolvedValue(undefined)
    beforeEach(async () => {
        f = await viewFixture(url)
        await installOwnerTables(f.db, false)
        observer = new ThreadProcessOwner(f.db, testRegistry())
        writers = new ThreadRunWriterRegistry()
        scans = new ThreadRunReconciliation(
            f.db.getRepository(ChatConversationThread),
            f.db,
            f.execution,
            observer,
            writers,
            recover,
            drain
        )
    })
    afterEach(async () => {
        await scans?.onModuleDestroy()
        await f?.close()
        jest.restoreAllMocks()
        jest.clearAllMocks()
    })

    it('keeps probing while a completion is pending and retries only failed claims', async () => {
        const probe = jest.spyOn(observer, 'probe').mockResolvedValue(undefined)
        let release: () => void
        const blocked = new Promise<void>((resolve) => (release = resolve))
        const first = jest.fn().mockRejectedValueOnce(new Error('rollback')).mockReturnValueOnce(blocked)
        const second = jest
            .fn()
            .mockRejectedValueOnce(new Error('rollback'))
            .mockRejectedValueOnce(new NotFoundException('missing dependency'))
            .mockResolvedValue(undefined)
        // A resumed execution can reuse both identifiers while holding a new claim.
        await expect(scans.finish(testWriter(f.threadId, f.executionId), first)).rejects.toThrow('rollback')
        await expect(scans.finish(testWriter(f.threadId, f.executionId), second)).rejects.toThrow('rollback')
        const pending = scans.reconcileRuns()
        try {
            // Let the first probe settle while the completion still owns its scan.
            await new Promise<void>((resolve) => setImmediate(resolve))
            await scans.reconcileRuns()
            expect(first).toHaveBeenCalledTimes(2)
            expect(second).toHaveBeenCalledTimes(1)
        } finally {
            release()
            await pending
        }
        await scans.reconcileRuns()
        expect(probe).toHaveBeenCalledTimes(3)
        expect(first).toHaveBeenCalledTimes(2)
        expect(second).toHaveBeenCalledTimes(3)
    })

    it.each([false, true])(
        'retires only the deleted claim even if a new writer was registered (%s)',
        async (resumed) => {
            const { threadId, executionId } = f
            const thread = await f.db.manager.findOneByOrFail(ChatConversationThread, { threadId })
            const original = testWriter(threadId, executionId)
            const replacement = testWriter(threadId, executionId)
            await writers.transition(threadId, async (transition) => transition.claim(thread, original))
            const complete = jest
                .fn()
                .mockRejectedValueOnce(new Error('rollback'))
                .mockImplementation(() => f.control.finish(threadId, executionId, 'idle'))
            await expect(scans.finish(original, complete)).rejects.toThrow('rollback')
            expect(writers.writer(threadId, executionId)).toBe(original)
            await f.db.manager.delete(ChatConversationThread, { threadId })
            if (resumed) await writers.transition(threadId, async (transition) => transition.claim(thread, replacement))
            await scans.reconcileRuns()
            await scans.reconcileRuns()
            expect(complete).toHaveBeenCalledTimes(2)
            expect(writers.writer(threadId, executionId)).toBe(resumed ? replacement : undefined)
        }
    )

    it('continues past a locked execution and revisits it after the lock is released', async () => {
        const threads = f.db.getRepository(ChatConversationThread)
        const threadId = randomUUID()
        const executionId = randomUUID()
        await threads.update(
            { threadId: f.threadId },
            {
                id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
                runControl: { state: 'settling', executionId: f.executionId }
            }
        )
        await threads.insert({
            ...f.tenant,
            threadId,
            id: '00000000-0000-4000-8000-000000000001',
            conversationId: f.conversation.id,
            status: 'busy',
            runControl: { state: 'settling', executionId }
        })
        await f.db.transaction(async (manager) => {
            await f.execution.root(manager, { ...f.tenant, threadId }, executionId)
            await f.execution.end(manager, executionId)
            await f.execution.end(manager, f.executionId)
        })
        const hold = f.db.createQueryRunner()
        await hold.connect()
        await hold.startTransaction()
        let pending: Promise<void> | undefined
        let deadline: ReturnType<typeof setTimeout>
        try {
            await hold.manager.findOneOrFail(ExecutionControl, {
                where: { executionId },
                lock: { mode: 'pessimistic_write' }
            })
            pending = scans.reconcileRuns()
            const timedOut = new Promise<boolean>((resolve) => {
                deadline = setTimeout(() => resolve(false), 3000)
            })
            expect(await Promise.race([pending.then(() => true), timedOut])).toBe(true)
            expect(drain).toHaveBeenCalledTimes(1)
            expect(drain).toHaveBeenCalledWith(expect.objectContaining({ threadId: f.threadId }))
        } finally {
            clearTimeout(deadline)
            await hold.rollbackTransaction()
            await hold.release()
            await pending
        }
        await scans.reconcileRuns()
        expect(drain).toHaveBeenCalledWith(expect.objectContaining({ threadId }))
    })

    it('passes the observed claim to recovery and excludes runs already awaiting settlement', async () => {
        const { binding } = testWriter(f.threadId, f.executionId)
        await f.db.query(
            `INSERT INTO chat_run_owner_session (id,"instanceId","bootId",state,"revokedAt")
             VALUES ($1,$2,$3,'revoked',clock_timestamp())`,
            [binding.ownerId, randomUUID(), randomUUID()]
        )
        const threads = f.db.getRepository(ChatConversationThread)
        await threads.update({ threadId: f.threadId }, { metadata: { [RUN_OWNER_KEY]: binding } })
        await scans.reconcileRuns()
        expect(recover).toHaveBeenCalledWith(f.threadId, undefined, binding)
        await threads.update(
            { threadId: f.threadId },
            { runControl: { executionId: f.executionId, state: 'settling' } }
        )
        await scans.reconcileRuns()
        expect(recover).toHaveBeenCalledTimes(1)
        expect(drain).not.toHaveBeenCalled()
        await f.db.transaction((manager) => f.execution.end(manager, f.executionId))
        await scans.reconcileRuns()
        expect(drain).toHaveBeenCalledWith(expect.objectContaining({ threadId: f.threadId }))
        expect(recover).toHaveBeenCalledTimes(1)
    })
})
