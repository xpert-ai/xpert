import { Annotation, END, START, StateGraph, MemorySaver, interrupt, Command } from '@langchain/langgraph'
import { observeExecution, traceFacts } from './observer'
import { traceEventSchema, type TraceEvent } from './trace.schema'

describe('passive LangGraph observer', () => {
    it('filters values before buffering and ignores accessors', () => {
        const input = {
            available: 86,
            password: 'sentinel',
            messages: ['hidden'],
            context: { secret: 'sentinel' },
            get count() {
                throw new Error('getter')
            }
        }
        expect(traceFacts(input)).toEqual({ available: 86, 'messages.length': 1 })
    })
    it('retains retries and parallel nodes without changing the default event stream or leaking data', async () => {
        const events: TraceEvent[] = []
        let attempts = 0
        const graph = new StateGraph(
            Annotation.Root({
                available: Annotation<number>(),
                forecast: Annotation<number>(),
                reorder_qty: Annotation<number>(),
                secret: Annotation<string>()
            })
        )
            .addNode('stock', async () => ({ available: 86 }))
            .addNode(
                'predict',
                async () => {
                    if (++attempts === 1) throw new Error('sensitive-error')
                    return { forecast: 120 }
                },
                { retryPolicy: { maxAttempts: 2, initialInterval: 1, retryOn: () => true } }
            )
            .addNode('join', async (s) => ({ reorder_qty: s.forecast - s.available }))
            .addEdge(START, 'stock')
            .addEdge(START, 'predict')
            .addEdge(['stock', 'predict'], 'join')
            .addEdge('join', END)
            .compile()
        const trace = observeExecution('root', (e) => events.push(e))
        const updates = []
        const stream = graph.streamEvents({ secret: 'secret-input' }, { version: 'v2', callbacks: [trace.callback] })
        for await (const event of stream)
            if (event.event === 'on_chain_stream' && event.name === 'LangGraph') updates.push(event.data.chunk)
        expect(attempts).toBe(2)
        expect(
            events
                .map((e) => traceEventSchema.parse(e))
                .filter((e) => e.name === 'predict')
                .map((e) => e.phase)
        ).toEqual(['start', 'error', 'start', 'success'])
        expect(events.find((e) => e.name === 'join' && e.phase === 'success')?.facts).toEqual({ reorder_qty: 34 })
        expect(events.find((e) => e.name === 'join' && e.phase === 'start')?.facts).toMatchObject({
            available: 86,
            forecast: 120
        })
        expect(JSON.stringify(events)).not.toMatch(/sensitive-error|secret-input/)
        expect(updates).toContainEqual({ join: { reorder_qty: 34 } })
    })
    it('records human interrupts as waiting and uses a distinct segment on resume', async () => {
        const events: TraceEvent[] = []
        const graph = new StateGraph(Annotation.Root({ done: Annotation<boolean>() }))
            .addNode('confirm', () => ({ done: interrupt('private') }))
            .addEdge(START, 'confirm')
            .addEdge('confirm', END)
            .compile({ checkpointer: new MemorySaver() })
        const run = () => ({
            configurable: { thread_id: 'demo' },
            callbacks: [observeExecution('root', (e) => events.push(e)).callback]
        })
        await graph.invoke({ done: false }, run())
        expect(events.some((e) => e.phase === 'waiting')).toBe(true)
        expect(events.some((e) => e.phase === 'error')).toBe(false)
        const result = await graph.invoke(new Command({ resume: true }), run())
        expect(result.done).toBe(true)
        expect(new Set(events.map((e) => e.segment)).size).toBe(2)
        expect(JSON.stringify(events)).not.toContain('private')
    })
    it('isolates failures of the sink', async () => {
        const observer = observeExecution('root', () => {
            throw Error('quota')
        })
        const graph = new StateGraph(Annotation.Root({ count: Annotation<number>() }))
            .addNode('counted', (s) => ({ count: s.count + 1 }))
            .addEdge(START, 'counted')
            .addEdge('counted', END)
            .compile()
        expect(await graph.invoke({ count: 1 }, { callbacks: [observer.callback] })).toMatchObject({ count: 2 })
    })
})
