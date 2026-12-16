import { checkpointAt, messageRows, messageSources, stateChanges } from './checkpoint-model'

describe('checkpoint cursor', () => {
    const marks = [
        { id: 'a', step: -1, at: 10 },
        { id: 'b', step: 0, at: 50 },
        { id: 'c', step: 1, at: 50 }
    ]
    it('never reads a future snapshot, even with a pinned node', () => {
        expect(checkpointAt(marks, 5, 1)).toBe(-1)
        expect(checkpointAt(marks, 49, 1)).toBe(0)
        expect(checkpointAt(marks, 50)).toBe(2)
        expect(checkpointAt(marks, undefined, 0)).toBe(1)
        expect(checkpointAt(marks, undefined, undefined, 19)).toBe(0)
    })
    it('resolves nested differences including additions and removals', () => {
        const diff = stateChanges({ a: [{ n: 1 }], b: 0 }, { a: [{ n: 2 }], c: false })
        expect(diff.map((r) => r.path)).toEqual(['a[0].n', 'b', 'c'])
        expect(diff[1]).toEqual({ path: 'b', before: 0, after: undefined })
    })
    it('tracks additions, changes and tool links independently of list order and channel', () => {
        const messages = [
            { id: '1', role: 'ai', content: 'wait', tool_calls: [{ id: 'abc', name: 'review', args: {} }] },
            { id: '2', role: 'tool', content: 'ok', tool_call_id: 'abc' }
        ]
        const lists = messageSources({ messages, agent_channel: { messages: [messages[1]] } })
        expect(lists.get('agent_channel.messages')).toHaveLength(1)
        const items = messageRows(lists.get('messages')!, [{ role: 'ai', id: '1', content: 'before' }])
        expect(items.map((r) => r.change)).toEqual(['changed', 'added'])
        expect(items.map((r) => r.links)).toEqual([[1], [0]])
    })
})
