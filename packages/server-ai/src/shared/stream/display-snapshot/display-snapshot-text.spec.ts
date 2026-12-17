import { DataSource } from 'typeorm'
import { RunDisplaySnapshotStore } from './display-snapshot.store'

const scope = { id: 'conversation', tenantId: 'tenant', organizationId: 'org' }
const reply = {
    id: 'answer',
    role: 'ai',
    conversationId: scope.id,
    executionId: 'run',
    content: [
        { type: 'text', executionId: 'run', text: 'partial' },
        { type: 'text', executionId: 'child', text: 'private child' },
        { type: 'reasoning', text: 'private thought' },
        { type: 'component', data: { status: 'running' } }
    ]
}
const snapshot = {
    version: 1,
    threadId: 'thread',
    runId: 'run',
    segmentId: 'segment',
    revision: 1,
    cursor: '1-0',
    savedAt: '2026-12-01',
    activeMessageId: 'answer',
    messages: [reply]
}
it('projects only the original visible text, never tools, reasoning, or other identities', async () => {
    const db = new DataSource({ type: 'postgres' })
    const query = jest.spyOn(db, 'query').mockResolvedValue([{ snapshot }])
    const store = new RunDisplaySnapshotStore(db)
    const read = () => store.interruptedText(scope, 'thread', 'run', 'answer')
    expect(await read()).toBe('partial')
    expect(query).toHaveBeenCalledWith(expect.any(String), ['thread', 'run', 'tenant', 'org'])
    expect(await store.interruptedText(scope, 'thread', 'run', 'other')).toBeUndefined()
    expect(await store.interruptedText({ ...scope, id: 'different' }, 'thread', 'run', 'answer')).toBeUndefined()
    for (const change of [
        { threadId: 'different' },
        { runId: 'different' },
        { messages: [{ ...reply, executionId: 'different' }] },
        { activeMessageId: 'different' }
    ]) {
        query.mockResolvedValueOnce([{ snapshot: { ...snapshot, ...change } }])
        expect(await read()).toBeUndefined()
    }
    query.mockResolvedValueOnce([])
    expect(await read()).toBeUndefined()
})
