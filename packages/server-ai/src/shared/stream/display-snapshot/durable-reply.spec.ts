import { randomUUID } from 'node:crypto'
import { DisplaySnapshotCapture } from './display-snapshot.capture'
import { readInterruptedReplies, replyProof, type ReplySource } from './durable-reply'

const id = randomUUID()
const source: ReplySource = {
    threadId: 'thread',
    runId: 'run',
    owner: 'v2.boot.claim',
    tenantId: 'tenant',
    organizationId: null,
    conversationId: 'conversation',
    cursor: '1-0',
    revision: 0,
    segmentId: 'segment',
    snapshot: null
}
const start = {
    type: 'event',
    event: 'on_message_start',
    data: { id, role: 'ai', executionId: 'run', conversationId: 'conversation', content: '' }
}
const text = (data: unknown) => ({ type: 'message', data })
const stream = (events: unknown[]) => [
    { id: '1-0', message: { data: '{"type":"stream_start"}' } },
    ...events.map((data, i) => ({
        id: i + 2 + '-0',
        message: { data: JSON.stringify(data), segment: '1-0', prev: i + 1 + '-0' }
    }))
]
const reader = (rows: ReturnType<typeof stream>) => ({
    eval: jest.fn().mockResolvedValue(['1-0', rows.at(-1).id]),
    xRange: jest.fn().mockResolvedValueOnce(rows).mockResolvedValue([])
})

it('binds Redis evidence to scope, run and claim', () => {
    const proof = replyProof(source, 'thread', 'run', source.owner)
    for (const other of [
        { tenantId: 'other' },
        { organizationId: 'org' },
        { owner: 'v2.boot.other' },
        { threadId: 'other' },
        { runId: 'other' }
    ]) {
        const s = { ...source, ...other }
        expect(replyProof(s, s.threadId, s.runId, s.owner)).not.toEqual(proof)
    }
})
it('applies only the suffix after a saved cursor and preserves the shared text reducer', async () => {
    const capture = new DisplaySnapshotCapture()
    const events = [
        start,
        text('第一段'),
        text('，第二段'),
        text({ type: 'text', text: '第三段', executionId: 'run', id: 'other' })
    ]
    for (const ev of events.slice(0, 2)) capture.apply(ev)
    const { appendContext, ...display } = capture.capture({ type: 'complete' })
    const saved = { ...source, cursor: '3-0', revision: 2 }
    saved.snapshot = {
        ...display,
        version: 1,
        runId: 'run',
        threadId: 'thread',
        revision: 2,
        cursor: '3-0',
        segmentId: 'segment',
        savedAt: new Date().toISOString(),
        _producer: source.owner,
        _start: '1-0',
        _append: appendContext
    }
    const tail = stream(events).slice(2)
    const redis = reader(tail)
    for (const ev of events.slice(2)) capture.apply(ev)
    const [reply] = await readInterruptedReplies(redis, saved)
    expect(reply.content).toEqual(capture.replies[0].content)
    expect(redis.xRange).toHaveBeenCalledWith(expect.any(String), '3-0', '5-0', { COUNT: 128 })
    for (const wrong of [
        { owner: 'other' },
        { cursor: '2-0' },
        { revision: 3 },
        { segmentId: 'other' },
        { conversationId: 'other' }
    ]) {
        await expect(readInterruptedReplies(reader(tail), { ...saved, ...wrong })).resolves.toEqual([])
    }
})
it('refuses missing starts, gaps and spliced segments', async () => {
    const rows = stream([start, text('first'), text('second')])
    for (const broken of [
        rows.slice(1),
        [rows[0], rows[1], rows[3]],
        [...rows.slice(0, 3), { ...rows[3], message: { ...rows[3].message, segment: '2-0' } }]
    ]) {
        await expect(readInterruptedReplies(reader(broken), source)).resolves.toBeUndefined()
    }
})
it('propagates transient stream read failures so reconciliation can retry', async () => {
    const redis = reader(stream([start, text('first')]))
    redis.xRange.mockReset().mockRejectedValue(new Error('temporarily offline'))
    await expect(readInterruptedReplies(redis, source)).rejects.toThrow('temporarily offline')
})

it('ignores a previous segment when projection initialization failed, even on a broken new chain', async () => {
    const earlier = {
        ...source,
        cursor: '0-15',
        revision: 6,
        snapshot: { _producer: source.owner, messages: [{ id, content: 'old' }] }
    }
    const rows = stream([start, text('new')])
    const [reply] = await readInterruptedReplies(reader(rows), earlier)
    expect(reply.content).toMatchObject([{ type: 'text', text: 'new' }])
    await expect(readInterruptedReplies(reader(rows.slice(1)), earlier)).resolves.toEqual([])
})
