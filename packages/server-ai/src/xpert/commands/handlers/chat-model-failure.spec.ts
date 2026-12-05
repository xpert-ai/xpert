jest.mock('../../xpert.service', () => ({ XpertService: class {} }))
jest.mock('../../../assistant-binding/assistant-binding.service', () => ({ AssistantBindingService: class {} }))
jest.mock('../../../chat-conversation/thread-run-control.service', () => ({
    ThreadRunControlService: class {},
    threadGraphRevision: jest.requireActual('../../../chat-conversation/thread-graph-revision').threadGraphRevision,
    threadControlConflict: (_key: string, message: string) =>
        new (jest.requireActual('@nestjs/common').ConflictException)(message)
}))

import type { CommandBus, QueryBus } from '@nestjs/cqrs'
import {
    ChatMessageEventTypeEnum,
    IXpert,
    IXpertAgentExecution,
    XpertAgentExecutionStatusEnum,
    XpertTypeEnum
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { lastValueFrom, of, throwError, toArray } from 'rxjs'
import { ChatConversationUpsertCommand } from '../../../chat-conversation/commands/upsert.command'
import { ChatMessageUpsertCommand } from '../../../chat-message/commands/upsert.command'
import { CreateMemoryStoreCommand } from '../../../shared/commands/create-memory-store.command'
import { XpertAgentChatCommand } from '../../../xpert-agent/commands/chat.command'
import { XpertAgentInvokeCommand } from '../../../xpert-agent/commands/invoke.command'
import { XpertAgentChatHandler } from '../../../xpert-agent/commands/handlers/chat.handler'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands/upsert.command'
import { XpertAgentExecutionOneQuery } from '../../../xpert-agent-execution/queries/get-one.query'
import { XpertChatCommand } from '../chat.command'
import { XpertChatHandler } from './chat.handler'

describe('Assistant model failure propagation', () => {
    afterEach(() => jest.restoreAllMocks())

    it.each([true, false])('persists model failure=%s consistently for Agent, message and thread', async (fails) => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        jest.spyOn(console, 'error').mockImplementation(() => undefined)
        const providerError = new Error('Provider rejected the model request')
        const expectedStatus = fails ? XpertAgentExecutionStatusEnum.ERROR : XpertAgentExecutionStatusEnum.SUCCESS
        const expectedError = fails ? providerError.message : null
        const xpert: IXpert = {
            id: 'xpert-1',
            slug: 'assistant',
            name: 'Assistant',
            type: XpertTypeEnum.Agent,
            graph: { nodes: [], connections: [] },
            agent: { key: 'agent-1' },
            workspaceId: 'workspace-1'
        }
        let execution: IXpertAgentExecution = { id: 'execution-1', threadId: 'thread-1' }
        const persistedMessages: ChatMessageUpsertCommand['entity'][] = []
        const commandBus = { execute: jest.fn() }
        const queryBus = {
            execute: jest.fn(async (query: unknown) => {
                if (query instanceof XpertAgentExecutionOneQuery) return execution
                return null
            })
        }
        const agentHandler = new XpertAgentChatHandler(
            commandBus as unknown as CommandBus,
            queryBus as unknown as QueryBus
        )
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof CreateMemoryStoreCommand) return null
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [],
                    title: null,
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                execution = { ...execution, ...command.execution }
                return execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                const message = {
                    id: command.entity.role === 'human' ? 'human-1' : 'ai-1',
                    ...command.entity
                }
                persistedMessages.push(structuredClone(message))
                return message
            }
            if (command instanceof XpertAgentChatCommand) return agentHandler.execute(command)
            if (command instanceof XpertAgentInvokeCommand) {
                return fails ? throwError(() => providerError) : of('')
            }
            throw new Error('Unexpected command')
        })
        const threads = {
            ensurePrimary: jest.fn().mockResolvedValue({ id: 'thread-1' }),
            hydrateConversationMessages: jest.fn(),
            advanceHead: jest.fn(),
            updateRuntimeState: jest.fn()
        }
        const handler = new XpertChatHandler(
            { findOneForRuntime: jest.fn().mockResolvedValue(xpert) } as never,
            {
                getBinding: jest.fn().mockResolvedValue({ assistantId: xpert.id }),
                getUserPreferenceByAssistantId: jest.fn().mockResolvedValue(null)
            } as never,
            commandBus as unknown as CommandBus,
            queryBus as unknown as QueryBus,
            { getByConversationId: jest.fn().mockResolvedValue(null) } as never,
            { getAccessiblePublishedXpertFamilyIds: jest.fn(async (id: string) => [id]) } as never,
            undefined,
            undefined,
            undefined,
            threads as never
        )
        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: { clientMessageId: 'client-1', input: { input: 'Hello' } }
                },
                { xpertId: xpert.id }
            )
        )
        const events = await lastValueFrom(stream.pipe(toArray()))

        expect(execution).toMatchObject({ status: expectedStatus, error: expectedError })
        expect(persistedMessages.filter(({ role }) => role === 'ai').at(-1)).toMatchObject({
            status: expectedStatus,
            error: expectedError
        })
        expect(threads.updateRuntimeState).toHaveBeenLastCalledWith(
            'thread-1',
            fails ? 'error' : 'idle',
            expectedError,
            null
        )
        expect(events).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    data: expect.objectContaining({
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: expect.objectContaining({ status: expectedStatus, error: expectedError })
                    })
                }),
                expect.objectContaining({
                    data: expect.objectContaining({
                        event: ChatMessageEventTypeEnum.ON_MESSAGE_END,
                        data: expect.objectContaining({ status: expectedStatus, error: expectedError })
                    })
                })
            ])
        )
    })
})
