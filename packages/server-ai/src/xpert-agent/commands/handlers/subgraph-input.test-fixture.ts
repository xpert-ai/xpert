jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
jest.mock('../../../xpert-middleware/thread-reference.runtime', () => ({
    createThreadReferenceMiddleware: jest.fn(async () => ({
        key: '__thread_reference_middleware__',
        middleware: { name: 'ThreadReferenceMiddleware' }
    }))
}))

import { AIMessage, BaseMessage } from '@langchain/core/messages'
import { RunnableLambda } from '@langchain/core/runnables'
import { tool } from '@langchain/core/tools'
import { MemorySaver } from '@langchain/langgraph'
import {
    channelName,
    IEnvironment,
    IXpert,
    IXpertAgent,
    IXpertAgentExecution,
    WorkflowNodeTypeEnum
} from '@xpert-ai/contracts'
import { Logger } from '@nestjs/common'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { AgentRuntimeRegistry, BUILTIN_GLOBAL_SCOPE } from '@xpert-ai/plugin-sdk'
import { AgentInvocationGraphService } from '../../../agent-invocation/agent-invocation-graph.service'
import { AgentInvocationRuntime } from '../../../agent-invocation/invocation-runtime'
import { MemoryInvocationStore } from '../../../agent-invocation/invocation-test-store'
import { NativeAgentCompiler } from '../../../agent-invocation/native-agent.compiler'
import { NativeAgentRuntimeStrategy } from '../../../agent-invocation/native-agent.strategy'
import type { ExecutionControlStore } from '../../../execution-control/execution-control.store'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands'
import { XpertAgentExecutionOneQuery } from '../../../xpert-agent-execution/queries'
import { GetXpertWorkflowQuery } from '../../../xpert/queries/get-xpert-workflow.query'
import type { CommandBus, QueryBus } from '@nestjs/cqrs'
import type { AgentMiddleware, IAgentMiddlewareContext, IAgentMiddlewareStrategy } from '@xpert-ai/plugin-sdk'
import { z } from 'zod'
import type { AgentMiddlewareRuntimeService } from '../../../shared/agent/middleware-runtime'
import { setModelVisionSupport } from '../../../copilot-model/model-capabilities'
import { XpertAgentSubgraphCommand } from '../subgraph.command'
import { CreateNodeStagePendingSteerFollowUpsCommand } from '../create-node-stage-pending-steer-follow-ups.command'
import { CreateNodeConsumePendingSteerFollowUpsCommand } from '../create-node-consume-pending-steer-follow-ups.command'
import { CreateNodeStagePendingSteerFollowUpsHandler } from './create-node-stage-pending-steer-follow-ups.handler'
import { CreateNodeConsumePendingSteerFollowUpsHandler } from './create-node-consume-pending-steer-follow-ups.handler'
import { XpertAgentSubgraphHandler } from './subgraph.handler'

export const agentKey = 'agent-1'
export const agentChannel = channelName(agentKey)
export const toolName = 'test_operation'
export const config = {
    configurable: {
        thread_id: 'input-test',
        checkpoint_ns: '',
        tenantId: 'tenant',
        organizationId: 'org',
        userId: 'user',
        agentKey,
        rootAgentKey: agentKey,
        executionId: 'execution-1'
    },
    recursionLimit: 30
}

