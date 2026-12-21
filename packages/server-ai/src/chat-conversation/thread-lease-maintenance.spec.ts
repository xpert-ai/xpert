import { DataSource } from 'typeorm'
import { ChatConversationThread } from './conversation-thread.entity'
import { ThreadLeaseMaintenance } from './thread-lease-maintenance'

describe('thread renewal registration', () => {
    const threadId = 'thread'
    const row = () => Object.assign(new ChatConversationThread(), { threadId, metadata: {} })
    let leases: ThreadLeaseMaintenance
    beforeEach(() => {
        leases = new ThreadLeaseMaintenance(new DataSource({ type: 'postgres' }), 'owner')
    })
    afterEach(async () => {
        await leases.stop()
        jest.restoreAllMocks()
    })

    it('does not register rolled-back claims or discard ownership on a rollback', async () => {
        await expect(
            leases.transition(threadId, async (lease) => {
                lease.claim(row(), 'A')
                expect(leases.owns(threadId, 'A')).toBe(false)
                throw new Error('write failed')
            })
        ).rejects.toThrow('write failed')
        expect(leases.owns(threadId, 'A')).toBe(false)
        await leases.transition(threadId, async (lease) => lease.claim(row(), 'A'))
        await expect(
            leases.transition(threadId, async (lease) => {
                lease.release(row())
                expect(leases.owns(threadId, 'A')).toBe(true)
                throw new Error('commit failed')
            })
        ).rejects.toThrow('commit failed')
        expect(leases.owns(threadId, 'A')).toBe(true)
    })

    it.each(['A', 'B'])('keeps newer registration %s on a delayed commit callback', async (executionId) => {
        await leases.transition(threadId, async (lease) => lease.claim(row(), 'A'))
        let commit: () => void
        const pending = leases.transition(threadId, async (lease) => {
            lease.release(row())
            await new Promise<void>((resolve) => (commit = resolve))
        })
        await leases.transition(threadId, async (lease) => lease.claim(row(), executionId))
        commit()
        await pending
        expect(leases.owns(threadId, executionId)).toBe(true)
    })

    it('does not revive a delayed claim following an already committed release', async () => {
        let commit: () => void
        const pending = leases.transition(threadId, async (lease) => {
            lease.claim(row(), 'A')
            await new Promise<void>((resolve) => (commit = resolve))
        })
        await leases.transition(threadId, async (lease) => lease.release(row()))
        commit()
        await pending
        expect(leases.owns(threadId, 'A')).toBe(false)
    })
})
