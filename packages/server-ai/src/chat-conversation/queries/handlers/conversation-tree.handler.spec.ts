import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { ReadConversationTreeHandler } from './conversation-tree.handler'
import { ReadConversationTreeQuery } from '../conversation-tree.query'
import { WorkbenchAssistantConversationNavigationService } from '../../workbench-assistant-conversation-navigation.service'
import { ReadConversationTasksQuery } from '../../../xpert-project/queries/index'
import { treeParameters } from '../../project-tree/schema'

jest.mock('../../workbench-assistant-conversation-navigation.service', () => ({
    WorkbenchAssistantConversationNavigationService: class {}
}))
jest.mock('i18next', () => ({ t: (key: string) => key }))
jest.mock('@xpert-ai/plugin-sdk', () => ({
    RequestContext: { currentTenantId: () => 'tenant', getOrganizationId: () => 'org' }
}))

describe('Conversation tree authorization boundary', () => {
    const conversationId = 'd49d845f-bb65-4361-aa68-26c4fdcbb5a4',
        projectId = 'a2a95cfb-4be5-4489-b564-012841f019c7'
    const navigate = jest.fn(),
        execute = jest.fn(),
        sql = jest.fn()
    let handler: ReadConversationTreeHandler
    const input = () =>
        new ReadConversationTreeQuery(
            'host',
            { operation: 'conversation-tree', conversationId, projectId, section: 'tasks' },
            undefined,
            20
        )
    beforeEach(async () => {
        jest.resetAllMocks()
        navigate.mockResolvedValue({
            conversation: { id: conversationId, projectId, purpose: 'private', threadId: 'thread' }
        })
        execute.mockResolvedValue({ items: [], nextCursor: null })
        const module = await Test.createTestingModule({
            providers: [
                ReadConversationTreeHandler,
                { provide: DataSource, useValue: { query: sql } },
                {
                    provide: WorkbenchAssistantConversationNavigationService,
                    useValue: { resolveProjectRead: navigate }
                },
                { provide: QueryBus, useValue: { execute } }
            ]
        }).compile()
        handler = module.get(ReadConversationTreeHandler)
    })
    it('revalidates the host conversation before dispatching a scoped task query', async () => {
        await handler.execute(input())
        expect(navigate).toHaveBeenCalledWith(conversationId, 'host', projectId)
        expect(execute).toHaveBeenCalledWith(
            new ReadConversationTasksQuery(projectId, conversationId, 'host', undefined, 20)
        )
        expect(sql).not.toHaveBeenCalled()
    })
    it('reads the overview for the authorized conversation without opening an Assistant session', async () => {
        sql.mockResolvedValueOnce([])
        const overview = new ReadConversationTreeQuery('host', { ...input().input, section: 'overview' }, undefined, 20)
        expect((await handler.execute(overview)).items.map((item) => item.kind)).toEqual([
            'tasks',
            'executions',
            'outputs'
        ])
        expect(navigate).toHaveBeenCalledWith(conversationId, 'host', projectId)
        expect(execute).not.toHaveBeenCalled()
    })
    it('does not read children when the project grant is revoked', async () => {
        navigate.mockRejectedValueOnce(Error('revoked'))
        await expect(handler.execute(input())).rejects.toThrow('revoked')
        expect(execute).not.toHaveBeenCalled()
        expect(sql).not.toHaveBeenCalled()
    })
    it('rejects unbounded paging and forged tree shapes', async () => {
        await expect(handler.execute({ ...input(), limit: 100 })).rejects.toThrow()
        for (const patch of [
            { section: 'children' },
            { section: 'tasks', parentId: conversationId },
            { section: 'raw-logs' },
            { userId: conversationId }
        ])
            expect(treeParameters.safeParse({ ...input().input, ...patch }).success).toBe(false)
        expect(sql).not.toHaveBeenCalled()
    })
})
