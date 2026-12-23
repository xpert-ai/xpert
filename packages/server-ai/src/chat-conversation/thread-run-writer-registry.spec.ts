import { testWriter } from './testing/process-owner.fixture'
import { ChatConversationThread } from './conversation-thread.entity'
import { ThreadRunWriterRegistry } from './thread-run-writer-registry'

describe('process writer registration', () => {
    const threadId = 'thread'
    const row = () => Object.assign(new ChatConversationThread(), { threadId, metadata: {} })
    let writers: ThreadRunWriterRegistry
    beforeEach(() => {
        writers = new ThreadRunWriterRegistry()
    })
    afterEach(async () => {
        writers.clear()
        jest.restoreAllMocks()
    })

    it('does not register rolled-back claims or discard ownership on a rollback', async () => {
        await expect(
            writers.transition(threadId, async (transition) => {
                transition.claim(row(), testWriter(threadId, 'A'))
                expect(writers.writer(threadId, 'A')).toBeUndefined()
                throw new Error('write failed')
            })
        ).rejects.toThrow('write failed')
        expect(writers.writer(threadId, 'A')).toBeUndefined()
        await writers.transition(threadId, async (transition) => transition.claim(row(), testWriter(threadId, 'A')))
        await expect(
            writers.transition(threadId, async (transition) => {
                transition.release(row())
                expect(writers.writer(threadId, 'A')).toBeDefined()
                throw new Error('commit failed')
            })
        ).rejects.toThrow('commit failed')
        expect(writers.writer(threadId, 'A')).toBeDefined()
    })

    it.each(['A', 'B'])('keeps newer registration %s on a delayed commit callback', async (executionId) => {
        await writers.transition(threadId, async (transition) => transition.claim(row(), testWriter(threadId, 'A')))
        let commit: () => void
        const pending = writers.transition(threadId, async (transition) => {
            transition.release(row())
            await new Promise<void>((resolve) => (commit = resolve))
        })
        const next = testWriter(threadId, executionId)
        await writers.transition(threadId, async (transition) => transition.claim(row(), next))
        commit()
        await pending
        expect(writers.writer(threadId, executionId)).toBe(next)
    })

    it('does not revive a delayed claim following an already committed release', async () => {
        let commit: () => void
        const pending = writers.transition(threadId, async (transition) => {
            transition.claim(row(), testWriter(threadId, 'A'))
            await new Promise<void>((resolve) => (commit = resolve))
        })
        await writers.transition(threadId, async (transition) => transition.release(row()))
        commit()
        await pending
        expect(writers.writer(threadId, 'A')).toBeUndefined()
    })
})
