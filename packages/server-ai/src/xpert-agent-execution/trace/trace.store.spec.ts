import { randomUUID } from 'node:crypto'
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { createClient } from 'redis'
import { ExecutionTraceStore } from './trace.store'

jest.mock('@xpert-ai/server-core', () => ({ REDIS_CLIENT: Symbol('redis') }))
const integration = process.env.TEST_TRACE_REDIS_URL ? describe : describe.skip
integration('scoped execution recording', () => {
    const redis = createClient({ url: process.env.TEST_TRACE_REDIS_URL })
    const store = new ExecutionTraceStore(redis)
    const scope = {
        tenantId: randomUUID(),
        organizationId: 'org',
        userId: 'owner',
        conversationId: randomUUID(),
        threadId: 'branch'
    }
    beforeAll(async () => {
        await redis.connect()
    })
    afterAll(async () => {
        if (redis.isOpen) await redis.quit()
    })
    it('records an actual graph once, protects details, paginates and stops a stale observer', async () => {
        const root = randomUUID()
        expect(await store.observe(scope, root)).toBeUndefined()
        await store.arm(scope, true)
        const session = await store.observe(scope, root)
        if (!session) throw Error('trace was not activated')
        let calls = 0
        const graph = new StateGraph(Annotation.Root({ count: Annotation<number>(), password: Annotation<string>() }))
            .addNode('increment', (s) => {
                calls++
                return { count: s.count + 1 }
            })
            .addEdge(START, 'increment')
            .addEdge('increment', END)
            .compile()
        const result = await graph.invoke({ count: 4, password: 'never-record' }, { callbacks: [session.callback] })
        expect(result.count).toBe(5)
        expect(calls).toBe(1)
        for (let i = 0; i < 140; i++) session.checkpoint(result, false)
        const wait = () => new Promise((resolve) => setTimeout(resolve, 30))
        let page = await store.read(scope, root, 0)
        for (let i = 0; i < 40 && !page.more; i++) {
            await wait()
            page = await store.read(scope, root, 0)
        }
        expect(page.events).toHaveLength(128)
        expect(page.more).toBe(true)
        expect(JSON.stringify(page)).not.toMatch(/facts|never-record/)
        const rest = await store.read(scope, root, page.cursor)
        expect(rest.more).toBe(false)
        expect(rest.events.at(-1)?.kind).toBe('checkpoint')
        expect((await store.read(scope, root, rest.cursor)).events).toHaveLength(0)
        const detail = await store.read(scope, root, 0, [0, rest.cursor - 1])
        expect(detail.events.map((e) => e.facts)).toEqual([{ count: 4 }, { count: 5 }])
        expect(JSON.stringify(detail)).not.toContain('never-record')
        for (const field of Object.keys(scope)) {
            const other = { ...scope, [field]: 'foreign' }
            expect(await store.armed(other)).toBe(false)
            expect(await store.read(other, root, rest.cursor)).toMatchObject({ events: [], reset: true })
        }
        expect((await store.read(scope, 'other-run', 0)).events).toHaveLength(0)
        await store.arm(scope, false)
        await store.arm(scope, true)
        session.checkpoint(result, true)
        await wait()
        expect(await store.read(scope, root, rest.cursor)).toMatchObject({ gap: true, events: [] })
        await store.arm(scope, false)
    })
})