export function createInputGraphFixture(
    options: {
        beforeModel?: boolean
        disableMessageHistory?: boolean
        promptTemplates?: IXpertAgent['promptTemplates']
        middleware?: AgentMiddleware
        middlewareStrategy?: IAgentMiddlewareStrategy
        observeMiddleware?: (context: IAgentMiddlewareContext) => void
        xpertId?: string
        localFollower?: { workspaceId: string }
        middlewareConnected?: boolean
        additionalMiddlewareStrategies?: IAgentMiddlewareStrategy[]
    } = {}
) {
    jest.spyOn(Logger.prototype, 'verbose').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
    const saver = new MemorySaver()
    const requests: BaseMessage[][] = []
    const model = jest.fn(async (messages: BaseMessage[]): Promise<AIMessage> => {
        const last = messages.at(-1)
        if (last?.getType() === 'tool') return new AIMessage('tool completed')
        const human = messages.filter((message) => message.getType() === 'human').at(-1)
        if (human?.content === 'hi') return new AIMessage('hello')
        return new AIMessage({ content: '', tool_calls: [{ id: `call-${requests.length}`, name: toolName, args: {} }] })
    })
    const toolRun = jest.fn(async () => 'done')
    const testTool = tool(() => toolRun(), { name: toolName, description: 'Test operation', schema: z.object({}) })
    const chatModel = setModelVisionSupport(
        RunnableLambda.from(async (messages: BaseMessage[]) => {
            requests.push(messages)
            return model(messages)
        }),
        false
    )
    const bindTools = jest.fn((_tools: unknown[]) => chatModel)
    Object.defineProperty(chatModel, 'bindTools', { value: bindTools })
    const beforeModel = jest.fn(async () => undefined)
    const middleware: AgentMiddleware = {
        name: 'input-test',
        tools: [testTool],
        ...(options.beforeModel ? { beforeModel } : {}),
        ...options.middleware
    }
    const agent = {
        key: agentKey,
        name: 'Input test',
        prompt: 'Follow the latest user input.',
        toolsetIds: [],
        knowledgebaseIds: [],
        promptTemplates: options.promptTemplates,
        options: {
            fileUnderstanding: { enabled: false },
            disableMessageHistory: options.disableMessageHistory
        },
        team: {
            id: options.xpertId ?? 'xpert-1',
            tenantId: 'tenant',
            workspaceId: 'workspace',
            organizationId: 'org',
            agentConfig: {},
            copilotModel: {
                model: 'test',
                copilot: { modelProvider: { providerName: 'test' }, copilotModel: { model: 'test' } }
            }
        }
    }
    const followers = options.localFollower
        ? [{ ...agent, key: 'buyer', name: 'Buyer', team: { ...agent.team, ...options.localFollower } }]
        : []
    const agents = [{ ...agent, followers }, ...followers]
    const definition = {
        nodes: [
            ...agents.map((entity) => ({ type: 'agent', key: entity.key, entity })),
            ...(options.additionalMiddlewareStrategies ?? []).map((strategy) => ({
                type: 'workflow',
                key: strategy.meta.name,
                entity: { type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: strategy.meta.name }
            })),
            ...(options.middlewareConnected === false
                ? []
                : [
                      {
                          type: 'workflow',
                          key: 'input_middleware',
                          entity: {
                              type: WorkflowNodeTypeEnum.MIDDLEWARE,
                              provider: options.middlewareStrategy?.meta.name ?? 'input-test'
                          }
                      }
                  ])
        ],
        connections: [
            ...(options.additionalMiddlewareStrategies ?? []).map((strategy) => ({
                type: 'workflow',
                from: agentKey,
                to: strategy.meta.name
            })),
            ...followers.map(({ key }) => ({ type: 'agent', from: agentKey, to: key })),
            ...(options.middlewareConnected === false
                ? []
                : agents.map(({ key }) => ({ type: 'workflow', from: key, to: 'input_middleware' })))
        ]
    }
    const repository = { find: jest.fn().mockResolvedValue([]), save: jest.fn() }
    const queryBus = {
        execute: jest.fn(async (query: object) => {
            if (query instanceof GetXpertWorkflowQuery) {
                return {
                    agent: agents.find(({ key }) => key === query.agentKey),
                    graph: definition,
                    next: [],
                    fail: []
                }
            }
            if (query instanceof XpertAgentExecutionOneQuery) return { id: query.id }
            switch (query.constructor.name) {
                case 'GetXpertChatModelQuery':
                    return chatModel
                default:
                    throw new Error(`Unexpected query ${query.constructor.name}`)
            }
        })
    }
    const commandBus = {
        execute: jest.fn(async (command: object) => {
            if (command instanceof XpertAgentSubgraphCommand) return handler.execute(command)
            if (command instanceof XpertAgentExecutionUpsertCommand)
                return { ...command.execution, id: command.execution.id ?? 'child-execution' }
            if (command instanceof CreateNodeStagePendingSteerFollowUpsCommand)
                return new CreateNodeStagePendingSteerFollowUpsHandler(repository as never).execute(command)
            if (command instanceof CreateNodeConsumePendingSteerFollowUpsCommand)
                return new CreateNodeConsumePendingSteerFollowUpsHandler(
                    commandBus as unknown as CommandBus,
                    queryBus as unknown as QueryBus,
                    repository as never
                ).execute(command)
            if (command.constructor.name === 'ToolsetGetToolsCommand') return []
            throw new Error(`Unexpected command ${command.constructor.name}`)
        })
    }
    const runtime = {
        createScopedApi: jest.fn().mockReturnValue({}),
        resolveSelectedConnectorRuntimeBindings: jest.fn().mockResolvedValue([])
    }
    const handler = new XpertAgentSubgraphHandler(
        saver as never,
        commandBus as unknown as CommandBus,
        queryBus as unknown as QueryBus,
        { t: jest.fn(), translate: jest.fn() } as never,
        null,
        runtime as unknown as AgentMiddlewareRuntimeService,
        { findOne: jest.fn(async (id: string) => ({ id })) } as never
    )
    if (options.localFollower) {
        const commands = commandBus as unknown as CommandBus
        const queries = queryBus as unknown as QueryBus
        const registry = new AgentRuntimeRegistry({} as DiscoveryService, new Reflector())
        registry.register('xpert', new NativeAgentRuntimeStrategy(), {
            kind: 'builtin',
            scopeKey: BUILTIN_GLOBAL_SCOPE
        })
        const controls = { runAttached: (_id: string, _parent: string, run: () => Promise<unknown>) => run() }
        const compiler = new NativeAgentCompiler(commands, queries, controls as unknown as ExecutionControlStore)
        const invocations = new AgentInvocationRuntime(new MemoryInvocationStore(), registry)
        Object.defineProperty(handler, 'invocationGraph', {
            value: new AgentInvocationGraphService(commands, queries, null, invocations, compiler, null)
        })
    }
    Object.defineProperty(handler, 'agentMiddlewareRegistry', {
        value: {
            getSource: () => ({ kind: 'builtin' }),
            get: (name: string) => {
                const additional = options.additionalMiddlewareStrategies?.find(
                    (strategy) => strategy.meta.name === name
                )
                if (additional) return additional
                if (options.middlewareStrategy) {
                    if (options.middlewareStrategy.meta.name === name) return options.middlewareStrategy
                    throw new Error(`Unexpected middleware provider: ${name}`)
                }
                return {
                    createMiddleware: (_options: object, context: IAgentMiddlewareContext) => {
                        options.observeMiddleware?.(context)
                        return middleware
                    }
                }
            }
        }
    })
    const compile = async (overrides: Partial<XpertAgentSubgraphCommand['options']> = {}) => {
        const controller = new AbortController()
        return (
            await handler.execute(
                new XpertAgentSubgraphCommand(
                    agentKey,
                    {
                        id: options.xpertId ?? 'xpert-1',
                        tenantId: 'tenant',
                        workspaceId: 'workspace'
                    } as IXpert,
                    {
                        isStart: true,
                        isDraft: true,
                        mute: [],
                        store: null,
                        subscriber: null,
                        execution: { id: 'execution-1' } as IXpertAgentExecution,
                        rootController: controller,
                        signal: controller.signal,
                        channel: agentChannel,
                        thread_id: config.configurable.thread_id,
                        conversationId: 'conversation-1',
                        environment: { variables: [] } as IEnvironment,
                        partners: [],
                        ...overrides
                    }
                )
            )
        ).graph
    }
    const addMiddleware = (strategy: IAgentMiddlewareStrategy, settings?: object) => {
        const provider = strategy.meta.name
        ;(options.additionalMiddlewareStrategies ??= []).push(strategy)
        definition.nodes.push({
            type: 'workflow',
            key: provider,
            entity: { type: WorkflowNodeTypeEnum.MIDDLEWARE, provider, ...(settings ? { options: settings } : {}) }
        })
        definition.connections.push({ type: 'workflow', from: agentKey, to: provider })
    }
    return {
        compile,
        saver,
        model,
        toolRun,
        requests,
        beforeModel,
        repository,
        bindTools,
        commandBus,
        queryBus,
        addMiddleware
    }
}

export function input(text: string) {
    return {
        human: { input: text },
        input: text,
        sys: {
            language: 'en-US',
            user_email: 'user@example.com',
            timezone: 'UTC',
            date: '2026-10-27',
            datetime: '2026-10-27',
            common_times: ''
        }
    }
}

export function humanMessages(messages: BaseMessage[]) {
    return messages.filter((message) => message.getType() === 'human')
}
