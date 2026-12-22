import { PROJECT_CONTEXT, projectContextPrompt } from '../../../shared/agent/project-context'
import { threadGraphRevision } from '../../../chat-conversation/thread-graph-revision'
jest.mock('../../../chat-conversation/thread-run-control.service', () => ({
    ThreadRunControlService: class {},
    threadGraphRevision: jest.requireActual('../../../chat-conversation/thread-graph-revision').threadGraphRevision,
    threadControlConflict: (_key: string, message: string) =>
        new (jest.requireActual('@nestjs/common').ConflictException)(message)
}))

jest.mock('../../xpert.service', () => ({
    XpertService: class {}
}))
jest.mock('../../../assistant-binding/assistant-binding.service', () => ({
    AssistantBindingService: class {}
}))
jest.mock('@xpert-ai/contracts', () => {
    const actual = jest.requireActual('@xpert-ai/contracts')
    return {
        ...actual,
        createMessageAppendContextTracker: () => ({
            resolve: () => ({
                messageContext: undefined
            }),
            reset: () => undefined
        }),
        stringifyMessageContent: (value: unknown) => (typeof value === 'string' ? value : String(value ?? ''))
    }
})

import { of, lastValueFrom, toArray } from 'rxjs'
import {
    ChatMessageEventTypeEnum,
    ChatMessageTypeEnum,
    type TChatRequest,
    type IXpert,
    XpertAgentExecutionStatusEnum,
    XpertTypeEnum
} from '@xpert-ai/contracts'
import { UploadFileCommand } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { ChatConversationUpsertCommand } from '../../../chat-conversation/commands/upsert.command'
import type { ChatConversationGoalService } from '../../../chat-conversation/goal'
import { ChatMessageUpsertCommand } from '../../../chat-message/commands/upsert.command'
import { CopilotCheckpointGetMetadataQuery } from '../../../copilot-checkpoint/queries'
import {
    AttachFileToConversationCommand,
    CreateFileAssetCommand,
    EnqueueFileParseCommand,
    ResolveAuthorizedFileAssetQuery
} from '../../../file-understanding'
import { CreateMemoryStoreCommand } from '../../../shared/commands/create-memory-store.command'
import type { TRuntimeCapabilitiesSelection } from '../../../shared/agent/runtime-capabilities'
import { XpertAgentChatCommand } from '../../../xpert-agent/commands/chat.command'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands/upsert.command'
import { XpertAgentExecutionOneQuery } from '../../../xpert-agent-execution/queries/get-one.query'
import { XpertChatCommand } from '../chat.command'
import { XpertChatHandler } from './chat.handler'

type XpertChatCommandOptions = NonNullable<ConstructorParameters<typeof XpertChatCommand>[1]>

