import { XpertAgentExecutionStatusEnum, type IChatMessage } from '@xpert-ai/contracts'
import type { EntityManager } from 'typeorm'
import { publicAssistantTranscript, publicHistoryMessages } from './public-assistant-conversations'

const result: IChatMessage = {
    role: 'ai',
    status: XpertAgentExecutionStatusEnum.SUCCESS,
    executionId: 'root',
    content: [
        { type: 'text', text: 'Progress', executionId: 'root' },
        { type: 'text', text: 'Final result', executionId: 'root' },
        { type: 'text', text: 'Internal subtask', parentExecutionId: 'root' },
        { type: 'text', text: 'Another agent', executionId: 'child' },
        { type: 'component', data: { type: 'action', args: 'Private arguments' } },
        { type: 'reasoning', text: 'Private reasoning' }
    ]
}

it('publishes only the final result for a completed task, without the dispatch prompt or nested outputs', () => {
    expect(publicHistoryMessages([{ role: 'human', content: 'Dispatch' }, result], 'task')).toEqual([
        { role: 'ai', text: 'Final result' }
    ])
})

it('applies ordinary project sharing rules, redaction and the root execution filter to direct chat', () => {
    expect(
        publicHistoryMessages(
            [
                { role: 'human', content: 'Please check test@example.org' },
                { role: 'human', content: 'Queued', followUpStatus: 'pending' },
                {
                    role: 'human',
                    content: 'Internal event',
                    messageEnvelope: {
                        version: 1,
                        presentation: 'message',
                        source: { type: 'automation', taskId: 'private' }
                    }
                },
                { ...result, status: XpertAgentExecutionStatusEnum.ERROR },
                result
            ],
            'conversation'
        )
    ).toEqual([
        { role: 'human', text: 'Please check [REDACTED]' },
        { role: 'ai', text: 'Progress\n\nFinal result' }
    ])
})

it.each([
    ['a new branch', { threadId: 'other' }],
    ['a new message', { headId: 'new' }],
    ['an edit', { revision: 2 }],
    ['a different root task', { executionId: 'other' }],
    ['the conversation leaving the authorized scope', null]
])('discards an in-flight transcript after %s', async (_reason, change) => {
    const current = {
        kind: 'task',
        id: 'chat',
        headId: 'head',
        threadId: 'thread',
        revision: 1,
        executionId: 'root'
    }
    const query = {
        innerJoin: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        getRawOne: jest
            .fn()
            .mockResolvedValueOnce(current)
            .mockResolvedValueOnce(change ? { ...current, ...change } : undefined)
    }
    const find = jest.fn().mockResolvedValue([result])
    const db = {
        createQueryBuilder: () => query,
        getRepository: () => ({ find })
    } as unknown as EntityManager
    const scope = { tenantId: 'tenant', organizationId: 'org', assistantId: 'assistant', projectId: 'project' }
    await expect(publicAssistantTranscript(db, scope, 'chat')).rejects.toMatchObject({ status: 404 })
    expect(find).toHaveBeenCalledTimes(1)
})
