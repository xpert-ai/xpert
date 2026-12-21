import { firstValueFrom } from 'rxjs'
import type { ThreadActivitySnapshot } from '@xpert-ai/contracts'
import { threadActivityStream } from './thread-activity-stream'

const snapshot: ThreadActivitySnapshot = {
    version: 1,
    threadId: 'thread',
    cards: [],
    runs: [
        {
            id: 'short-run',
            status: 'success',
            createdAt: '2026-10-06T00:00:00Z',
            updatedAt: '2026-10-06T00:00:01Z',
            messageRevision: '1'
        }
    ]
}
describe('durable thread discovery', () => {
    afterEach(() => jest.useRealTimers())
    it('includes already completed runs on both initial subscription and reconnect', async () => {
        const read = jest.fn().mockResolvedValue(snapshot)
        const first = await firstValueFrom(threadActivityStream(read))
        const recovered = await firstValueFrom(threadActivityStream(read))
        expect(first.type).toBe('thread.snapshot')
        expect(recovered).toEqual(first)
        expect(first.data.runs[0]).toMatchObject({ status: 'success' })
    })
    it('keeps observing after completion and rechecks authorization without overlapping reads', async () => {
        jest.useFakeTimers()
        const read = jest
            .fn()
            .mockResolvedValueOnce(snapshot)
            .mockResolvedValueOnce(snapshot)
            .mockRejectedValueOnce(new Error('access revoked'))
        const next = jest.fn(),
            error = jest.fn()
        const subscription = threadActivityStream(read, 10).subscribe({ next, error })
        await jest.advanceTimersByTimeAsync(25)
        expect(next).toHaveBeenCalledTimes(1)
        expect(read).toHaveBeenCalledTimes(3)
        expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: 'access revoked' }))
        subscription.unsubscribe()
    })
    it('discards a late snapshot after closing the subscription', async () => {
        let resolve: (value: ThreadActivitySnapshot) => void
        const read = () =>
            new Promise<ThreadActivitySnapshot>((done) => {
                resolve = done
            })
        const next = jest.fn()
        const subscription = threadActivityStream(read).subscribe(next)
        subscription.unsubscribe()
        resolve(snapshot)
        await Promise.resolve()
        expect(next).not.toHaveBeenCalled()
    })
})

describe('opt-in thread index', () => {
    afterEach(() => jest.useRealTimers())
    it('sends one avatar, references stable slots, removes stale jobs and resets after reconnect', async () => {
        jest.useFakeTimers()
        const url = 'data:image/png;base64,' + 'a'.repeat(10000)
        const jobs = Array.from({ length: 1000 }, (_, i) => ({
            id: 'job-' + i,
            title: '施工配图',
            threadId: 'thread-' + i,
            conversationId: 'dest-' + i,
            attempt: 1,
            status: 'running',
            createdAt: '1',
            updatedAt: '1',
            transcriptVersion: 1,
            avatar: { url }
        }))
        const initial = { ...snapshot, backgroundTasks: jobs }
        const changed = { ...initial, backgroundTasks: jobs.slice(0, -1) }
        changed.backgroundTasks[9] = { ...jobs[9], status: 'success', transcriptVersion: 2 }
        const empty = { ...snapshot, backgroundTasks: [] }
        const read = jest
            .fn()
            .mockResolvedValueOnce(initial)
            .mockResolvedValueOnce(changed)
            .mockResolvedValueOnce(changed)
            .mockResolvedValue(empty)
        const next = jest.fn()
        const sub = threadActivityStream(read, 10, true).subscribe(next)
        await jest.advanceTimersByTimeAsync(35)
        sub.unsubscribe()
        expect(next).toHaveBeenCalledTimes(3)
        const [a, b, c] = next.mock.calls.map(([event]) => event)
        expect(a.type).toBe('thread.index')
        expect(a.data.avatars).toEqual([{ url }])
        expect(a.data.backgroundTasks[9].avatar).toBe(0)
        expect(b.data.baseId).toBe(a.id)
        expect(b.data.runs).toEqual([0])
        expect(b.data.backgroundTasks).toHaveLength(999)
        expect(b.data.backgroundTasks[8]).toBe(8)
        expect(b.data.backgroundTasks[9]).toMatchObject({ id: 'job-9', status: 'success' })
        expect(JSON.stringify(b.data).length).toBeLessThan(6000)
        expect(c.data.avatars).toEqual([])
        expect(c.data.backgroundTasks).toEqual([])
        const recovered = await firstValueFrom(threadActivityStream(async () => changed, 10, true))
        expect(recovered.id).toBe(b.id)
        expect(recovered.data).not.toHaveProperty('baseId')
        expect(recovered.data).toMatchObject({ avatars: [{ url }] })
        const legacy = await firstValueFrom(threadActivityStream(async () => initial))
        expect(legacy.type).toBe('thread.snapshot')
        expect(legacy.data).toBe(initial)
    })
})
