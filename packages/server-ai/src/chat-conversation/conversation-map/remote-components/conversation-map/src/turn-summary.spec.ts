jest.mock('./use-trail', () => ({ readItem: jest.fn() }))
import { readItem } from './use-trail'
import type { TrailStep, TrailGraph } from '@xpert-ai/contracts'
import { emptyTrace, type TracePage } from './trace-model'
import { isReply, summarizeTurn, turnSummaries } from './turn-summary'

const item: TrailStep = {
    id: 'turn1',
    kind: 'turn',
    order: 0,
    laneId: 'a',
    activity: 'task',
    status: 'success',
    title: 'Q',
    answer: 'A',
    threadId: 'one',
    messageId: 'message',
    executionId: 'run'
}
const graph: TrailGraph = {
    version: 1,
    layer: 'conversation',
    title: 'test',
    conversationId: 'c',
    threadId: 'one',
    lanes: [],
    steps: [item],
    episodes: [],
    coverage: [],
    live: false
}
const page: TracePage = {
    ...emptyTrace,
    access: true,
    timings: [
        { id: 'run', start: 1, end: 1001 },
        { id: 'child', start: 30, end: 900 }
    ],
    events: [{ id: 'one', executionId: 'run', at: 50, segment: 'seg', name: 'test', kind: 'graph', phase: 'start' }]
}

describe('turn shortcuts', () => {
    it('distinguishes absent replies from empty tool-only replies', () => {
        expect(isReply({ ...item, answer: undefined })).toBe(false)
        expect(isReply({ ...item, answer: '' })).toBe(true)
    })
    it('requires a readable event and a real time range before offering playback', () => {
        expect(summarizeTurn(item, page)).toEqual({ duration: 1000, runs: 2, state: 'recorded', replayable: true })
        for (const patch of [
            { access: false },
            { events: [] },
            { events: [{ ...page.events[0], executionId: '' }] },
            { timings: [] }
        ])
            expect(summarizeTurn(item, { ...page, ...patch }).replayable).toBe(false)
        expect(summarizeTurn(item, { ...page, unavailable: true })).toMatchObject({
            state: 'unavailable',
            replayable: false
        })
        expect(summarizeTurn(item, { ...page, gap: true })).toMatchObject({ state: 'gap', replayable: true })
    })
    it('distinguishes historical snapshots from replies without an execution', async () => {
        const read = jest.mocked(readItem)
        read.mockResolvedValueOnce({ ...graph, lanes: [{ id: 'run' }] }).mockResolvedValueOnce(graph)
        const itemWithoutLink = { ...item, executionId: undefined }
        expect(await turnSummaries(graph, null)(itemWithoutLink)).toMatchObject({
            state: 'snapshotOnly',
            replayable: false
        })
        expect(await turnSummaries(graph, null)(itemWithoutLink)).toMatchObject({
            state: 'no_execution',
            replayable: false
        })
        expect(read).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ operation: 'trail', messageId: item.messageId })
        )
        read.mockClear()
    })
    it('deduplicates list and card reads without sharing across branches or discussions', async () => {
        const read = jest.mocked(readItem)
        read.mockResolvedValue(page)
        const query = turnSummaries(graph, null)
        await Promise.all([query(item), query(item), query({ ...item, threadId: 'two' })])
        expect(read).toHaveBeenCalledTimes(2)
        expect(read).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ threadId: 'two', messageId: 'message', projectId: null })
        )
        await turnSummaries({ threadId: graph.threadId, conversationId: 'other' }, null)(item)
        expect(read).toHaveBeenCalledTimes(3)
        expect(await query({ ...item, answer: undefined })).toMatchObject({ replayable: false })
        expect(read).toHaveBeenCalledTimes(3)
    })
})
