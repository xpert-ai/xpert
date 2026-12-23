import { appendMessageContent, CopilotChatMessage, TChatAgentRunSummary } from '@xpert-ai/contracts'
import { lastValueFrom, of, toArray } from 'rxjs'
import { AgentTimeline } from '../../shared/stream/agent-timeline'
import { DisplaySnapshotCapture } from '../../shared/stream/display-snapshot/display-snapshot.capture'
import { runtimeStream } from '../runtime-presentation'
import { projectReplies, transcriptItems, transcriptPage, transcriptQuery } from './agent-transcript'

const run: TChatAgentRunSummary = {
    id: 'child',
    parentId: 'parent',
    invocationKind: 'sub_agent',
    sourceToolCallId: 'dispatch'
}
const start = {
    data: {
        type: 'event',
        event: 'on_agent_start',
        data: {
            id: run.id,
            parentId: run.parentId,
            metadata: { invocationKind: run.invocationKind, sourceToolCallId: run.sourceToolCallId }
        }
    }
}
const tool = {
    type: 'component' as const,
    id: 'dispatch',
    executionId: 'parent',
    data: { category: 'Tool', status: 'running' }
}
const answer = { type: 'text' as const, text: 'parent answer', executionId: 'parent' }

describe('delegated reply projection', () => {
    it('keeps late replies visible through parallel streams and child completion before the parent commits', () => {
        const clock = jest.spyOn(Date, 'now').mockReturnValue(1800000000000)
        try {
            const timeline = new AgentTimeline()
            const capture = new DisplaySnapshotCapture()
            const message = { content: '' }
            capture.capture({
                type: 'event',
                event: 'on_message_start',
                data: { id: 'm', role: 'ai', executionId: 'parent', content: 'x'.repeat(1800 * 1024) }
            })
            const send = (data: object) => capture.capture(timeline.bind({ data }, message).data)
            const launch = (id: string) => send({ ...start.data, data: { ...start.data.data, id, status: 'running' } })
            const children = ['a'.repeat(36), 'b'.repeat(36)]
            children.forEach(launch)
            // Repeating each chunk's identity would exceed the 2 MiB display limit.
            for (let i = 0; i < 500; i++) {
                for (const executionId of children)
                    send({
                        type: 'message',
                        data: {
                            type: 'reasoning',
                            id: 'same-part-id',
                            parentExecutionId: 'parent',
                            executionId,
                            runId: 'r'.repeat(36),
                            agentKey: 'k'.repeat(36),
                            text: executionId[0] + i
                        }
                    })
            }
            launch(run.id)
            const reply = { type: 'text', id: 'answer', executionId: run.id }
            clock.mockReturnValue(1800000001000)
            const live = send({ type: 'message', data: { ...reply, text: 'first' } })
            expect(live).not.toBeNull()
            expect(live.messages[0].reasoning?.map((part) => part.text)).toEqual(
                children.map((id) => Array.from({ length: 500 }, (_, i) => id[0] + i).join(''))
            )
            const items = transcriptItems(live.messages, [run], run.id)
            expect(items).toMatchObject([{ content: [{ text: 'first' }] }])
            send({ type: 'message', data: { ...reply, text: ' second' } })
            clock.mockReturnValue(1800000002000)
            const finished = send({ type: 'event', event: 'on_agent_end', data: { id: run.id, status: 'success' } })
            const changes = transcriptPage(transcriptItems(finished.messages, [run], run.id), {
                after: items[0].seq,
                limit: 10
            })
            expect(changes.items).toMatchObject([{ id: items[0].id, content: [{ text: 'first second' }] }])
            expect(transcriptItems(live.messages, [run], run.id)).toEqual(items)
        } finally {
            clock.mockRestore()
        }
    })

    it('anchors a live call, filters child events even after a mid-stream join, and retains a display snapshot', async () => {
        const timeline = new AgentTimeline()
        const message = { content: [tool] }
        const event = timeline.bind(start, message)
        const delta = timeline.bind(
            {
                data: {
                    type: 'message',
                    data: { type: 'text', id: 'chunk', text: 'child answer', executionId: 'child' }
                }
            },
            message
        )
        const endTool = timeline.bind({ data: { type: 'message', data: tool } }, message)
        const stream = await lastValueFrom(
            runtimeStream(of(event, delta, endTool), false, undefined, true).pipe(toArray())
        )
        expect(stream).toHaveLength(1)
        expect(stream[0].data).toMatchObject({ data: { agentCall: { runId: 'child' } } })
        expect(await lastValueFrom(runtimeStream(of(delta), true, undefined, true).pipe(toArray()))).toEqual([])
        const capture = new DisplaySnapshotCapture()
        capture.capture({
            type: 'event',
            event: 'on_message_start',
            data: { id: 'm', role: 'ai', executionId: 'parent', content: [tool] }
        })
        capture.capture(event.data)
        capture.capture(delta.data)
        const snapshot = capture.capture({ type: 'complete' })
        const messages = snapshot.messages
        expect(transcriptItems(messages, [run], run.id)[0].content[0]).toMatchObject({ text: 'child answer' })
        projectReplies(messages, true)
        expect(messages[0].content).toEqual([expect.objectContaining({ type: 'agent_call', runId: run.id })])
    })

    it('preserves legacy content and summaries when this page has no call or receipt', () => {
        const content = [{ ...answer, executionId: 'child', text: 'legacy answer' }, answer]
        const replies = [{ id: 'legacy', content, agentRuns: [run] }]
        projectReplies(replies, true)
        expect(replies[0]).toEqual({ id: 'legacy', content, agentRuns: [run] })
    })

    it('replaces an earlier dispatch once and leaves the final reply alone', () => {
        const replies = [
            { id: 'one', content: [tool], agentRuns: [run] },
            {
                id: 'two',
                content: [{ ...answer, executionId: 'child', text: 'child answer' }, answer],
                agentRuns: [run]
            }
        ]
        projectReplies(replies, true)
        expect(replies[0].content).toEqual([expect.objectContaining({ type: 'agent_call' })])
        expect(replies[1]).toMatchObject({ content: [answer], agentRuns: [] })
    })

    it('keeps a failed dispatch, preserves independent retries, and never makes copies live', () => {
        const runs = [run, { ...run, id: 'retry' }]
        const failed = { ...tool, data: { ...tool.data, status: 'fail' } }
        const messages = [
            { content: [failed, tool], agentRuns: runs },
            { historical: true, content: [tool], agentRuns: runs }
        ]
        projectReplies(messages, true)
        expect(messages[0].content).toEqual([
            failed,
            expect.objectContaining({ runId: 'child' }),
            expect.objectContaining({ runId: 'retry' })
        ])
        expect(messages[1].content).toEqual([tool])
    })

    it('keeps nested expert records in their direct parent only and omits reasoning', () => {
        const expert: TChatAgentRunSummary = { id: 'expert', invocationKind: 'external_assistant', parentId: 'child' }
        const runs = [run, expert]
        const message = {
            id: 'm',
            agentRuns: runs,
            content: [
                tool,
                {
                    type: 'agent_call',
                    id: 'a',
                    executionId: 'child',
                    invocationKind: 'external_assistant',
                    runId: 'expert'
                },
                { type: 'reasoning', executionId: 'child', text: 'private' },
                { ...answer, executionId: 'expert', text: 'expert answer' }
            ]
        }
        const items = transcriptItems([message], runs, 'child')
        expect(items).toHaveLength(1)
        expect(items[0].content[0].type).toEqual('agent_call')
        projectReplies([message], true)
        expect(message.content).toHaveLength(1)
        expect(message.agentRuns.map((r) => r.id)).toEqual(['child'])
    })

    it('splits identical text ids across an invocation, even without a tool id', () => {
        const message: CopilotChatMessage = { id: 'message', role: 'ai', content: [] }
        const part = { ...answer, id: 'same' }
        appendMessageContent(message, part)
        new AgentTimeline().bind(
            { data: { ...start.data, data: { ...start.data.data, metadata: { invocationKind: 'sub_agent' } } } },
            message
        )
        appendMessageContent(message, part)
        expect(message.content).toHaveLength(3)
    })

    it('orders incremental updates by revision, independent of their display position', () => {
        const rows = [
            {
                id: 'm',
                content: [
                    { ...answer, executionId: 'child', transcriptSeq: 8, transcriptFirstSeq: 2 },
                    { ...answer, executionId: 'child', transcriptSeq: 6, transcriptFirstSeq: 6 }
                ]
            }
        ]
        const items = transcriptItems(rows, [run], run.id)
        expect(transcriptPage(items, { after: 5, limit: 1 })).toMatchObject({ nextCursor: 6, hasMore: true })
        expect(transcriptPage(items, { after: 6, limit: 1 })).toMatchObject({
            items: [{ firstSeq: 2, seq: 8 }],
            hasMore: false
        })
        expect(transcriptQuery.safeParse({ after: -1 }).success).toBe(false)
    })
})

it('pages 251 activities across ten siblings without leaking other calls or duplicating revisions', () => {
    const siblings = Array.from({ length: 10 }, (_, i) => ({ ...run, id: 'run' + i }))
    const content = Array.from({ length: 2510 }, (_, i) => ({
        type: 'text' as const,
        text: 'step' + i,
        executionId: siblings[i % 10].id,
        transcriptSeq: i + 1
    }))
    const items = transcriptItems([{ id: 'm', content }], siblings, 'run7')
    expect(items).toHaveLength(251)
    const first = transcriptPage(items, { after: 0, limit: 100 })
    const second = transcriptPage(items, { after: first.nextCursor, limit: 100 })
    const last = transcriptPage(items, { after: second.nextCursor, limit: 100 })
    expect([first.items.length, second.items.length, last.items.length]).toEqual([100, 100, 51])
    expect([...first.items, ...second.items, ...last.items]).toEqual(items)
    expect(last.hasMore).toBe(false)
})
