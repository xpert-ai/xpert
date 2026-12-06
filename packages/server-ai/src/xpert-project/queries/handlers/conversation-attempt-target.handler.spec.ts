import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { ReadConversationAttemptTargetHandler } from './conversation-attempt-target.handler'
import { ReadConversationAttemptTargetQuery } from '../conversation-attempt-target.query'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { ResolveProjectTaskExecutionCommand } from '../../commands/index'

jest.mock('../../services/project-access.service', () => ({ XpertProjectAccessService: class {} }))
jest.mock('../../entities/project-task-execution.entity', () => ({ XpertProjectTaskExecution: class {} }))
jest.mock('i18next', () => ({ t: (key: string) => key }))
jest.mock('@xpert-ai/plugin-sdk', () => ({
    RequestContext: { currentTenantId: () => 'tenant', getOrganizationId: () => 'org', currentUserId: () => 'user' }
}))
describe('Conversation attempt canonical navigation', () => {
    const read = jest.fn(),
        access = jest.fn(),
        conversation = jest.fn(),
        resolve = jest.fn()
    const query = new ReadConversationAttemptTargetQuery('project', 'conversation', 'host', 'attempt')
    let handler: ReadConversationAttemptTargetHandler
    beforeEach(async () => {
        jest.resetAllMocks()
        read.mockResolvedValue({ id: 'attempt' })
        conversation.mockResolvedValue({ projectId: 'project', purpose: 'private' })
        resolve.mockResolvedValue({
            projectId: 'project',
            conversationId: 'conversation',
            threadId: 'thread',
            agentExecutionId: 'execution',
            xpertId: 'assistant'
        })
        const module = await Test.createTestingModule({
            providers: [
                ReadConversationAttemptTargetHandler,
                { provide: DataSource, useValue: { getRepository: () => ({ findOne: read }) } },
                { provide: XpertProjectAccessService, useValue: { assertCanReadXpert: access } },
                { provide: QueryBus, useValue: { execute: conversation } },
                { provide: CommandBus, useValue: { execute: resolve } }
            ]
        }).compile()
        handler = module.get(ReadConversationAttemptTargetHandler)
    })
    it('scopes the exact attempt and delegates canonical execution authorization to its owner', async () => {
        expect(await handler.execute(query)).toMatchObject({
            target: 'assistant.execution',
            executionId: 'execution',
            threadId: 'thread'
        })
        expect(read).toHaveBeenCalledWith({
            where: {
                id: 'attempt',
                conversationId: 'conversation',
                projectId: 'project',
                tenantId: 'tenant',
                organizationId: 'org'
            },
            select: { id: true }
        })
        expect(resolve).toHaveBeenCalledWith(
            new ResolveProjectTaskExecutionCommand(
                { projectId: 'project', actor: { tenantId: 'tenant', organizationId: 'org', userId: 'user' } },
                { kind: 'task_execution', taskExecutionId: 'attempt' }
            )
        )
    })
    it('denies cross-conversation or revoked project references before resolution', async () => {
        read.mockResolvedValueOnce(null)
        await expect(handler.execute(query)).rejects.toThrow()
        expect(resolve).not.toHaveBeenCalled()
        access.mockRejectedValueOnce(Error('revoked'))
        await expect(handler.execute(query)).rejects.toThrow('revoked')
    })
    it('preserves private invocation denial and never falls back to public execution navigation', async () => {
        resolve.mockRejectedValueOnce(Error('private invocation'))
        await expect(handler.execute(query)).rejects.toThrow('private invocation')
    })
    it('uses an authorized invocation view without returning invocation payloads', async () => {
        resolve.mockResolvedValueOnce({
            kind: 'runtime_invocation',
            projectId: 'project',
            taskId: 'task',
            taskExecutionId: 'attempt',
            invocationId: 'invocation',
            codingInvocationId: 'invocation'
        })
        const result = await handler.execute(query)
        expect(result).toMatchObject({ target: 'assistant.project', selectionId: 'invocation' })
        expect(result).not.toHaveProperty('executionId')
    })
})
