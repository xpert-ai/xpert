import { randomUUID } from 'node:crypto'
import { ChatConversationThread } from './conversation-thread.entity'
import { viewFixture } from './control-view/testing/view.test-fixture'
import { readRunOwner } from './thread-run-owner'
import { ThreadRunWriterRegistry } from './thread-run-writer-registry'

const url = process.env.XPERT_PAUSE_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
jest.mock('i18next', () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }))
jest.setTimeout(30_000)

integration('process writer registration / PostgreSQL', () => {
    let f: Awaited<ReturnType<typeof viewFixture>>
    beforeEach(async () => {
        f = await viewFixture(url)
    })
    afterEach(async () => {
        jest.restoreAllMocks()
        await f?.close()
    })
    const row = (threadId: string) => f.db.manager.findOneByOrFail(ChatConversationThread, { threadId })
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

    it('keeps the new owner after an earlier committed removal finishes late', async () => {
        const threadId = await second()
        const writers = new ThreadRunWriterRegistry()
        const executionId = randomUUID()
        const writer = await f.control.prepareWriter(threadId, executionId)
        let committed: () => void
        let complete: () => void
        const afterRemoval = new Promise<void>((resolve) => (committed = resolve))
        const delay = new Promise<void>((resolve) => (complete = resolve))
        const remove = writers.transition(threadId, async (transition) => {
            await f.db.transaction(async (manager) => {
                const old = await manager.findOneOrFail(ChatConversationThread, {
                    where: { threadId },
                    lock: { mode: 'pessimistic_write' }
                })
                transition.release(old)
                old.runControl = null
                old.status = 'idle'
                await manager.save(old)
            })
            committed()
            await delay
        })
        try {
            await Promise.race([afterRemoval, remove])
            await writers.transition(threadId, (transition) =>
                f.db.transaction(async (manager) => {
                    const next = await manager.findOneOrFail(ChatConversationThread, {
                        where: { threadId },
                        lock: { mode: 'pessimistic_write' }
                    })
                    next.runControl = { executionId, state: 'running' }
                    next.status = 'busy'
                    transition.claim(next, writer)
                    await manager.save(next)
                })
            )
            complete()
            await remove
            expect(writers.writer(threadId, executionId)).toBe(writer)
            expect(readRunOwner((await row(threadId)).metadata)).toEqual(writer.binding)
        } finally {
            complete()
            await remove
            writers.clear()
        }
    })
})
