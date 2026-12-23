import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { extendInterruptedReply, recoverOrphanReply } from './orphan-reply'

const root = { type: 'text' as const, text: 'first', executionId: 'run' }
const tail = { ...root, text: ' second' }
const card = { type: 'component' as const, id: 'file', data: { status: 'success' }, executionId: 'run' }

it('recovers root text without replaying child content, tools, reasoning or effects', () => {
    const snapshot = [root, { ...root, executionId: 'child' }, { type: 'reasoning', text: 'hidden' }, card, null, tail]
    expect(extendInterruptedReply('', snapshot, 'run')).toBe('first second')
    expect(extendInterruptedReply('first', snapshot, 'run')).toBe('first second')
    expect(extendInterruptedReply([], 'partial answer', 'run')).toBe('partial answer')
})
it('extends a matching partial message without replacing its committed components', () => {
    const saved = [root, card]
    expect(extendInterruptedReply(saved, [root, card, tail], 'run')).toEqual([root, card, tail])
    expect(extendInterruptedReply([root], [{ ...root, text: 'first and more' }], 'run')).toEqual([
        { ...root, text: 'first and more' }
    ])
    expect(extendInterruptedReply(saved, [root, { ...card, id: 'other' }, tail], 'run')).toBeUndefined()
    expect(extendInterruptedReply(saved, [root, card], 'run')).toBeUndefined()
    expect(extendInterruptedReply('newer', [root], 'run')).toBeUndefined()
    expect(extendInterruptedReply('first and more', [root], 'run')).toBeUndefined()
    expect(extendInterruptedReply('', [card], 'run')).toBeUndefined()
})

it('trusts an untagged leading text part only when it equals the persisted prefix', () => {
    const start = { type: 'text', text: 'first' }
    expect(extendInterruptedReply('first', [start, tail], 'run')).toBe('first second')
    expect(extendInterruptedReply('first s', [start, tail], 'run')).toBe('first second')
    expect(extendInterruptedReply('different', [start, tail], 'run')).toBeUndefined()
    expect(extendInterruptedReply('first', [{ ...start, executionId: 'child' }, tail], 'run')).toBeUndefined()
})

it('restores each verified reply from the database projection when Redis evidence is missing', async () => {
    const manager = new DataSource({ type: 'postgres' }).manager
    const thread = {
        threadId: 'thread',
        tenantId: randomUUID(),
        organizationId: randomUUID(),
        conversationId: randomUUID()
    }
    const owner = { version: 2 as const, executionId: 'run', ownerId: randomUUID(), claimId: randomUUID() }
    const reply = (content: string) => ({
        id: randomUUID(),
        role: 'ai',
        conversationId: thread.conversationId,
        executionId: owner.executionId,
        content
    })
    const first = reply('first reply')
    const active = reply('second reply')
    const ambiguous = reply('duplicate')
    const snapshot = {
        version: 1,
        threadId: thread.threadId,
        runId: owner.executionId,
        activeMessageId: active.id,
        segmentId: randomUUID(),
        cursor: '5-0',
        revision: 4,
        savedAt: new Date().toISOString(),
        messages: [
            first,
            ambiguous,
            { ...ambiguous, id: ambiguous.id.toUpperCase(), content: 'conflicting reply' },
            { ...reply('invalid'), id: 'not-a-uuid' },
            { ...reply('foreign'), conversationId: randomUUID() },
            active
        ]
    }
    jest.spyOn(manager, 'query').mockResolvedValue([{ snapshot }])
    const messages = manager.getRepository<{ id: string; status: string; content: string }>('chat_message')
    const find = jest
        .spyOn(messages, 'findOne')
        .mockResolvedValueOnce({ id: first.id, status: 'answering', content: 'first' })
        .mockResolvedValueOnce({ id: active.id, status: 'thinking', content: '' })
    const update = jest.spyOn(messages, 'update').mockResolvedValue({ affected: 1, raw: [], generatedMaps: [] })
    await recoverOrphanReply(manager, thread, owner)
    const { threadId, ...scope } = thread
    expect(find.mock.calls.map(([options]) => options.where)).toEqual(
        [first.id, active.id].map((id) => ({
            ...scope,
            createdInThreadId: threadId,
            executionId: 'run',
            role: 'ai',
            id
        }))
    )
    expect(update.mock.calls).toEqual([
        [{ id: first.id }, { content: first.content }],
        [{ id: active.id }, { content: active.content }]
    ])

    // An ambiguous active ID invalidates the anchor for the entire projection.
    snapshot.messages.push({ ...active })
    await recoverOrphanReply(manager, thread, owner)
    expect(find).toHaveBeenCalledTimes(2)
    expect(update).toHaveBeenCalledTimes(2)
})
