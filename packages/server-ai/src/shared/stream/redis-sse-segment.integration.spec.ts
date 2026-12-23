import { randomUUID } from 'node:crypto'
import { createClient } from 'redis'
import {
    APPEND_EVENT_SCRIPT,
    OPEN_SEGMENT_SCRIPT,
    producerKey,
    runStreamKey,
    SEAL_REPLY_SCRIPT
} from './redis-sse-segment'

const url = process.env.XPERT_CONTROL_TEST_REDIS_URL
const integration = url ? describe : describe.skip

integration('reply segment handoff / Redis', () => {
    const redis = createClient({ url })
    const peer = redis.duplicate()
    const thread = randomUUID()
    const run = randomUUID()
    const keys = [runStreamKey(thread, run), `ai:sse:segment:thread:${thread}:run:${run}`, producerKey(thread, run)]
    const open = (proof: string, observed: string) =>
        peer.eval(OPEN_SEGMENT_SCRIPT, {
            keys,
            arguments: ['4096', '{"type":"stream_start"}', '60', '', '', proof, observed]
        })
    const finish = (start: string) =>
        redis.eval(APPEND_EVENT_SCRIPT, {
            keys,
            arguments: ['4096', '{"type":"complete"}', '60', start, 'complete', 'old']
        })
    const seal = () => redis.eval(SEAL_REPLY_SCRIPT, { keys: [keys[2]], arguments: ['old'] })

    beforeAll(async () => {
        await Promise.all([redis.connect(), peer.connect()])
    })
    afterEach(async () => {
        await redis.del(keys)
    })
    afterAll(async () => {
        await Promise.all([redis.quit(), peer.quit()])
    })

    it('admits a successor when the observed producer finishes normally during admission', async () => {
        const start = String(await open('old', ''))
        const observed = await peer.get(keys[2])
        const end = await finish(start)
        expect(end).toEqual(expect.any(String))
        const next = await open('next', observed)
        expect(next).toEqual(expect.any(String))
        expect(await redis.get(keys[1])).toBe(end)
        expect(await redis.xLen(keys[0])).toBe(3)
        expect(await finish(start)).toBeNull()
        expect(await open('late', observed)).toBeNull()
        expect(await seal()).toBeNull()
        expect(
            await peer.eval(APPEND_EVENT_SCRIPT, {
                keys,
                arguments: ['4096', '{"type":"message","data":"new"}', '60', String(next), '', 'next']
            })
        ).toEqual(expect.any(String))
    })

    it.each([false, true])('preserves the revoked cut even after a normal finish (%s)', async (completed) => {
        const start = String(await open('old', ''))
        const end = completed ? await finish(start) : start
        const observed = await peer.get(keys[2])
        expect(await seal()).toEqual([start, end])
        expect(await open('late', observed)).toBeNull()
        expect(await open('old', await peer.get(keys[2]))).toBeNull()
        expect(await finish(start)).toBeNull()
        expect(await seal()).toEqual([start, end])
        expect(await redis.xLen(keys[0])).toBe(completed ? 2 : 1)
        // A fresh admission for a different claim may move on from the observed seal.
        expect(await open('next', await peer.get(keys[2]))).toEqual(expect.any(String))
        expect(await seal()).toBeNull()
    })
})
