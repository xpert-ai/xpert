import { filterMessageText } from '@xpert-ai/contracts'
import { DisplaySnapshotCapture } from './display-snapshot.capture'

const start = (id = 'ai', content = '') => ({
    type: 'event',
    event: 'on_message_start',
    data: { id, role: 'ai', executionId: 'run', content }
})

describe('display snapshot projection', () => {
    it('keeps the active reply when a previous message finishes late', () => {
        const capture = new DisplaySnapshotCapture()
        capture.capture(start('previous', 'first'))
        capture.capture(start('active', 'second'))
        const snapshot = capture.capture({
            type: 'event',
            event: 'on_message_end',
            data: { id: 'previous', status: 'success' }
        })
        expect(snapshot?.activeMessageId).toBe('active')
        expect(snapshot?.messages).toMatchObject([
            { id: 'previous', content: 'first', status: 'success' },
            { id: 'active', content: 'second' }
        ])
    })

    it('timestamps received replies and events, never heartbeats, empty replies or later flushes', () => {
        const clock = jest.spyOn(Date, 'now')
        const at = (minute: number) => Date.parse('2026-12-07T00:00:00Z') + minute * 60000
        try {
            clock.mockReturnValue(at(0))
            const capture = new DisplaySnapshotCapture()
            expect(capture.capture(start())?.lastEventAt).toBe(new Date(at(0)).toISOString())
            clock.mockReturnValue(at(20))
            expect(capture.capture({ type: 'heartbeat' })).toBeNull()
            expect(capture.capture({ type: 'message', data: '' })).toBeNull()
            expect(capture.capture({ type: 'complete' })?.lastEventAt).toBe(new Date(at(0)).toISOString())
            expect(capture.capture({ type: 'message', data: 'new reply' })?.lastEventAt).toBe(
                new Date(at(20)).toISOString()
            )
            clock.mockReturnValue(at(21))
            expect(
                capture.capture({
                    type: 'event',
                    event: 'on_tool_message',
                    data: { id: 'tool', type: 'tool', message: 'result' }
                })?.lastEventAt
            ).toBe(new Date(at(21)).toISOString())
            clock.mockReturnValue(at(22))
            expect(
                capture.capture({ type: 'event', event: 'on_agent_end', data: { id: 'child', status: 'success' } })
                    ?.lastEventAt
            ).toBe(new Date(at(22)).toISOString())
            clock.mockReturnValue(at(40))
            expect(capture.capture({ type: 'complete' })?.lastEventAt).toBe(new Date(at(22)).toISOString())
            expect(
                capture.capture({
                    type: 'event',
                    event: 'on_message_end',
                    data: { id: 'unrelated', status: 'success' }
                })
            ).toBeNull()
            expect(capture.capture({ type: 'complete' })?.lastEventAt).toBe(new Date(at(22)).toISOString())
        } finally {
            clock.mockRestore()
        }
    })
    it('preserves the input message identity for observers joining after the start event was trimmed', () => {
        const capture = new DisplaySnapshotCapture()
        const event = start()
        const snapshot = capture.capture({ ...event, data: { ...event.data, parentId: 'human' } })
        expect(snapshot?.messages[0].parentId).toBe('human')
    })
    it('owns its inputs and freezes each state without reading ahead from the business message', () => {
        const capture = new DisplaySnapshotCapture()
        capture.capture(start())
        const component = { type: 'component', id: 'tool', data: { category: 'Tool', status: 'running' } }
        capture.capture({ type: 'message', data: component })
        const first = capture.capture({ type: 'complete' })
        component.data.status = 'success'
        expect(first?.messages[0].content).toEqual([
            { type: 'component', id: 'tool', data: { category: 'Tool', status: 'running' } }
        ])
        expect(capture.capture({ type: 'complete' })?.messages[0].content).toEqual(first?.messages[0].content)
        capture.capture({ type: 'message', data: component })
        expect(first?.messages[0].content).toEqual([
            { type: 'component', id: 'tool', data: { category: 'Tool', status: 'running' } }
        ])
    })
    it('keeps steer messages, coalesces text and drains the final pending text', () => {
        const capture = new DisplaySnapshotCapture()
        capture.capture(start('first'))
        expect(capture.capture({ type: 'message', data: 'a' })).toBeNull()
        expect(capture.capture({ type: 'message', data: 'b' })).toBeNull()
        capture.capture({ type: 'event', event: 'on_message_end', data: { id: 'first', status: 'success' } })
        capture.capture(start('second'))
        capture.capture({ type: 'message', data: 'c' })
        const snapshot = capture.capture({ type: 'complete' })
        expect(snapshot?.messages.map((message) => filterMessageText(message.content))).toEqual(['ab', 'c'])
        expect(snapshot?.activeMessageId).toBe('second')
    })
    it('does not copy checkpoints, execution inputs or agent metadata into the snapshot', () => {
        const capture = new DisplaySnapshotCapture()
        const event = start()
        capture.capture({ ...event, data: { ...event.data, outputCheckpoint: { secret: true } } })
        capture.capture({
            type: 'event',
            event: 'on_agent_end',
            data: { id: 'internal', status: 'success', metadata: { presentation: 'runtime' } }
        })
        capture.capture({
            type: 'event',
            event: 'on_agent_start',
            data: { id: 'agent', status: 'running', metadata: { password: 'secret' }, inputs: { secret: true } }
        })
        const snapshot = capture.capture({ type: 'complete' })
        expect(snapshot?.messages[0].agentRuns).toEqual([{ id: 'agent', status: 'running' }])
        expect(JSON.stringify(snapshot)).not.toContain('secret')
    })
    it('keeps the configured Assistant avatar while dropping the execution object', () => {
        const capture = new DisplaySnapshotCapture()
        capture.capture(start())
        capture.capture({
            type: 'event',
            event: 'on_agent_start',
            data: {
                id: 'agent',
                status: 'running',
                xpert: { id: 'assistant', avatar: { url: '/assistant.webp' } },
                metadata: { invocationKind: 'sub_agent', taskTitle: 'Review bond' }
            }
        })

        const snapshot = capture.capture({ type: 'complete' })
        expect(snapshot?.messages[0].agentRuns).toEqual([
            {
                id: 'agent',
                status: 'running',
                avatar: { url: '/assistant.webp' },
                taskTitle: 'Review bond',
                invocationKind: 'sub_agent'
            }
        ])
        expect(JSON.stringify(snapshot)).not.toContain('"xpert"')
    })
    it('compacts interleaved reasoning on the active reply without changing the previous reply', () => {
        const capture = new DisplaySnapshotCapture()
        capture.capture(start('previous', 'first'))
        const active = start('active')
        const part = (id: string, transcriptFirstSeq: number, text: string) => ({
            type: 'reasoning',
            id,
            executionId: id,
            transcriptFirstSeq,
            text
        })
        const snapshot = capture.capture({
            ...active,
            data: {
                ...active.data,
                reasoning: [part('a', 1, 'one'), part('b', 2, 'two'), part('a', 1, ' more')]
            }
        })
        expect(snapshot?.activeMessageId).toBe('active')
        expect(snapshot?.messages[0]).toMatchObject({ id: 'previous', content: 'first' })
        expect(snapshot?.messages[1].reasoning).toEqual([part('a', 1, 'one more'), part('b', 2, 'two')])
    })
    it('merges tool and reasoning updates using the same persistence reducers', () => {
        const capture = new DisplaySnapshotCapture()
        capture.capture(start())
        capture.capture({
            type: 'message',
            data: {
                type: 'component',
                id: 'tool',
                data: { category: 'Tool', status: 'running', tool: 'sandbox_shell' }
            }
        })
        capture.capture({ type: 'message', data: { type: 'reasoning', id: 'reason', text: 'one' } })
        capture.capture({ type: 'message', data: { type: 'reasoning', id: 'reason', text: ' two' } })
        capture.capture({
            type: 'message',
            data: { type: 'component', id: 'tool', data: { status: 'success' } }
        })
        const snapshot = capture.capture({ type: 'complete' })
        expect(snapshot?.messages[0].content).toEqual([
            { type: 'component', id: 'tool', data: { category: 'Tool', status: 'success', tool: 'sandbox_shell' } }
        ])
        expect(snapshot?.messages[0].reasoning?.[0].text).toBe('one two')
    })
    it('coalesces component bursts and reuses quiet snapshots without losing the final update', () => {
        jest.spyOn(Date, 'now').mockReturnValue(10000)
        const stringify = jest.spyOn(JSON, 'stringify')
        try {
            const capture = new DisplaySnapshotCapture()
            capture.capture(start('ai', 'x'.repeat(1_700_000)))
            for (let i = 0; i < 1000; i++) {
                expect(
                    capture.capture({
                        type: 'message',
                        data: { type: 'component', id: 'tool', data: { status: String(i) } }
                    })
                ).toBeNull()
            }
            const final = capture.capture({ type: 'complete' })
            for (let i = 0; i < 100; i++) expect(capture.capture({ type: 'complete' })).toBe(final)
            expect(JSON.stringify(final)).toContain('999')
            expect(stringify.mock.calls.filter(([value]) => value?.activeMessageId === 'ai')).toHaveLength(3)
            expect(capture.capture({ type: 'heartbeat' })).toBeNull()
        } finally {
            jest.restoreAllMocks()
        }
    })
    it('does not repeatedly serialize an unchanged oversized projection', () => {
        const capture = new DisplaySnapshotCapture()
        capture.capture(start('ai', 'x'.repeat(2 * 1024 * 1024)))
        const stringify = jest.spyOn(JSON, 'stringify')
        try {
            for (let i = 0; i < 10; i++) expect(capture.capture({ type: 'complete' })).toBeNull()
            expect(stringify.mock.calls.filter(([value]) => value?.activeMessageId === 'ai')).toHaveLength(0)
        } finally {
            jest.restoreAllMocks()
        }
    })
})