describe('XpertChatHandler', () => {
    let xpertService: { findOneForRuntime: jest.Mock }
    let assistantBindingService: {
        getBinding: jest.Mock
        getUserPreferenceByAssistantId: jest.Mock
    }
    let commandBus: { execute: jest.Mock }
    let queryBus: { execute: jest.Mock }
    let goalService: Pick<ChatConversationGoalService, 'getByConversationId'>
    let redisSseStreamService: { wrapChatStream: jest.Mock }
    let projectService: { assertRuntimeAccess: jest.Mock }
    let publishedXpertAccessService: { getAccessiblePublishedXpertFamilyIds: jest.Mock }
    let handler: XpertChatHandler
    let currentUserIdSpy: jest.SpyInstance

    const xpert = {
        id: 'xpert-1',
        graph: { nodes: [], connections: [] },
        workspaceId: 'workspace-1',
        agent: {
            key: 'agent-1'
        },
        memory: null,
        features: {},
        agentConfig: {}
    } as any

    it.each([undefined, 'conversation-1'])(
        'rejects an inactive Assistant before writing chat history (%s)',
        async (conversationId) => {
            xpertService.findOneForRuntime.mockResolvedValueOnce({ ...xpert, active: false })
            await expect(
                handler.execute(
                    new XpertChatCommand(
                        { action: 'send', conversationId, message: { input: { input: 'Continue' } } },
                        { xpertId: xpert.id }
                    )
                )
            ).rejects.toBeInstanceOf(ForbiddenException)
            expect(commandBus.execute).not.toHaveBeenCalled()
            expect(assistantBindingService.getUserPreferenceByAssistantId).not.toHaveBeenCalled()
        }
    )

    it.each(['queue', 'steer'] as const)('rejects follow-up %s to an inactive Assistant', async (mode) => {
        queryBus.execute.mockResolvedValue({
            id: 'conversation-1',
            xpertId: xpert.id,
            createdById: 'user-1',
            threadId: 'thread-1',
            status: XpertAgentExecutionStatusEnum.RUNNING,
            messages: []
        })
        xpertService.findOneForRuntime.mockResolvedValueOnce({ ...xpert, active: false })
        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'follow_up',
                        conversationId: 'conversation-1',
                        mode,
                        message: { input: { input: 'Continue' } }
                    },
                    { xpertId: xpert.id }
                )
            )
        ).rejects.toBeInstanceOf(ForbiddenException)
        expect(xpertService.findOneForRuntime).toHaveBeenCalledWith(xpert.id, expect.anything())
        expect(commandBus.execute).not.toHaveBeenCalled()
    })

    beforeAll(() => {
        currentUserIdSpy = jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
    })

    afterAll(() => {
        currentUserIdSpy.mockRestore()
    })

    beforeEach(() => {
        xpertService = {
            findOneForRuntime: jest.fn().mockResolvedValue(xpert)
        }
        assistantBindingService = {
            getBinding: jest.fn().mockResolvedValue({
                assistantId: 'xpert-1'
            }),
            getUserPreferenceByAssistantId: jest.fn().mockResolvedValue({
                soul: '# Rules',
                profile: '# Profile',
                toolPreferences: {
                    version: 1,
                    toolsets: {
                        'toolset-1': {
                            toolsetName: 'Toolset 1',
                            disabledTools: ['search']
                        }
                    },
                    skills: {
                        'workspace-1': {
                            workspaceId: 'workspace-1',
                            disabledSkillIds: ['skill-2']
                        }
                    }
                }
            })
        }
        commandBus = {
            execute: jest.fn()
        }
        queryBus = {
            execute: jest.fn()
        }
        goalService = {
            getByConversationId: jest.fn().mockResolvedValue(null)
        }
        redisSseStreamService = {
            wrapChatStream: jest.fn((stream) => stream)
        }
        projectService = {
            assertRuntimeAccess: jest.fn().mockResolvedValue({ id: 'project-1' })
        }
        publishedXpertAccessService = {
            getAccessiblePublishedXpertFamilyIds: jest.fn(async (id: string) => [id])
        }

        handler = new XpertChatHandler(
            xpertService as any,
            assistantBindingService as any,
            commandBus as any,
            queryBus as any,
            goalService as unknown as ChatConversationGoalService,
            publishedXpertAccessService as any,
            redisSseStreamService as any,
            projectService as any
        )
    })

    function createHandlerWithModelSelection(assistantModelSelectionService: { resolveSelection: jest.Mock }) {
        return new XpertChatHandler(
            xpertService as never,
            assistantBindingService as never,
            commandBus as never,
            queryBus as never,
            goalService as unknown as ChatConversationGoalService,
            publishedXpertAccessService as never,
            redisSseStreamService as never,
            projectService as never,
            undefined,
            undefined,
            assistantModelSelectionService as never
        )
    }

    function mockSuccessfulSendCommands() {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return !command.entity.id
                    ? {
                          id: 'conversation-1',
                          threadId: 'thread-1',
                          messages: [],
                          status: command.entity.status,
                          title: null,
                          options: command.entity.options
                      }
                    : command.entity
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return command.execution.status === XpertAgentExecutionStatusEnum.RUNNING
                    ? { id: 'execution-1', threadId: 'thread-1' }
                    : command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return {
                    ...(command.entity.role === 'human'
                        ? { id: 'human-1' }
                        : command.entity.role === 'ai' && command.entity.status === 'thinking'
                          ? { id: 'ai-1' }
                          : {}),
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })
    }

    async function executeQueuedFollowUp(
        xpertType: XpertTypeEnum,
        assistantModelSelectionService: { resolveSelection: jest.Mock },
        isDraft = false,
        active = true
    ) {
        xpertService.findOneForRuntime.mockResolvedValue({
            ...xpert,
            type: xpertType,
            active
        })
        queryBus.execute.mockResolvedValue({
            id: 'conversation-1',
            xpertId: 'xpert-1',
            createdById: 'user-1',
            threadId: 'thread-1',
            status: XpertAgentExecutionStatusEnum.RUNNING,
            messages: []
        })
        commandBus.execute.mockImplementation(async (command: unknown) =>
            command instanceof ChatMessageUpsertCommand ? command.entity : null
        )
        handler = createHandlerWithModelSelection(assistantModelSelectionService)

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'follow_up',
                    conversationId: 'conversation-1',
                    mode: 'queue',
                    message: {
                        clientMessageId: 'follow-up-1',
                        input: { input: 'Continue later' }
                    }
                },
                { xpertId: 'xpert-1', isDraft } as XpertChatCommandOptions
            )
        )

        return lastValueFrom(stream.pipe(toArray()))
    }

    it('continues the original project request on the same branch without writing another human message', async () => {
        const human = { id: 'question', role: 'human', content: 'Make the dashboard' }
        const previous = { id: 'choice', role: 'ai', parentId: human.id, content: 'Confirm the project' }
        const conversation = {
            id: 'conversation-1',
            createdById: 'user-1',
            xpertId: xpert.id,
            projectId: 'project-1',
            threadId: 'main-thread',
            messages: [human, previous],
            options: {}
        }
        queryBus.execute.mockResolvedValue(conversation)
        mockSuccessfulSendCommands()
        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    conversationId: conversation.id,
                    projectId: conversation.projectId,
                    message: { input: { input: human.content } }
                },
                {
                    xpertId: xpert.id,
                    threadId: 'side-thread',
                    isDerivedThread: true,
                    projectId: conversation.projectId,
                    once: true,
                    execution: { id: 'continuation' },
                    continuation: {
                        sourceMessageId: human.id,
                        confirmation: { name: 'selection', content: 'Confirmed' }
                    }
                }
            )
        )
        await lastValueFrom(stream.pipe(toArray()))
        const writes = commandBus.execute.mock.calls.map(([command]) => command)
        expect(
            writes.filter((command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human')
        ).toHaveLength(0)
        expect(writes).toContainEqual(
            expect.objectContaining({ entity: expect.objectContaining({ role: 'ai', parent: previous }) })
        )
        const agent = writes.find((command) => command instanceof XpertAgentChatCommand)
        expect(agent.options).toMatchObject({
            projectId: conversation.projectId,
            thread_id: 'side-thread',
            inputMessageId: undefined
        })
        expect(agent.state.human.input).toBe(human.content)
    })

    it('admits a direct root run before starting a graph that persists recovery checkpoints', async () => {
        mockSuccessfulSendCommands()
        const runControl = { start: jest.fn(), finish: jest.fn().mockResolvedValue('idle') }
        handler = new XpertChatHandler(
            xpertService as never,
            assistantBindingService as never,
            commandBus as never,
            queryBus as never,
            goalService as never,
            publishedXpertAccessService as never,
            redisSseStreamService as never,
            projectService as never,
            undefined,
            undefined,
            undefined,
            runControl as never
        )
        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: { input: { input: 'Update the shared document' } }
                },
                { xpertId: 'xpert-1', from: 'debugger' }
            )
        )
        expect(runControl.start).toHaveBeenCalledWith('thread-1', 'execution-1', undefined)
        await lastValueFrom(stream.pipe(toArray()))
        const graphCall = commandBus.execute.mock.calls.findIndex(
            ([command]) => command instanceof XpertAgentChatCommand
        )
        expect(runControl.start.mock.invocationCallOrder[0]).toBeLessThan(
            commandBus.execute.mock.invocationCallOrder[graphCall]
        )
    })

    it('does not require an Assistant primary model for a knowledge pipeline run', async () => {
        const assistantModelSelectionService = {
            resolveSelection: jest.fn().mockRejectedValue(new Error('Assistant primary model is not configured'))
        }
        xpertService.findOneForRuntime.mockResolvedValue({
            ...xpert,
            type: XpertTypeEnum.Knowledge
        })
        handler = createHandlerWithModelSelection(assistantModelSelectionService)
        mockSuccessfulSendCommands()

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: {
                        clientMessageId: 'knowledge-run-1',
                        input: { input: 'Process the knowledge document' }
                    }
                },
                {
                    xpertId: 'xpert-1',
                    from: 'knowledge'
                } as XpertChatCommandOptions
            )
        )

        await expect(lastValueFrom(stream.pipe(toArray()))).resolves.toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    data: expect.objectContaining({ event: ChatMessageEventTypeEnum.ON_CONVERSATION_END })
                })
            ])
        )
        expect(assistantModelSelectionService.resolveSelection).not.toHaveBeenCalled()
    })

    it('keeps resolving the Assistant primary model for queued Agent follow-ups', async () => {
        const assistantModelSelectionService = {
            resolveSelection: jest.fn().mockResolvedValue({ id: 'model-1' })
        }

        await expect(executeQueuedFollowUp(XpertTypeEnum.Agent, assistantModelSelectionService)).resolves.toEqual([])
        expect(assistantModelSelectionService.resolveSelection).toHaveBeenCalledWith(
            expect.objectContaining({ type: XpertTypeEnum.Agent }),
            { explicitModelId: undefined }
        )
    })

    it('keeps queued draft follow-ups on the draft graph model configuration', async () => {
        const assistantModelSelectionService = {
            resolveSelection: jest.fn().mockRejectedValue(new Error('must not resolve a published model override'))
        }

        await expect(
            executeQueuedFollowUp(XpertTypeEnum.Agent, assistantModelSelectionService, true, false)
        ).resolves.toEqual([])
        expect(assistantModelSelectionService.resolveSelection).not.toHaveBeenCalled()
    })

    it('keeps draft sends on the draft graph model configuration', async () => {
        const assistantModelSelectionService = {
            resolveSelection: jest.fn().mockRejectedValue(new Error('must not resolve a published model override'))
        }
        handler = createHandlerWithModelSelection(assistantModelSelectionService)
        mockSuccessfulSendCommands()

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: {
                        clientMessageId: 'draft-run-1',
                        input: { input: 'Preview the draft' }
                    }
                },
                {
                    xpertId: 'xpert-1',
                    isDraft: true
                } as XpertChatCommandOptions
            )
        )

        await expect(lastValueFrom(stream.pipe(toArray()))).resolves.toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    data: expect.objectContaining({ event: ChatMessageEventTypeEnum.ON_CONVERSATION_END })
                })
            ])
        )
        expect(assistantModelSelectionService.resolveSelection).not.toHaveBeenCalled()
        const agentCommand = commandBus.execute.mock.calls
            .map(([command]) => command)
            .find((command) => command instanceof XpertAgentChatCommand) as XpertAgentChatCommand
        expect(agentCommand.options).toEqual(
            expect.objectContaining({
                isDraft: true
            })
        )
        expect(agentCommand.options.primaryCopilotModel).toBeUndefined()
    })

    it('does not require an Assistant primary model for queued knowledge pipeline follow-ups', async () => {
        const assistantModelSelectionService = {
            resolveSelection: jest.fn().mockRejectedValue(new Error('Assistant primary model is not configured'))
        }

        await expect(executeQueuedFollowUp(XpertTypeEnum.Knowledge, assistantModelSelectionService)).resolves.toEqual(
            []
        )
        expect(assistantModelSelectionService.resolveSelection).not.toHaveBeenCalled()
    })

    it('retains voice delegation for runtime retry without advertising a submitted human message', async () => {
        mockSuccessfulSendCommands()
        const messageEnvelope = {
            version: 1 as const,
            source: { type: 'voice' as const, sessionId: 'session' },
            presentation: 'runtime' as const,
            correlation: { taskId: 'task' }
        }
        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: { clientMessageId: 'task', input: { input: 'Internal request and context' } }
                },
                { xpertId: 'xpert-1', messageEnvelope }
            )
        )
        const events = await lastValueFrom(stream.pipe(toArray()))
        const persisted = commandBus.execute.mock.calls
            .map(([command]) => command)
            .find(
                (command): command is ChatMessageUpsertCommand =>
                    command instanceof ChatMessageUpsertCommand && command.entity.role === 'human'
            )
        expect(persisted?.entity.messageEnvelope).toEqual(messageEnvelope)
        const started = events.find((event) => event.data.event === ChatMessageEventTypeEnum.ON_CONVERSATION_START)
        expect(started?.data.data).not.toHaveProperty('userMessage')
        const messageStart = events.find((event) => event.data.event === ChatMessageEventTypeEnum.ON_MESSAGE_START)
        expect(messageStart?.data.data).not.toHaveProperty('parent')
        expect(events.some((event) => event.data.event === ChatMessageEventTypeEnum.ON_MESSAGE_START)).toBe(true)
    })

    it.each(['runtime', 'message', 'event'] as const)(
        'persists Agent provenance and applies %s presentation to live acknowledgments',
        async (presentation) => {
            mockSuccessfulSendCommands()
            const messageEnvelope = {
                version: 1 as const,
                source: { type: 'agent' as const, xpertId: 'sender', agentKey: 'worker' },
                presentation,
                correlation: { invocationId: 'invocation' }
            }
            const stream = await handler.execute(
                new XpertChatCommand(
                    {
                        action: 'send',
                        message: { clientMessageId: 'agent-message', input: { input: 'Agent request' } }
                    },
                    { xpertId: 'xpert-1', messageEnvelope }
                )
            )
            const events = await lastValueFrom(stream.pipe(toArray()))
            const persisted = commandBus.execute.mock.calls
                .map(([command]) => command)
                .find(
                    (command): command is ChatMessageUpsertCommand =>
                        command instanceof ChatMessageUpsertCommand && command.entity.role === 'human'
                )
            expect(persisted?.entity.messageEnvelope).toEqual(messageEnvelope)
            const started = events.find((event) => event.data.event === ChatMessageEventTypeEnum.ON_CONVERSATION_START)
            if (presentation === 'runtime') expect(started?.data.data).not.toHaveProperty('userMessage')
            else expect(started?.data.data).toHaveProperty('userMessage.messageEnvelope', messageEnvelope)
        }
    )

    it('creates a new conversation, human message, ai placeholder and execution for send', async () => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                if (!command.entity.id) {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        messages: [],
                        status: command.entity.status,
                        title: null,
                        options: command.entity.options
                    }
                }
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    status: command.entity.status,
                    title: command.entity.title,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: command.entity.options
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.role === 'human') {
                    return {
                        id: 'human-1',
                        ...command.entity
                    }
                }
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-1',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS,
                            title: 'Generated title'
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Hello world'
                        }
                    }
                },
                {
                    xpertId: 'xpert-1',
                    agentKey: 'agent-specialist',
                    from: 'wechat',
                    fromEndUserId: 'wxid-user',
                    runtimePrincipal: {
                        type: 'assistant',
                        xpertId: 'xpert-1',
                        sourceIntegrationId: 'integration-1'
                    },
                    integrationId: 'integration-1',
                    channelType: 'wechat_personal',
                    channelSource: 'wechat_webhook',
                    channelUserId: 'wxid-user',
                    contactId: 'room-1@chatroom',
                    chatId: 'room-1@chatroom',
                    chatType: 'group',
                    senderId: 'wxid-user',
                    sourceMessageLogIds: ['inbound-log-1', 'inbound-log-1', 'inbound-log-2'],
                    handoffMessageId: 'handoff-1',
                    handoffTraceId: 'trace-1',
                    streamPersistence: {
                        transport: 'redis-stream'
                    }
                }
            )
        )

        const events = await lastValueFrom(stream.pipe(toArray()))

        expect(events.map((event) => event.data.event)).toEqual(
            expect.arrayContaining([
                ChatMessageEventTypeEnum.ON_CONVERSATION_START,
                ChatMessageEventTypeEnum.ON_MESSAGE_START,
                ChatMessageEventTypeEnum.ON_MESSAGE_END,
                ChatMessageEventTypeEnum.ON_CONVERSATION_END
            ])
        )
        expect(redisSseStreamService.wrapChatStream).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                target: expect.objectContaining({
                    transport: 'redis-stream'
                }),
                threadId: 'thread-1',
                runId: 'execution-1'
            })
        )

        expect(commands.some((command) => command instanceof ChatConversationUpsertCommand && !command.entity.id)).toBe(
            true
        )
        const createConversationCommand = commands.find(
            (command) => command instanceof ChatConversationUpsertCommand && !command.entity.id
        ) as ChatConversationUpsertCommand
        expect(createConversationCommand.entity.sourceAudit).toEqual({
            sourceIntegrationId: 'integration-1',
            channelType: 'wechat',
            sourceMessageLogIds: ['inbound-log-1', 'inbound-log-2']
        })
        expect(commands).toContainEqual(
            expect.objectContaining({
                entity: expect.objectContaining({ id: 'conversation-1', title: 'Generated title' })
            })
        )
        expect(events).toContainEqual(
            expect.objectContaining({
                data: expect.objectContaining({
                    event: ChatMessageEventTypeEnum.ON_CONVERSATION_END,
                    data: expect.objectContaining({ title: 'Generated title' })
                })
            })
        )
        expect(
            commands.some((command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human')
        ).toBe(true)
        const humanMessageCommand = commands.find(
            (command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human'
        ) as ChatMessageUpsertCommand
        expect(humanMessageCommand.entity.id).toBeUndefined()
        expect(
            commands.some(
                (command) =>
                    command instanceof ChatMessageUpsertCommand &&
                    command.entity.role === 'ai' &&
                    command.entity.status === 'thinking'
            )
        ).toBe(true)
        const runningExecutionCommand = commands.find(
            (command) =>
                command instanceof XpertAgentExecutionUpsertCommand &&
                command.execution.status === XpertAgentExecutionStatusEnum.RUNNING
        ) as XpertAgentExecutionUpsertCommand
        expect(runningExecutionCommand).toBeDefined()
        expect(runningExecutionCommand.execution.agentKey).toBe('agent-specialist')
        expect(runningExecutionCommand.execution.metadata).toEqual(
            expect.objectContaining({
                triggerSource: 'integration',
                sourceIntegrationId: 'integration-1',
                integrationId: 'integration-1',
                channelType: 'wechat',
                channelSource: 'wechat_webhook',
                from: 'wechat',
                fromEndUserId: 'wxid-user',
                channelUserId: 'wxid-user',
                contactId: 'room-1@chatroom',
                chatId: 'room-1@chatroom',
                chatType: 'group',
                senderId: 'wxid-user',
                sourceMessageLogIds: ['inbound-log-1', 'inbound-log-2'],
                handoffMessageId: 'handoff-1',
                handoffTraceId: 'trace-1',
                runtimePrincipalType: 'assistant',
                runtimePrincipalXpertId: 'xpert-1'
            })
        )

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.options.resume).toBeUndefined()
        expect(agentCommand.agentKey).toBe('agent-specialist')
        expect(agentCommand.state.sys).toEqual(
            expect.objectContaining({
                soul: '# Rules',
                profile: '# Profile'
            })
        )
        expect(agentCommand.state.selectedSkillWorkspaceId).toBe('workspace-1')
        expect(agentCommand.state.disabledSkillIds).toEqual(['skill-2'])
        expect(agentCommand.state.skillSelectionMode).toBe('workspace_blacklist')
        expect(agentCommand.options.toolPreferences).toEqual({
            version: 1,
            toolsets: {
                'toolset-1': {
                    toolsetName: 'Toolset 1',
                    disabledTools: ['search']
                }
            },
            skills: {
                'workspace-1': {
                    workspaceId: 'workspace-1',
                    disabledSkillIds: ['skill-2']
                }
            }
        })
    })

    it('streams successfully from a Nest forwardRef placeholder populated with Object.assign', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                if (!command.entity.id) {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        messages: [],
                        status: command.entity.status,
                        title: null,
                        options: command.entity.options
                    }
                }
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    status: command.entity.status,
                    title: command.entity.title,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: command.entity.options
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return command.execution.status === XpertAgentExecutionStatusEnum.RUNNING
                    ? { id: 'execution-1', threadId: 'thread-1' }
                    : command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return {
                    ...(command.entity.role === 'human'
                        ? { id: 'human-1' }
                        : command.entity.role === 'ai' && command.entity.status === 'thinking'
                          ? { id: 'ai-1' }
                          : {}),
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })
        const nestPlaceholder = Object.assign(Object.create(XpertChatHandler.prototype) as XpertChatHandler, handler)

        const stream = await nestPlaceholder.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: {
                        clientMessageId: 'client-forward-ref',
                        input: { input: 'Hello from the placeholder' }
                    }
                },
                { xpertId: 'xpert-1' } as XpertChatCommandOptions
            )
        )

        await expect(lastValueFrom(stream.pipe(toArray()))).resolves.toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    data: expect.objectContaining({ event: ChatMessageEventTypeEnum.ON_CONVERSATION_END })
                })
            ])
        )
    })

    it('persists the active goal objective for marked internal goal runs', async () => {
        const commands: unknown[] = []
        goalService.getByConversationId = jest.fn().mockResolvedValue({
            id: 'goal-1',
            conversationId: 'conversation-1',
            objective: '创建一个工作区技能，名字叫“请假申请整理助手”。'
        })
        commandBus.execute.mockImplementation(async (command: unknown) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                if (!command.entity.id) {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        messages: [],
                        status: command.entity.status,
                        title: 'Continue working toward the active goal.',
                        options: command.entity.options
                    }
                }
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    status: command.entity.status,
                    title: command.entity.title,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: command.entity.options
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.role === 'human') {
                    return {
                        id: 'human-1',
                        ...command.entity
                    }
                }
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-1',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Continue working toward the active goal.',
                            xpertInternalGoalRun: true
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                } as XpertChatCommandOptions
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const humanMessageCommand = commands.find(
            (command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human'
        ) as ChatMessageUpsertCommand
        const finalConversationCommand = commands
            .filter((command) => command instanceof ChatConversationUpsertCommand && command.entity.id)
            .at(-1) as ChatConversationUpsertCommand

        expect(humanMessageCommand.entity.content).toBe('创建一个工作区技能，名字叫“请假申请整理助手”。')
        expect(humanMessageCommand.entity.content).not.toBe('Continue working toward the active goal.')
        expect(humanMessageCommand.entity.thirdPartyMessage).toMatchObject({
            internalGoalRun: true
        })
        expect(finalConversationCommand.entity.title).toBe('创建一个工作区技能，名字叫“请假申请整理助手”。')
    })

    it('does not persist ChatKit file attachment ids as FileAsset relations', async () => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [],
                    status: command.entity.status,
                    title: null,
                    options: command.entity.options
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return {
                    id: `${command.entity.role}-1`,
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const chatKitAttachment = {
            type: 'file',
            id: '1780307484176_4z5k3xian',
            name: 'report.pdf',
            mimeType: 'application/pdf'
        }

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Read this file',
                            files: [chatKitAttachment]
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                }
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const humanMessageCommand = commands.find(
            (command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human'
        ) as ChatMessageUpsertCommand

        expect(humanMessageCommand.entity.attachments).toEqual([chatKitAttachment])
        expect(humanMessageCommand.entity.fileAssets).toBeUndefined()
    })

    it('does not persist legacy v1 file upload ids passed as fileId as FileAsset relations', async () => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [],
                    status: command.entity.status,
                    title: null,
                    options: command.entity.options
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return {
                    id: `${command.entity.role}-1`,
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const legacyV1File = {
            id: '1780307483877_7txra10ja',
            fileId: '1780307483877_7txra10ja',
            name: 'resumes.zip',
            type: 'application/zip',
            originalName: 'resumes.zip',
            mimeType: 'application/zip'
        }

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Read this file',
                            files: [legacyV1File]
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                }
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const humanMessageCommand = commands.find(
            (command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human'
        ) as ChatMessageUpsertCommand

        expect(humanMessageCommand.entity.attachments).toEqual([legacyV1File])
        expect(humanMessageCommand.entity.fileAssets).toBeUndefined()
    })

    it('persists workspace-backed FileAsset handles only as fileAssets', async () => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof AttachFileToConversationCommand) {
                return command.input
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    projectId: command.entity.projectId ?? 'project-1',
                    messages: [],
                    status: command.entity.status,
                    title: null,
                    options: command.entity.options ?? {}
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return {
                    id: `${command.entity.role}-1`,
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const workspaceFile = {
            id: 'file-asset-workspace-1',
            fileId: 'file-asset-workspace-1',
            fileAssetId: 'file-asset-workspace-1',
            filePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
            workspacePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
            originalName: 'contract.docx',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        }
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof ResolveAuthorizedFileAssetQuery) {
                return {
                    asset: {
                        ...workspaceFile,
                        status: 'ready',
                        capabilities: []
                    }
                }
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    projectId: 'project-1',
                    sandboxEnvironmentId: 'environment-1',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: '这讲的什么内容',
                            files: [workspaceFile]
                        }
                    }
                },
                {
                    xpertId: 'xpert-1',
                    from: 'wechat'
                }
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const humanMessageCommand = commands.find(
            (command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human'
        ) as ChatMessageUpsertCommand
        expect(humanMessageCommand.entity.fileAssets).toEqual([{ id: 'file-asset-workspace-1' }])
        expect(humanMessageCommand.entity.attachments).toBeUndefined()

        const attachCommand = commands.find(
            (command) => command instanceof AttachFileToConversationCommand
        ) as AttachFileToConversationCommand
        expect(attachCommand.input).toMatchObject({
            fileAssetId: 'file-asset-workspace-1',
            conversationId: 'conversation-1',
            threadId: 'thread-1',
            xpertId: 'xpert-1',
            projectId: 'project-1',
            sandboxEnvironmentId: 'environment-1'
        })
        expect(attachCommand.input.storageFileId).toBeUndefined()
    })

    it('normalizes data URL request files before persisting execution, message and conversation parameters', async () => {
        const commands: any[] = []
        const storageFile = {
            id: 'storage-file-1',
            file: 'contexts/tenant/files-1.png',
            url: 'https://files.example.com/files-1.png',
            originalName: 'wechat-image.png',
            size: 5,
            mimetype: 'image/png',
            storageProvider: 'LOCAL'
        }
        const fileAsset = {
            id: 'file-asset-1',
            storageFileId: storageFile.id,
            originalName: storageFile.originalName,
            mimeType: storageFile.mimetype,
            size: storageFile.size,
            purpose: 'chat_attachment',
            parseMode: 'auto',
            status: 'ready',
            capabilities: ['preview', 'vision']
        }
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof UploadFileCommand) {
                return {
                    name: storageFile.originalName,
                    originalName: storageFile.originalName,
                    mimeType: storageFile.mimetype,
                    size: storageFile.size,
                    status: 'success',
                    destinations: [
                        {
                            kind: 'storage',
                            status: 'success',
                            metadata: {
                                storageFile
                            }
                        }
                    ]
                }
            }
            if (command instanceof CreateFileAssetCommand) {
                return {
                    ...fileAsset,
                    status: 'uploaded'
                }
            }
            if (command instanceof EnqueueFileParseCommand) {
                return fileAsset
            }
            if (command instanceof AttachFileToConversationCommand) {
                return command.input
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    projectId: command.entity.projectId ?? 'project-1',
                    messages: [],
                    status: command.entity.status ?? 'busy',
                    title: null,
                    options: command.entity.options ?? {}
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return {
                    id: `${command.entity.role}-1`,
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })
        const dataUrl = `data:image/png;base64,${Buffer.from('hello').toString('base64')}`

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    projectId: 'project-1',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Read this image',
                            files: [
                                {
                                    originalName: 'wechat-image',
                                    fileKey: 'wx-file-1',
                                    mimeType: 'image/png',
                                    mimetype: 'image/png',
                                    fileUrl: dataUrl,
                                    url: dataUrl
                                } as any
                            ]
                        }
                    }
                },
                {
                    xpertId: 'xpert-1',
                    from: 'wechat'
                }
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const runningExecutionCommand = commands.find(
            (command) =>
                command instanceof XpertAgentExecutionUpsertCommand &&
                command.execution.status === XpertAgentExecutionStatusEnum.RUNNING
        ) as XpertAgentExecutionUpsertCommand
        expect(runningExecutionCommand.execution.inputs.files[0]).toMatchObject({
            id: fileAsset.id,
            fileId: fileAsset.id,
            fileAssetId: fileAsset.id,
            storageFileId: storageFile.id,
            fileUrl: storageFile.url
        })

        const humanMessageCommand = commands.find(
            (command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human'
        ) as ChatMessageUpsertCommand
        expect(humanMessageCommand.entity.fileAssets).toEqual([{ id: fileAsset.id }])
        expect(humanMessageCommand.entity.attachments).toBeUndefined()

        const conversationParameterUpdate = commands.find(
            (command) =>
                command instanceof ChatConversationUpsertCommand &&
                command.entity.id === 'conversation-1' &&
                command.entity.options?.parameters?.files?.[0]?.fileAssetId === fileAsset.id
        ) as ChatConversationUpsertCommand
        expect(conversationParameterUpdate).toBeDefined()
        expect(conversationParameterUpdate.entity.options.parameters.files[0].fileUrl.startsWith('data:')).toBe(false)

        const attachCommand = commands.find(
            (command) => command instanceof AttachFileToConversationCommand
        ) as AttachFileToConversationCommand
        expect(attachCommand.input).toMatchObject({
            fileAssetId: fileAsset.id,
            conversationId: 'conversation-1',
            storageFileId: storageFile.id,
            threadId: 'thread-1',
            projectId: 'project-1',
            xpertId: 'xpert-1'
        })
    })

    it('inherits runtime capabilities while applying an independent Assistant Task skill selection', async () => {
        const commands: any[] = []
        const persistedRuntimeCapabilities: TRuntimeCapabilitiesSelection = {
            mode: 'allowlist',
            skills: {
                workspaceId: 'workspace-1',
                ids: ['skill-1']
            },
            plugins: {
                nodeKeys: ['middleware-1']
            },
            subAgents: {
                nodeKeys: ['researcher']
            }
        }

        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [],
                    status: command.entity.status,
                    title: null,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: {
                        runtimeCapabilities: persistedRuntimeCapabilities
                    }
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return {
                    id: 'execution-1',
                    threadId: 'thread-1'
                }
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return {
                    id: `${command.entity.role}-1`,
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS,
                            title: 'Generated title'
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    conversationId: 'conversation-1',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Hello world'
                        }
                    }
                },
                {
                    xpertId: 'xpert-1',
                    from: 'dingtalk',
                    fromEndUserId: 'user-1',
                    sourceIntegrationId: 'integration-1',
                    channelType: 'enterprise_h5',
                    assistantTaskSkillSelection: {
                        workspaceId: 'workspace-1',
                        skillIds: ['skill-3', 'skill-2']
                    }
                }
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const sourceAttributionUpdate = commands.find(
            (command) =>
                command instanceof ChatConversationUpsertCommand && command.entity.sourceAudit?.sourceIntegrationId
        ) as ChatConversationUpsertCommand
        expect(sourceAttributionUpdate.entity).toEqual(
            expect.objectContaining({
                from: 'dingtalk',
                fromEndUserId: 'user-1',
                sourceAudit: {
                    sourceIntegrationId: 'integration-1',
                    channelType: 'enterprise_h5'
                }
            })
        )

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.state.human?.runtimeCapabilities).toEqual(persistedRuntimeCapabilities)
        // Machine-selected Assistant Task skills are independent from the
        // runtime capability allow-list, while user-disabled skills still win.
        expect(agentCommand.state.selectedSkillIds).toEqual(['skill-3'])
        expect(agentCommand.state.selectedSkillWorkspaceId).toBe('workspace-1')
        expect(agentCommand.state.disabledSkillIds).toEqual(['skill-2'])
        expect(agentCommand.state.skillSelectionMode).toBeUndefined()
        expect(agentCommand.options.runtimeCapabilities).toEqual(persistedRuntimeCapabilities)
    })

    it('does not override an explicit empty runtime capability allow-list with conversation defaults', async () => {
        const commands: any[] = []
        const persistedRuntimeCapabilities: TRuntimeCapabilitiesSelection = {
            mode: 'allowlist',
            skills: {
                workspaceId: 'workspace-1',
                ids: ['skill-1']
            },
            plugins: {
                nodeKeys: ['middleware-1']
            },
            subAgents: {
                nodeKeys: ['researcher']
            }
        }
        const explicitRuntimeCapabilities: TRuntimeCapabilitiesSelection = {
            mode: 'allowlist',
            skills: {
                workspaceId: 'workspace-1',
                ids: []
            },
            plugins: {
                nodeKeys: []
            },
            subAgents: {
                nodeKeys: []
            }
        }

        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [],
                    status: command.entity.status,
                    title: null,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: {
                        runtimeCapabilities: persistedRuntimeCapabilities
                    }
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return {
                    id: 'execution-1',
                    threadId: 'thread-1'
                }
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return {
                    id: `${command.entity.role}-1`,
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS,
                            title: 'Generated title'
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    conversationId: 'conversation-1',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Hello world'
                        }
                    },
                    state: {
                        human: {
                            input: 'Hello world',
                            runtimeCapabilities: explicitRuntimeCapabilities
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.state.human?.runtimeCapabilities).toEqual(explicitRuntimeCapabilities)
        expect(agentCommand.state.selectedSkillIds).toEqual([])
        expect(agentCommand.options.runtimeCapabilities).toEqual(explicitRuntimeCapabilities)
    })

    it('filters user-disabled skills from explicit runtime capability allow-lists', async () => {
        const runWithRuntimeCapabilities = async (runtimeCapabilities: TRuntimeCapabilitiesSelection) => {
            const commands: unknown[] = []
            commandBus.execute.mockImplementation(async (command) => {
                commands.push(command)

                if (command instanceof CreateMemoryStoreCommand) {
                    return null
                }
                if (command instanceof ChatConversationUpsertCommand) {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        messages: [],
                        status: command.entity.status,
                        title: null,
                        error: command.entity.error,
                        operation: command.entity.operation,
                        options: {
                            runtimeCapabilities
                        }
                    }
                }
                if (command instanceof XpertAgentExecutionUpsertCommand) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                if (command instanceof ChatMessageUpsertCommand) {
                    return {
                        id: `${command.entity.role}-1`,
                        ...command.entity
                    }
                }
                if (command instanceof XpertAgentChatCommand) {
                    return of({
                        data: {
                            type: ChatMessageTypeEnum.EVENT,
                            event: ChatMessageEventTypeEnum.ON_AGENT_END,
                            data: {
                                id: 'execution-1',
                                status: XpertAgentExecutionStatusEnum.SUCCESS,
                                title: 'Generated title'
                            }
                        }
                    } as MessageEvent)
                }
                return null
            })

            const stream = await handler.execute(
                new XpertChatCommand(
                    {
                        action: 'send',
                        conversationId: 'conversation-1',
                        message: {
                            clientMessageId: 'client-1',
                            input: {
                                input: 'Hello world'
                            }
                        },
                        state: {
                            human: {
                                input: 'Hello world',
                                runtimeCapabilities
                            }
                        }
                    },
                    {
                        xpertId: 'xpert-1'
                    }
                )
            )

            await lastValueFrom(stream.pipe(toArray()))

            return commands.find((command) => command instanceof XpertAgentChatCommand) as XpertAgentChatCommand
        }

        const mixedRuntimeCapabilities: TRuntimeCapabilitiesSelection = {
            mode: 'allowlist',
            skills: {
                workspaceId: 'workspace-1',
                ids: ['skill-1', 'skill-2']
            },
            plugins: {
                nodeKeys: []
            },
            subAgents: {
                nodeKeys: []
            }
        }
        const mixedExpectedRuntimeCapabilities: TRuntimeCapabilitiesSelection = {
            ...mixedRuntimeCapabilities,
            skills: {
                ...mixedRuntimeCapabilities.skills,
                ids: ['skill-1']
            }
        }

        const mixedAgentCommand = await runWithRuntimeCapabilities(mixedRuntimeCapabilities)
        expect(mixedAgentCommand.state.human?.runtimeCapabilities).toEqual(mixedExpectedRuntimeCapabilities)
        expect(mixedAgentCommand.state.selectedSkillIds).toEqual(['skill-1'])
        expect(mixedAgentCommand.state.disabledSkillIds).toEqual(['skill-2'])
        expect(mixedAgentCommand.options.runtimeCapabilities).toEqual(mixedExpectedRuntimeCapabilities)

        const disabledOnlyRuntimeCapabilities: TRuntimeCapabilitiesSelection = {
            ...mixedRuntimeCapabilities,
            skills: {
                ...mixedRuntimeCapabilities.skills,
                ids: ['skill-2']
            }
        }
        const disabledOnlyExpectedRuntimeCapabilities: TRuntimeCapabilitiesSelection = {
            ...mixedRuntimeCapabilities,
            skills: {
                ...mixedRuntimeCapabilities.skills,
                ids: []
            }
        }

        const disabledOnlyAgentCommand = await runWithRuntimeCapabilities(disabledOnlyRuntimeCapabilities)
        expect(disabledOnlyAgentCommand.state.human?.runtimeCapabilities).toEqual(
            disabledOnlyExpectedRuntimeCapabilities
        )
        expect(disabledOnlyAgentCommand.state.selectedSkillIds).toEqual([])
        expect(disabledOnlyAgentCommand.state.disabledSkillIds).toEqual(['skill-2'])
        expect(disabledOnlyAgentCommand.options.runtimeCapabilities).toEqual(disabledOnlyExpectedRuntimeCapabilities)
    })

    it('normalizes recommended runtime capabilities for the agent and persisted human message metadata', async () => {
        const commands: unknown[] = []
        const explicitRuntimeCapabilities = {
            mode: 'allowlist' as const,
            skills: {
                workspaceId: 'workspace-1',
                ids: []
            },
            plugins: {
                nodeKeys: []
            },
            subAgents: {
                nodeKeys: []
            },
            recommended: {
                skills: {
                    ids: ['skill-1']
                },
                plugins: {
                    nodeKeys: ['middleware-1']
                },
                subAgents: {
                    nodeKeys: ['researcher']
                }
            }
        }
        const normalizedRuntimeCapabilities = {
            mode: 'allowlist',
            skills: {
                workspaceId: 'workspace-1',
                ids: ['skill-1']
            },
            plugins: {
                nodeKeys: ['middleware-1']
            },
            subAgents: {
                nodeKeys: ['researcher']
            },
            recommended: {
                skills: {
                    workspaceId: 'workspace-1',
                    ids: ['skill-1']
                },
                plugins: {
                    nodeKeys: ['middleware-1']
                },
                subAgents: {
                    nodeKeys: ['researcher']
                }
            }
        }

        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [],
                    status: command.entity.status,
                    title: null,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: {}
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return {
                    id: 'execution-1',
                    threadId: 'thread-1'
                }
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return {
                    id: `${command.entity.role}-1`,
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS,
                            title: 'Generated title'
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    conversationId: 'conversation-1',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Hello world',
                            runtimeCapabilities: explicitRuntimeCapabilities
                        }
                    },
                    state: {
                        human: {
                            input: 'Hello world',
                            runtimeCapabilities: explicitRuntimeCapabilities
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                }
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const humanMessageCommand = commands.find(
            (command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human'
        ) as ChatMessageUpsertCommand
        expect(humanMessageCommand.entity.thirdPartyMessage).toEqual({
            runtimeCapabilities: normalizedRuntimeCapabilities
        })

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.state.human?.runtimeCapabilities).toEqual(normalizedRuntimeCapabilities)
        expect(agentCommand.state.selectedSkillIds).toEqual(['skill-1'])
        expect(agentCommand.options.runtimeCapabilities).toEqual(normalizedRuntimeCapabilities)
    })

    it('forwards project scope to the agent sandbox options for project conversations', async () => {
        projectService.assertRuntimeAccess.mockResolvedValue({
            id: 'project-1',
            name: 'Scoped project',
            description: 'private'
        })
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                if (!command.entity.id) {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        projectId: command.entity.projectId,
                        messages: [],
                        status: command.entity.status,
                        title: null,
                        options: command.entity.options
                    }
                }
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    projectId: 'project-1',
                    status: command.entity.status,
                    title: command.entity.title,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: command.entity.options
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return {
                    id: 'execution-1',
                    threadId: 'thread-1'
                }
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return {
                    id: `${command.entity.role}-1`,
                    ...command.entity
                }
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS,
                            title: 'Generated title'
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    projectId: 'project-1',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Hello workspace'
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand

        expect(agentCommand.options.projectId).toBe('project-1')
        expect(agentCommand.options[PROJECT_CONTEXT]?.project).toEqual({ id: 'project-1', name: 'Scoped project' })
        expect(agentCommand.options.sandboxEnvironmentId).toBeUndefined()
        expect(projectService.assertRuntimeAccess).toHaveBeenCalledWith('project-1', 'xpert-1')
    })

    it.each<TChatRequest>([
        {
            action: 'send',
            conversationId: 'conversation-1',
            message: { input: { input: 'Unauthorized send' } }
        },
        {
            action: 'retry',
            conversationId: 'conversation-1',
            source: {}
        },
        {
            action: 'resume',
            conversationId: 'conversation-1',
            target: { executionId: 'execution-1' },
            decision: { type: 'confirm' }
        },
        {
            action: 'follow_up',
            conversationId: 'conversation-1',
            mode: 'queue',
            message: { input: { input: 'Unauthorized follow-up' } }
        }
    ])('checks the actor before any $action mutation of an existing personal conversation', async (request) => {
        queryBus.execute.mockResolvedValue({
            id: 'conversation-1',
            threadId: 'thread-1',
            createdById: 'user-2',
            xpertId: 'xpert-1',
            projectId: null,
            messages: []
        })

        await expect(handler.execute(new XpertChatCommand(request, { xpertId: 'xpert-1' }))).rejects.toBeInstanceOf(
            ForbiddenException
        )

        expect(commandBus.execute).not.toHaveBeenCalled()
        expect(xpertService.findOneForRuntime).not.toHaveBeenCalled()
    })

    it('checks persisted Project runtime access before any conversation mutation', async () => {
        queryBus.execute.mockResolvedValue({
            id: 'conversation-1',
            threadId: 'thread-1',
            createdById: 'user-1',
            xpertId: 'xpert-1',
            projectId: 'project-1',
            messages: []
        })
        projectService.assertRuntimeAccess.mockRejectedValue(new ForbiddenException())

        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'send',
                        conversationId: 'conversation-1',
                        message: { input: { input: 'Unauthorized Project send' } }
                    },
                    { xpertId: 'xpert-1' }
                )
            )
        ).rejects.toBeInstanceOf(ForbiddenException)

        expect(projectService.assertRuntimeAccess).toHaveBeenCalledWith('project-1', 'xpert-1')
        expect(commandBus.execute).not.toHaveBeenCalled()
        expect(xpertService.findOneForRuntime).not.toHaveBeenCalled()
    })

    it('rejects an Xpert that differs from the persisted conversation before mutation', async () => {
        queryBus.execute.mockResolvedValue({
            id: 'conversation-1',
            threadId: 'thread-1',
            createdById: 'user-1',
            xpertId: 'xpert-1',
            projectId: 'project-1',
            messages: []
        })

        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'send',
                        conversationId: 'conversation-1',
                        message: { input: { input: 'Mismatched Xpert' } }
                    },
                    { xpertId: 'xpert-2', projectId: 'project-1' }
                )
            )
        ).rejects.toBeInstanceOf(BadRequestException)

        expect(projectService.assertRuntimeAccess).not.toHaveBeenCalled()
        expect(commandBus.execute).not.toHaveBeenCalled()
        expect(xpertService.findOneForRuntime).not.toHaveBeenCalled()
    })

    it('accepts an existing conversation from another published version in the same Xpert family', async () => {
        queryBus.execute.mockResolvedValue({
            id: 'conversation-1',
            threadId: 'thread-1',
            createdById: 'user-1',
            xpertId: 'xpert-v1',
            projectId: 'project-1',
            messages: []
        })
        publishedXpertAccessService.getAccessiblePublishedXpertFamilyIds.mockResolvedValue(['xpert-v1', 'xpert-v2'])
        const runtimeAccessError = new ForbiddenException('stop after family check')
        projectService.assertRuntimeAccess.mockRejectedValue(runtimeAccessError)

        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'send',
                        conversationId: 'conversation-1',
                        message: { input: { input: 'Continue conversation' } }
                    },
                    { xpertId: 'xpert-v2', projectId: 'project-1' }
                )
            )
        ).rejects.toBe(runtimeAccessError)

        expect(publishedXpertAccessService.getAccessiblePublishedXpertFamilyIds).toHaveBeenCalledWith('xpert-v2')
        expect(projectService.assertRuntimeAccess).toHaveBeenCalledWith('project-1', 'xpert-v1')
        expect(commandBus.execute).not.toHaveBeenCalled()
    })

    it('rejects a request Project that differs from the persisted binding even when options match', async () => {
        queryBus.execute.mockResolvedValue({
            id: 'conversation-1',
            threadId: 'thread-1',
            createdById: 'user-1',
            xpertId: 'xpert-1',
            projectId: 'project-1',
            messages: []
        })

        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'send',
                        conversationId: 'conversation-1',
                        projectId: 'project-2',
                        message: { input: { input: 'Mismatched Project' } }
                    },
                    { xpertId: 'xpert-1', projectId: 'project-1' }
                )
            )
        ).rejects.toBeInstanceOf(BadRequestException)

        expect(projectService.assertRuntimeAccess).not.toHaveBeenCalled()
        expect(commandBus.execute).not.toHaveBeenCalled()
        expect(xpertService.findOneForRuntime).not.toHaveBeenCalled()
    })

    it('persists steer follow-ups while an interrupted conversation has a waiting operation', async () => {
        const commands: any[] = []
        const conversation = {
            id: 'conversation-1',
            xpertId: 'xpert-1',
            createdById: 'user-1',
            threadId: 'thread-1',
            status: 'interrupted',
            operation: {
                tasks: [
                    {
                        name: 'client_tool',
                        interrupts: []
                    }
                ]
            },
            messages: [
                {
                    id: 'ai-1',
                    role: 'ai',
                    content: 'Waiting on client tool',
                    executionId: 'execution-1'
                }
            ]
        }
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: query.id,
                    threadId: 'thread-1',
                    status: XpertAgentExecutionStatusEnum.INTERRUPTED
                }
            }
            return conversation
        })
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)
            if (command instanceof ChatMessageUpsertCommand) {
                return command.entity
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'follow_up',
                    conversationId: 'conversation-1',
                    mode: 'steer',
                    target: {
                        aiMessageId: 'ai-1',
                        executionId: 'execution-1'
                    },
                    message: {
                        clientMessageId: 'client-follow-up-1',
                        input: {
                            input: 'Use this extra constraint after the tool finishes'
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const followUpCommand = commands.find(
            (command) => command instanceof ChatMessageUpsertCommand
        ) as ChatMessageUpsertCommand
        expect(followUpCommand.entity).toEqual(
            expect.objectContaining({
                parent: expect.objectContaining({ id: 'ai-1' }),
                role: 'human',
                content: 'Use this extra constraint after the tool finishes',
                conversationId: 'conversation-1',
                executionId: 'execution-1',
                followUpMode: 'steer',
                followUpStatus: 'pending',
                targetExecutionId: 'execution-1',
                visibleAt: null,
                thirdPartyMessage: expect.objectContaining({
                    followUpClientMessageId: 'client-follow-up-1'
                })
            })
        )
        expect(queryBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'execution-1'
            })
        )
    })

    it('targets steer follow-ups by ai message before a stale execution id', async () => {
        const commands: unknown[] = []
        const conversation = {
            id: 'conversation-1',
            xpertId: 'xpert-1',
            createdById: 'user-1',
            threadId: 'thread-1',
            status: 'busy',
            operation: null,
            messages: [
                {
                    id: 'ai-current',
                    role: 'ai',
                    content: 'Current answer',
                    executionId: 'execution-current'
                },
                {
                    id: 'ai-old',
                    role: 'ai',
                    content: 'Old answer',
                    executionId: 'execution-old'
                }
            ]
        }
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: query.id,
                    threadId: 'thread-1',
                    status: XpertAgentExecutionStatusEnum.RUNNING
                }
            }
            return conversation
        })
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)
            if (command instanceof ChatMessageUpsertCommand) {
                return command.entity
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'follow_up',
                    conversationId: 'conversation-1',
                    mode: 'steer',
                    target: {
                        aiMessageId: 'ai-current',
                        executionId: 'execution-old'
                    },
                    message: {
                        clientMessageId: 'client-follow-up-1',
                        input: {
                            input: 'Run this before queued follow-ups'
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                } satisfies XpertChatCommandOptions
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const followUpCommand = commands.find(
            (command) => command instanceof ChatMessageUpsertCommand
        ) as ChatMessageUpsertCommand
        expect(followUpCommand.entity).toEqual(
            expect.objectContaining({
                parent: expect.objectContaining({ id: 'ai-current' }),
                executionId: 'execution-current',
                targetExecutionId: 'execution-current'
            })
        )
        expect(queryBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'execution-current'
            })
        )
    })

    it('rejects stale steer follow-ups when the target execution has already completed', async () => {
        const commands: unknown[] = []
        const conversation = {
            id: 'conversation-1',
            xpertId: 'xpert-1',
            createdById: 'user-1',
            threadId: 'thread-1',
            status: 'busy',
            operation: null,
            messages: [
                {
                    id: 'ai-current',
                    role: 'ai',
                    content: 'Completed answer',
                    executionId: 'execution-current'
                }
            ]
        }
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: query.id,
                    threadId: 'thread-1',
                    status: XpertAgentExecutionStatusEnum.SUCCESS
                }
            }
            return conversation
        })
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)
            return null
        })

        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'follow_up',
                        conversationId: 'conversation-1',
                        mode: 'steer',
                        target: {
                            aiMessageId: 'ai-current',
                            executionId: 'execution-current'
                        },
                        message: {
                            clientMessageId: 'client-follow-up-stale',
                            input: {
                                input: 'Use this as guidance'
                            }
                        }
                    },
                    {
                        xpertId: 'xpert-1'
                    } satisfies XpertChatCommandOptions
                )
            )
        ).rejects.toThrow(new BadRequestException('Steer follow-up target execution is no longer running'))

        expect(queryBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'execution-current'
            })
        )
        expect(commands.some((command) => command instanceof ChatMessageUpsertCommand)).toBe(false)
    })

    it('rejects a steer that completes between the preflight check and pending-message insert', async () => {
        const commands: unknown[] = []
        let executionRead = 0
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                executionRead += 1
                return {
                    id: query.id,
                    threadId: 'thread-1',
                    status:
                        executionRead === 1
                            ? XpertAgentExecutionStatusEnum.RUNNING
                            : XpertAgentExecutionStatusEnum.SUCCESS
                }
            }
            return {
                id: 'conversation-1',
                xpertId: 'xpert-1',
                createdById: 'user-1',
                threadId: 'thread-1',
                status: 'busy',
                operation: null,
                messages: [{ id: 'ai-current', role: 'ai', executionId: 'execution-current' }]
            }
        })
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)
            return command instanceof ChatMessageUpsertCommand ? command.entity : null
        })

        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'follow_up',
                        conversationId: 'conversation-1',
                        mode: 'steer',
                        target: { aiMessageId: 'ai-current' },
                        message: {
                            clientMessageId: 'client-race',
                            input: { input: 'Do not lose this message' }
                        }
                    },
                    { xpertId: 'xpert-1' } satisfies XpertChatCommandOptions
                )
            )
        ).rejects.toThrow('Steer follow-up target execution is no longer running')

        expect(executionRead).toBe(2)
        expect(commands.some((command) => command instanceof ChatMessageUpsertCommand)).toBe(true)
    })

    it('maps a missing steer execution to the machine-readable stale-target error before file side effects', async () => {
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                throw new NotFoundException('execution missing')
            }
            return {
                id: 'conversation-1',
                xpertId: 'xpert-1',
                createdById: 'user-1',
                threadId: 'thread-1',
                status: 'busy',
                operation: null,
                messages: [{ id: 'ai-current', role: 'ai', executionId: 'execution-missing' }]
            }
        })

        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'follow_up',
                        conversationId: 'conversation-1',
                        mode: 'steer',
                        target: { aiMessageId: 'ai-current' },
                        message: {
                            clientMessageId: 'client-missing',
                            input: {
                                input: 'Use this file',
                                files: [
                                    {
                                        fileName: 'note.txt',
                                        mimeType: 'text/plain',
                                        fileUrl: 'data:text/plain;base64,aGVsbG8='
                                    }
                                ]
                            }
                        }
                    },
                    { xpertId: 'xpert-1' } satisfies XpertChatCommandOptions
                )
            )
        ).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'steer_target_not_running' })
        })

        expect(commandBus.execute).not.toHaveBeenCalled()
    })

    it('promotes an existing pending queue follow-up to steer by client message id', async () => {
        const commands: unknown[] = []
        const conversation = {
            id: 'conversation-1',
            xpertId: 'xpert-1',
            createdById: 'user-1',
            threadId: 'thread-1',
            status: 'busy',
            operation: null,
            messages: [
                {
                    id: 'ai-current',
                    role: 'ai',
                    content: 'Current answer',
                    executionId: 'execution-current'
                },
                {
                    id: 'queued-follow-up-1',
                    role: 'human',
                    content: 'Run this before queued follow-ups',
                    followUpMode: 'queue',
                    followUpStatus: 'pending',
                    targetExecutionId: 'execution-current',
                    thirdPartyMessage: {
                        followUpClientMessageId: 'client-follow-up-1',
                        followUpInput: {
                            input: 'Run this before queued follow-ups'
                        }
                    }
                }
            ]
        }
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: query.id,
                    threadId: 'thread-1',
                    status: XpertAgentExecutionStatusEnum.RUNNING
                }
            }
            return conversation
        })
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)
            if (command instanceof ChatMessageUpsertCommand) {
                return command.entity
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'follow_up',
                    conversationId: 'conversation-1',
                    mode: 'steer',
                    target: {
                        aiMessageId: 'ai-current',
                        executionId: 'execution-current'
                    },
                    message: {
                        clientMessageId: 'client-follow-up-1',
                        input: {
                            input: 'Run this before queued follow-ups'
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                } satisfies XpertChatCommandOptions
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const followUpCommand = commands.find(
            (command) => command instanceof ChatMessageUpsertCommand
        ) as ChatMessageUpsertCommand
        expect(followUpCommand.entity).toEqual(
            expect.objectContaining({
                id: 'queued-follow-up-1',
                parent: expect.objectContaining({ id: 'ai-current' }),
                role: 'human',
                followUpMode: 'steer',
                followUpStatus: 'pending',
                executionId: 'execution-current',
                targetExecutionId: 'execution-current',
                visibleAt: null,
                thirdPartyMessage: expect.objectContaining({
                    followUpClientMessageId: 'client-follow-up-1'
                })
            })
        )
    })

    it('rejects interrupted follow-ups when there is no waiting operation', async () => {
        queryBus.execute.mockResolvedValue({
            id: 'conversation-1',
            xpertId: 'xpert-1',
            createdById: 'user-1',
            threadId: 'thread-1',
            status: 'interrupted',
            operation: null,
            messages: [
                {
                    id: 'ai-1',
                    role: 'ai',
                    executionId: 'execution-1'
                }
            ]
        })

        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'follow_up',
                        conversationId: 'conversation-1',
                        mode: 'steer',
                        target: {
                            aiMessageId: 'ai-1',
                            executionId: 'execution-1'
                        },
                        message: {
                            clientMessageId: 'client-follow-up-1',
                            input: {
                                input: 'Please continue'
                            }
                        }
                    },
                    {
                        xpertId: 'xpert-1'
                    } as any
                )
            )
        ).rejects.toThrow(new BadRequestException('Follow-up is not available while the conversation is interrupted'))
        expect(commandBus.execute).not.toHaveBeenCalled()
    })

    it('rejects queue follow-ups while interrupted even when an operation is waiting', async () => {
        queryBus.execute.mockResolvedValue({
            id: 'conversation-1',
            xpertId: 'xpert-1',
            createdById: 'user-1',
            threadId: 'thread-1',
            status: 'interrupted',
            operation: {
                tasks: [
                    {
                        name: 'client_tool',
                        interrupts: []
                    }
                ]
            },
            messages: [
                {
                    id: 'ai-1',
                    role: 'ai',
                    executionId: 'execution-1'
                }
            ]
        })

        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'follow_up',
                        conversationId: 'conversation-1',
                        mode: 'queue',
                        target: {
                            aiMessageId: 'ai-1',
                            executionId: 'execution-1'
                        },
                        message: {
                            clientMessageId: 'client-follow-up-1',
                            input: {
                                input: 'Please continue later'
                            }
                        }
                    },
                    {
                        xpertId: 'xpert-1'
                    } as any
                )
            )
        ).rejects.toThrow(new BadRequestException('Follow-up is not available while the conversation is interrupted'))
        expect(commandBus.execute).not.toHaveBeenCalled()
    })

    it('reuses a persisted pending follow-up instead of creating a duplicate human message on fallback send', async () => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    xpertId: 'xpert-1',
                    createdById: 'user-1',
                    threadId: 'thread-1',
                    messages: [
                        {
                            id: 'ai-parent-1',
                            role: 'ai',
                            content: 'Previous reply'
                        },
                        {
                            id: 'follow-up-1',
                            parentId: 'ai-parent-1',
                            role: 'human',
                            content: 'Please continue',
                            conversationId: 'conversation-1',
                            followUpMode: 'queue',
                            followUpStatus: 'pending',
                            thirdPartyMessage: {
                                followUpClientMessageId: 'client-1',
                                followUpInput: {
                                    input: 'Please continue'
                                }
                            }
                        }
                    ],
                    status: command.entity.status,
                    title: null,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: {}
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.id === 'follow-up-1') {
                    return {
                        ...command.entity
                    }
                }
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-1',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS,
                            title: 'Generated title'
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    conversationId: 'conversation-1',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Please continue'
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const humanCommands = commands.filter(
            (command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human'
        ) as ChatMessageUpsertCommand[]

        expect(humanCommands).toHaveLength(1)
        expect(humanCommands[0].entity).toEqual(
            expect.objectContaining({
                id: 'follow-up-1',
                content: 'Please continue',
                followUpStatus: 'consumed'
            })
        )
        expect(humanCommands[0].entity.visibleAt).toBeInstanceOf(Date)
    })

    it('consumes only the matched queued pending follow-up on each send turn', async () => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    xpertId: 'xpert-1',
                    createdById: 'user-1',
                    threadId: 'thread-1',
                    messages: [
                        {
                            id: 'ai-parent-1',
                            role: 'ai',
                            content: 'Previous reply',
                            executionId: 'execution-prev'
                        },
                        {
                            id: 'follow-up-1',
                            parentId: 'ai-parent-1',
                            role: 'human',
                            content: 'Please continue',
                            conversationId: 'conversation-1',
                            createdAt: '2026-04-17T00:00:00.000Z',
                            followUpMode: 'queue',
                            followUpStatus: 'pending',
                            targetExecutionId: 'execution-prev',
                            references: [
                                {
                                    type: 'quote',
                                    text: 'ref-1'
                                }
                            ],
                            attachments: [
                                {
                                    id: 'file-1'
                                }
                            ],
                            thirdPartyMessage: {
                                followUpClientMessageId: 'client-1',
                                followUpInput: {
                                    input: 'Please continue',
                                    references: [
                                        {
                                            type: 'quote',
                                            text: 'ref-1'
                                        }
                                    ],
                                    files: [
                                        {
                                            id: 'file-1'
                                        }
                                    ]
                                }
                            }
                        },
                        {
                            id: 'follow-up-2',
                            parentId: 'follow-up-1',
                            role: 'human',
                            content: 'And add detail',
                            conversationId: 'conversation-1',
                            createdAt: '2026-04-17T00:00:01.000Z',
                            followUpMode: 'queue',
                            followUpStatus: 'pending',
                            targetExecutionId: 'execution-prev',
                            thirdPartyMessage: {
                                followUpClientMessageId: 'client-2',
                                followUpInput: {
                                    input: 'And add detail',
                                    custom: 'latest'
                                }
                            }
                        }
                    ],
                    status: command.entity.status,
                    title: null,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: {}
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.id === 'follow-up-1' || command.entity.id === 'follow-up-2') {
                    return {
                        ...command.entity
                    }
                }
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-1',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS,
                            title: 'Generated title'
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    conversationId: 'conversation-1',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Please continue'
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                } as any
            )
        )

        const events = await lastValueFrom(stream.pipe(toArray()))

        const humanCommands = commands.filter(
            (command) =>
                command instanceof ChatMessageUpsertCommand &&
                command.entity.role === 'human' &&
                (command.entity.id === 'follow-up-1' || command.entity.id === 'follow-up-2')
        ) as ChatMessageUpsertCommand[]

        expect(humanCommands).toHaveLength(1)
        expect(humanCommands.map((command) => command.entity.id)).toEqual(['follow-up-1'])
        expect(humanCommands.every((command) => command.entity.followUpStatus === 'consumed')).toBe(true)
        expect(humanCommands.every((command) => command.entity.visibleAt instanceof Date)).toBe(true)
        expect(
            commands.some(
                (command) =>
                    command instanceof ChatMessageUpsertCommand &&
                    command.entity.id === 'follow-up-2' &&
                    command.entity.followUpStatus === 'consumed'
            )
        ).toBe(false)

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.state.human).toEqual({
            input: 'Please continue',
            references: [
                {
                    type: 'quote',
                    text: 'ref-1'
                }
            ],
            files: [
                {
                    id: 'file-1'
                }
            ]
        })

        const aiPlaceholderCommand = commands.find(
            (command) =>
                command instanceof ChatMessageUpsertCommand &&
                command.entity.role === 'ai' &&
                command.entity.status === 'thinking'
        ) as ChatMessageUpsertCommand
        expect(aiPlaceholderCommand.entity.parent).toEqual(
            expect.objectContaining({
                id: 'follow-up-1'
            })
        )

        expect(events).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    data: expect.objectContaining({
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_CHAT_EVENT,
                        data: expect.objectContaining({
                            type: 'follow_up_consumed',
                            mode: 'queue',
                            clientMessageIds: ['client-1'],
                            messageIds: ['follow-up-1'],
                            executionId: 'execution-prev'
                        })
                    })
                })
            ])
        )
    })

    it('rejects send requests with a null message payload', async () => {
        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'send',
                        message: null as any
                    },
                    {
                        xpertId: 'xpert-1'
                    } as any
                )
            )
        ).rejects.toThrow(new BadRequestException('Invalid send request: message.input is required'))
    })

    it('passes a null tool preference snapshot when the user preference has no tool preferences', async () => {
        assistantBindingService.getUserPreferenceByAssistantId.mockResolvedValueOnce({
            soul: '# Rules',
            profile: '# Profile',
            toolPreferences: null
        })

        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                if (!command.entity.id) {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        messages: [],
                        status: command.entity.status,
                        title: null,
                        options: command.entity.options
                    }
                }
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    status: command.entity.status,
                    title: command.entity.title,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: command.entity.options
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.role === 'human') {
                    return {
                        id: 'human-1',
                        ...command.entity
                    }
                }
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-1',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Hello world'
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.options.toolPreferences).toBeNull()
        expect(agentCommand.state.selectedSkillWorkspaceId).toBe('workspace-1')
        expect(agentCommand.state.disabledSkillIds).toEqual([])
        expect(agentCommand.state.skillSelectionMode).toBe('workspace_blacklist')
    })

    it('keeps the default skills middleware mode when the xpert is not bound through bosi', async () => {
        const commands: any[] = []
        assistantBindingService.getBinding.mockResolvedValue(null)
        assistantBindingService.getUserPreferenceByAssistantId.mockResolvedValue(null)
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                if (!command.entity.id) {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        messages: [],
                        status: command.entity.status,
                        title: null,
                        options: command.entity.options
                    }
                }
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    status: command.entity.status,
                    title: command.entity.title,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: command.entity.options
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.role === 'human') {
                    return {
                        id: 'human-1',
                        ...command.entity
                    }
                }
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-1',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'send',
                    message: {
                        clientMessageId: 'client-1',
                        input: {
                            input: 'Hello world'
                        }
                    }
                },
                {
                    xpertId: 'xpert-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.state.selectedSkillWorkspaceId).toBe('workspace-1')
        expect(agentCommand.state.disabledSkillIds).toEqual([])
        expect(agentCommand.state.skillSelectionMode).toBeUndefined()
    })

    it.each([undefined, 'project-1'])(
        'resumes the interrupted message and execution (project=%s)',
        async (projectId) => {
            projectService.assertRuntimeAccess.mockResolvedValue({ id: 'project-1', name: 'Scoped project' })
            const commands: any[] = []
            queryBus.execute.mockImplementation(async (query) => {
                if (query instanceof XpertAgentExecutionOneQuery) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }
                if ('conditions' in query || 'params' in query) {
                    return {
                        id: 'conversation-1',
                        projectId,
                        xpertId: 'xpert-1',
                        createdById: 'user-1',
                        threadId: 'thread-1',
                        messages: [
                            {
                                id: 'ai-1',
                                role: 'ai',
                                content: 'Pending',
                                executionId: 'execution-1',
                                status: XpertAgentExecutionStatusEnum.INTERRUPTED
                            }
                        ],
                        status: 'interrupted'
                    }
                }
                return null
            })
            commandBus.execute.mockImplementation(async (command) => {
                commands.push(command)

                if (command instanceof CreateMemoryStoreCommand) {
                    return null
                }
                if (command instanceof XpertAgentChatCommand) {
                    return of({
                        data: {
                            type: ChatMessageTypeEnum.EVENT,
                            event: ChatMessageEventTypeEnum.ON_AGENT_END,
                            data: {
                                id: 'execution-1',
                                status: XpertAgentExecutionStatusEnum.SUCCESS
                            }
                        }
                    } as MessageEvent)
                }
                if (command instanceof XpertAgentExecutionUpsertCommand) {
                    return command.execution
                }
                if (command instanceof ChatMessageUpsertCommand) {
                    return command.entity
                }
                if (command instanceof ChatConversationUpsertCommand) {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        status: command.entity.status,
                        title: command.entity.title,
                        error: command.entity.error,
                        operation: command.entity.operation,
                        options: command.entity.options
                    }
                }
                return null
            })

            const stream = await handler.execute(
                new XpertChatCommand(
                    {
                        action: 'resume',
                        conversationId: 'conversation-1',
                        target: {
                            aiMessageId: 'ai-1',
                            executionId: 'execution-1'
                        },
                        decision: {
                            type: 'confirm'
                        }
                    },
                    {
                        xpertId: 'xpert-1'
                    } as any
                )
            )

            await lastValueFrom(stream.pipe(toArray()))

            expect(
                commands.some(
                    (command) =>
                        command instanceof XpertAgentExecutionUpsertCommand &&
                        command.execution.status === XpertAgentExecutionStatusEnum.RUNNING
                )
            ).toBe(false)
            expect(
                commands.some(
                    (command) =>
                        command instanceof ChatMessageUpsertCommand &&
                        command.entity.role === 'ai' &&
                        command.entity.status === 'thinking' &&
                        !command.entity.id
                )
            ).toBe(false)

            const agentCommand = commands.find(
                (command) => command instanceof XpertAgentChatCommand
            ) as XpertAgentChatCommand
            expect(projectService.assertRuntimeAccess).toHaveBeenCalledTimes(projectId ? 1 : 0)
            expect(agentCommand.options.projectId).toBe(projectId)
            expect(projectContextPrompt(agentCommand.options)).toContain(
                projectId ? '"projectName":"Scoped project"' : '"projectName":null'
            )
            expect(agentCommand.options.execution).toEqual({
                id: 'execution-1',
                category: 'agent'
            })
            expect(agentCommand.options.resume).toEqual({
                decision: {
                    type: 'confirm'
                },
                patch: undefined
            })
        }
    )

    it.each([undefined, false, true])('inherits plan mode only when missing on resume (%s)', async (flag) => {
        const commands: any[] = []
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: 'execution-1',
                    threadId: 'thread-1',
                    inputs: {
                        human: {
                            input: 'Plan this change',
                            planMode: true
                        }
                    }
                }
            }
            if ('conditions' in query || 'params' in query) {
                return {
                    id: 'conversation-1',
                    xpertId: 'xpert-1',
                    createdById: 'user-1',
                    threadId: 'thread-1',
                    messages: [
                        {
                            id: 'ai-1',
                            role: 'ai',
                            content: 'Pending',
                            executionId: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.INTERRUPTED
                        }
                    ],
                    status: 'interrupted'
                }
            }
            return null
        })
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                return command.entity
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    status: command.entity.status,
                    title: command.entity.title,
                    error: command.entity.error,
                    operation: command.entity.operation,
                    options: command.entity.options
                }
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'resume',
                    ...(flag === undefined ? {} : { state: { human: { planMode: flag } } }),
                    conversationId: 'conversation-1',
                    target: {
                        aiMessageId: 'ai-1',
                        executionId: 'execution-1'
                    },
                    decision: {
                        type: 'confirm'
                    }
                },
                {
                    xpertId: 'xpert-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.state.human).toEqual({
            planMode: flag ?? true
        })
        expect(agentCommand.options).not.toHaveProperty('planMode')
    })

    it.each([
        undefined,
        { messageEnvelope: { version: 1, source: { type: 'voice', sessionId: 'session' }, presentation: 'runtime' } }
    ])('replays original input and keeps persisted presentation on retry: %j', async (envelopeFields) => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [
                        {
                            id: 'human-1',
                            role: 'human',
                            content: 'Original prompt',
                            ...envelopeFields
                        },
                        {
                            id: 'ai-1',
                            role: 'ai',
                            parentId: 'human-1',
                            content: 'Original answer',
                            executionId: 'execution-old',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    ],
                    status: 'busy',
                    options: {
                        parameters: {
                            input: 'Original prompt'
                        }
                    }
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-new',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-2',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-new',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: 'execution-old',
                    threadId: 'thread-1',
                    checkpointNs: '',
                    checkpointId: 'checkpoint-loop-2',
                    metadata: retryMetadata('checkpoint-input-1', 'checkpoint-loop-2', xpert),
                    type: 'agent',
                    inputs: {
                        input: 'Original prompt'
                    }
                }
            }
            if (query instanceof CopilotCheckpointGetMetadataQuery) {
                switch (query.configurable.checkpoint_id) {
                    case 'checkpoint-loop-2':
                        return createCheckpointTuple('checkpoint-loop-2', 'loop', 'checkpoint-loop-1')
                    case 'checkpoint-loop-1':
                        return createCheckpointTuple('checkpoint-loop-1', 'loop', 'checkpoint-input-1')
                    case 'checkpoint-input-1':
                        return createCheckpointTuple('checkpoint-input-1', 'input', 'checkpoint-prev')
                    default:
                        return null
                }
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'retry',
                    conversationId: 'conversation-1',
                    source: {
                        aiMessageId: 'ai-1'
                    }
                },
                {
                    xpertId: 'xpert-1',
                    messageId: 'ai-1'
                } as any
            )
        )

        const events = await lastValueFrom(stream.pipe(toArray()))
        if (envelopeFields) {
            const started = events.find((event) => event.data.event === ChatMessageEventTypeEnum.ON_CONVERSATION_START)
            expect(started?.data.data).not.toHaveProperty('userMessage')
            expect(started?.data.data.title ?? '').not.toContain('Original prompt')
        }

        expect(
            commands.some((command) => command instanceof ChatMessageUpsertCommand && command.entity.role === 'human')
        ).toBe(false)
        expect(
            commands.some(
                (command) =>
                    command instanceof XpertAgentExecutionUpsertCommand &&
                    command.execution.status === XpertAgentExecutionStatusEnum.RUNNING &&
                    command.execution.inputs?.input === 'Original prompt' &&
                    command.execution.metadata?.retriedFromExecutionId === 'execution-old' &&
                    command.execution.type === 'agent' &&
                    !command.execution.parentId
            )
        ).toBe(true)

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.options.resume).toBeUndefined()
        expect(agentCommand.options.checkpointId).toBe('checkpoint-input-1')
    })

    it('validates an explicit retry checkpoint against the saved execution input', async () => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [
                        {
                            id: 'human-1',
                            role: 'human',
                            content: 'Original prompt'
                        },
                        {
                            id: 'ai-1',
                            role: 'ai',
                            parentId: 'human-1',
                            content: 'Original answer',
                            executionId: 'execution-old',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    ],
                    status: 'busy',
                    options: {
                        parameters: {
                            input: 'Original prompt'
                        }
                    }
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-new',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-2',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-new',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: 'execution-old',
                    threadId: 'thread-1',
                    checkpointNs: '',
                    checkpointId: 'checkpoint-loop-2',
                    metadata: retryMetadata('checkpoint-history-1', 'checkpoint-loop-2', xpert),
                    inputs: {
                        input: 'Original prompt'
                    }
                }
            }
            if (query instanceof CopilotCheckpointGetMetadataQuery) {
                return {
                    config: { configurable: query.configurable },
                    metadata: {
                        source: query.configurable.checkpoint_id === 'checkpoint-history-1' ? 'input' : 'loop'
                    },
                    parentConfig: {
                        configurable: {
                            thread_id: 'thread-1',
                            checkpoint_ns: '',
                            checkpoint_id: 'checkpoint-history-1'
                        }
                    }
                }
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'retry',
                    conversationId: 'conversation-1',
                    source: {
                        aiMessageId: 'ai-1'
                    },
                    checkpointId: 'checkpoint-history-1'
                },
                {
                    xpertId: 'xpert-1',
                    messageId: 'ai-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.options.checkpointId).toBe('checkpoint-history-1')
        expect(queryBus.execute.mock.calls.some(([query]) => query instanceof CopilotCheckpointGetMetadataQuery)).toBe(
            true
        )
    })

    it('uses the requested ai message instead of the latest ai message when retrying', async () => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [
                        {
                            id: 'human-1',
                            role: 'human',
                            content: 'Original prompt 1'
                        },
                        {
                            id: 'ai-1',
                            role: 'ai',
                            parentId: 'human-1',
                            content: 'Original answer 1',
                            executionId: 'execution-old-1',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        },
                        {
                            id: 'human-2',
                            role: 'human',
                            content: 'Original prompt 2'
                        },
                        {
                            id: 'ai-2',
                            role: 'ai',
                            parentId: 'human-2',
                            content: 'Original answer 2',
                            executionId: 'execution-old-2',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    ],
                    status: 'busy',
                    options: {
                        parameters: {
                            locale: 'zh-CN',
                            input: 'Latest prompt'
                        }
                    }
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-new',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-2',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-new',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                if (query.id === 'execution-old-1') {
                    return {
                        id: 'execution-old-1',
                        threadId: 'thread-1',
                        checkpointNs: '',
                        checkpointId: 'checkpoint-loop-1',
                        metadata: retryMetadata('checkpoint-input-1', 'checkpoint-loop-1', xpert),
                        inputs: {
                            input: 'Original prompt 1'
                        }
                    }
                }
                if (query.id === 'execution-old-2') {
                    return {
                        id: 'execution-old-2',
                        threadId: 'thread-1',
                        checkpointNs: '',
                        checkpointId: 'checkpoint-loop-2',
                        metadata: retryMetadata('checkpoint-input-2', 'checkpoint-loop-2', xpert),
                        inputs: {
                            input: 'Original prompt 2'
                        }
                    }
                }
            }
            if (query instanceof CopilotCheckpointGetMetadataQuery) {
                switch (query.configurable.checkpoint_id) {
                    case 'checkpoint-loop-1':
                        return createCheckpointTuple('checkpoint-loop-1', 'loop', 'checkpoint-input-1')
                    case 'checkpoint-input-1':
                        return createCheckpointTuple('checkpoint-input-1', 'input', 'checkpoint-prev-1')
                    case 'checkpoint-loop-2':
                        return createCheckpointTuple('checkpoint-loop-2', 'loop', 'checkpoint-input-2')
                    case 'checkpoint-input-2':
                        return createCheckpointTuple('checkpoint-input-2', 'input', 'checkpoint-prev-2')
                    default:
                        return null
                }
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'retry',
                    conversationId: 'conversation-1',
                    source: {
                        aiMessageId: 'ai-1'
                    }
                },
                {
                    xpertId: 'xpert-1',
                    messageId: 'ai-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const executionCommand = commands.find(
            (command) =>
                command instanceof XpertAgentExecutionUpsertCommand &&
                command.execution.status === XpertAgentExecutionStatusEnum.RUNNING
        ) as XpertAgentExecutionUpsertCommand
        expect(executionCommand.execution.inputs).toEqual({
            locale: 'zh-CN',
            input: 'Original prompt 1'
        })

        const agentCommand = commands.find(
            (command) => command instanceof XpertAgentChatCommand
        ) as XpertAgentChatCommand
        expect(agentCommand.options.checkpointId).toBe('checkpoint-input-1')
    })

    it('falls back to the retried human prompt when source execution inputs are empty', async () => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [
                        {
                            id: 'human-1',
                            role: 'human',
                            content: 'Original prompt'
                        },
                        {
                            id: 'ai-1',
                            role: 'ai',
                            parentId: 'human-1',
                            content: 'Original answer',
                            executionId: 'execution-old',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    ],
                    status: 'busy',
                    options: {
                        parameters: {
                            locale: 'zh-CN'
                        }
                    }
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-new',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-2',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-new',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: 'execution-old',
                    threadId: 'thread-1',
                    checkpointNs: '',
                    checkpointId: 'checkpoint-loop-1',
                    metadata: retryMetadata('checkpoint-input-1', 'checkpoint-loop-1', xpert),
                    inputs: {
                        temperature: 'low'
                    }
                }
            }
            if (query instanceof CopilotCheckpointGetMetadataQuery) {
                switch (query.configurable.checkpoint_id) {
                    case 'checkpoint-loop-1':
                        return createCheckpointTuple('checkpoint-loop-1', 'loop', 'checkpoint-input-1')
                    case 'checkpoint-input-1':
                        return createCheckpointTuple('checkpoint-input-1', 'input', 'checkpoint-prev')
                    default:
                        return null
                }
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'retry',
                    conversationId: 'conversation-1',
                    source: {
                        aiMessageId: 'ai-1'
                    }
                },
                {
                    xpertId: 'xpert-1',
                    messageId: 'ai-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const executionCommand = commands.find(
            (command) =>
                command instanceof XpertAgentExecutionUpsertCommand &&
                command.execution.status === XpertAgentExecutionStatusEnum.RUNNING
        ) as XpertAgentExecutionUpsertCommand
        expect(executionCommand.execution.inputs).toEqual({
            locale: 'zh-CN',
            input: 'Original prompt',
            temperature: 'low'
        })
    })

    it('extracts retry human input from a stored graph state payload', async () => {
        const commands: any[] = []
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)

            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [
                        {
                            id: 'human-1',
                            role: 'human',
                            content: 'Original prompt'
                        },
                        {
                            id: 'ai-1',
                            role: 'ai',
                            parentId: 'human-1',
                            content: 'Original answer',
                            executionId: 'execution-old',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    ],
                    status: 'busy',
                    options: {
                        parameters: {
                            locale: 'zh-CN'
                        }
                    }
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                if (command.execution.status === XpertAgentExecutionStatusEnum.RUNNING) {
                    return {
                        id: 'execution-new',
                        threadId: 'thread-1'
                    }
                }
                return command.execution
            }
            if (command instanceof ChatMessageUpsertCommand) {
                if (command.entity.role === 'ai' && command.entity.status === 'thinking') {
                    return {
                        id: 'ai-2',
                        ...command.entity
                    }
                }
                return command.entity
            }
            if (command instanceof XpertAgentChatCommand) {
                return of({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_END,
                        data: {
                            id: 'execution-new',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    }
                } as MessageEvent)
            }
            return null
        })
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: 'execution-old',
                    threadId: 'thread-1',
                    checkpointNs: '',
                    checkpointId: 'checkpoint-loop-1',
                    metadata: retryMetadata('checkpoint-input-1', 'checkpoint-loop-1', xpert),
                    inputs: {
                        human: {
                            input: '',
                            temperature: 'low'
                        }
                    }
                }
            }
            if (query instanceof CopilotCheckpointGetMetadataQuery) {
                switch (query.configurable.checkpoint_id) {
                    case 'checkpoint-loop-1':
                        return createCheckpointTuple('checkpoint-loop-1', 'loop', 'checkpoint-input-1')
                    case 'checkpoint-input-1':
                        return createCheckpointTuple('checkpoint-input-1', 'input', 'checkpoint-prev')
                    default:
                        return null
                }
            }
            return null
        })

        const stream = await handler.execute(
            new XpertChatCommand(
                {
                    action: 'retry',
                    conversationId: 'conversation-1',
                    source: {
                        aiMessageId: 'ai-1'
                    }
                },
                {
                    xpertId: 'xpert-1',
                    messageId: 'ai-1'
                } as any
            )
        )

        await lastValueFrom(stream.pipe(toArray()))

        const executionCommand = commands.find(
            (command) =>
                command instanceof XpertAgentExecutionUpsertCommand &&
                command.execution.status === XpertAgentExecutionStatusEnum.RUNNING
        ) as XpertAgentExecutionUpsertCommand
        expect(executionCommand.execution.inputs).toEqual({
            locale: 'zh-CN',
            input: 'Original prompt',
            temperature: 'low'
        })
    })

    it('throws when the saved retry input checkpoint is unavailable', async () => {
        commandBus.execute.mockImplementation(async (command) => {
            if (command instanceof CreateMemoryStoreCommand) {
                return null
            }
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    messages: [
                        {
                            id: 'human-1',
                            role: 'human',
                            content: 'Original prompt'
                        },
                        {
                            id: 'ai-1',
                            role: 'ai',
                            parentId: 'human-1',
                            content: 'Original answer',
                            executionId: 'execution-old',
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        }
                    ],
                    status: 'busy',
                    options: {
                        parameters: {
                            input: 'Original prompt'
                        }
                    }
                }
            }
            return null
        })
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: 'execution-old',
                    threadId: 'thread-1',
                    checkpointNs: '',
                    checkpointId: 'checkpoint-loop-2',
                    metadata: retryMetadata('checkpoint-input-1', 'checkpoint-loop-2', xpert),
                    inputs: {
                        input: 'Original prompt'
                    }
                }
            }
            if (query instanceof CopilotCheckpointGetMetadataQuery) {
                switch (query.configurable.checkpoint_id) {
                    case 'checkpoint-loop-2':
                        return createCheckpointTuple('checkpoint-loop-2', 'loop', 'checkpoint-loop-1')
                    case 'checkpoint-loop-1':
                        return createCheckpointTuple('checkpoint-loop-1', 'loop')
                    default:
                        return null
                }
            }
            return null
        })

        await expect(
            handler.execute(
                new XpertChatCommand(
                    {
                        action: 'retry',
                        conversationId: 'conversation-1',
                        source: {
                            aiMessageId: 'ai-1'
                        }
                    },
                    {
                        xpertId: 'xpert-1',
                        messageId: 'ai-1'
                    } as any
                )
            )
        ).rejects.toMatchObject({ response: { code: 'conversation_recovery_unavailable' } })
    })
})

function createCheckpointTuple(checkpointId: string, source: 'input' | 'loop', parentId?: string) {
    return {
        config: {
            configurable: {
                thread_id: 'thread-1',
                checkpoint_ns: '',
                checkpoint_id: checkpointId
            }
        },
        checkpoint: {
            channel_values: {}
        },
        metadata: {
            source,
            step: source === 'input' ? -1 : 1,
            parents: {}
        },
        parentConfig: parentId
            ? {
                  configurable: {
                      thread_id: 'thread-1',
                      checkpoint_ns: '',
                      checkpoint_id: parentId
                  }
              }
            : undefined,
        pendingWrites: []
    }
}

function retryMetadata(inputId: string, latestId: string, team: Partial<IXpert>) {
    return {
        recovery: {
            version: 1 as const,
            graphRevision: threadGraphRevision({ nodes: [], connections: [] }, undefined, team),
            input: { threadId: 'thread-1', checkpointNs: '', checkpointId: inputId },
            latest: { threadId: 'thread-1', checkpointNs: '', checkpointId: latestId }
        }
    }
}
