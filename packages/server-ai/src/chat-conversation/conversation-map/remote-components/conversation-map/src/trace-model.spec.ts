import type { TrailGraph } from '@xpert-ai/contracts'
import { appendPage, diagnostics, emptyTrace, eventsAt, executionModel, phaseAt, type TraceEvent } from './trace-model'

const graph: TrailGraph = {
    version: 1,
    layer: 'execution',
    title: '',
    conversationId: 'conversation',
    steps: [],
    episodes: [],
    coverage: [],
    live: false,
    lanes: [
        { id: 'parent', title: 'assistant', primary: true, status: 'success', parentId: null },
        { id: 'one', title: 'worker', primary: false, status: 'success', parentId: 'parent' },
        { id: 'two', title: 'worker', primary: false, status: 'success', parentId: 'parent' }
    ]
}
const event: TraceEvent = {
    id: 'a',
    executionId: 'one',
    segment: 's',
    at: 1000,
    kind: 'tool',
    phase: 'start',
    name: 'fetch'
}
describe('trace projection', () => {
    it('ends dangling trace events on interruption without rewriting completed siblings', () => {
        const model = executionModel(
            { ...graph, lanes: graph.lanes.map((lane) => ({ ...lane, status: 'interrupted' })) },
            {
                ...emptyTrace,
                events: [event, { ...event, id: 'done', phase: 'success', at: 1050 }],
                timings: [{ id: 'one', start: 950, end: 1100 }]
            },
            'agent',
            'missing'
        )
        const row = model.spans.get('run:a')!
        expect(phaseAt(row, 1005)).toBe('running')
        expect(phaseAt(row, 1100)).toBe('interrupted')
        expect(model.spans.get('run:done')?.status).toBe('success')
    })
    it('orders attempts by invocation without linking by label or summing parallel spans', () => {
        const m = executionModel(
            graph,
            {
                ...emptyTrace,
                events: [
                    event,
                    { ...event, id: 'b', executionId: 'two', at: 1100 },
                    { ...event, phase: 'error', at: 1300 },
                    { ...event, id: 'b', executionId: 'two', at: 1550, phase: 'success' }
                ]
            },
            'agent',
            'unassigned'
        )
        expect(m.last - m.origin).toBe(550)
        expect(m.spans.get('run:b')?.parent).toBe('two')
        expect(diagnostics(m).errors.map((r) => r.id)).toEqual(['run:a'])
        expect(phaseAt(m.spans.get('run:a')!, 1200)).toBe('running')
        expect(phaseAt(m.spans.get('run:b')!, 1050)).toBe('pending')
        expect(diagnostics(m).slowest?.id).toBe('run:b')
    })
    it('shows only the selected agent’s recorded calls through the playback cursor', () => {
        const events: TraceEvent[] = [
            event,
            { ...event, id: 'b', executionId: 'two', at: 1100 },
            { ...event, id: 'c', executionId: 'parent', at: 1200 },
            { ...event, id: 'd', kind: 'model', at: 1300 },
            { ...event, id: 'd', kind: 'model', phase: 'first', at: 1400 }
        ]
        const m = executionModel(graph, { ...emptyTrace, access: true, events }, 'agent', '')
        const child = m.spans.get('one')!
        expect(child.events).toEqual([])
        expect(eventsAt(m, child).map((item) => item.index)).toEqual([0, 3, 4])
        expect(eventsAt(m, child, 1300).map((item) => item.index)).toEqual([0, 3])
        expect(eventsAt(m, m.spans.get('parent')!).map((item) => item.index)).toEqual([2])
        expect(eventsAt(m, m.spans.get('run:d')!).map((item) => item.index)).toEqual([3, 4])
        expect(eventsAt(executionModel(graph, emptyTrace, 'agent', ''), child)).toEqual([])
    })
    it('purges records when access ends or the cursor expires and does not fabricate playback', () => {
        const page = { ...emptyTrace, events: [event], access: true }
        expect(appendPage(page, emptyTrace).events).toHaveLength(0)
        expect(appendPage(page, { ...page, reset: true }).events).toHaveLength(1)
        expect(executionModel(graph, emptyTrace, 'agent', '').replayable).toBe(false)
    })
})
