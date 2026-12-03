jest.mock('../../../xpert-toolset', () => ({
    ToolsetGetToolsCommand: class ToolsetGetToolsCommand {
        constructor(
            public readonly ids: string[],
            public readonly environment?: Record<string, unknown>
        ) {}
    }
}))

jest.mock('../../../shared', () => ({
    _BaseToolset: class BaseToolset {},
    BuiltinToolset: class BuiltinToolset {},
    closeToolsets: jest.fn(async () => undefined),
    identifyAgent: (agent: { key?: string; name?: string }) => ({ key: agent.key, name: agent.name })
}))

import { AIMessage, AIMessageChunk, ToolMessage } from '@langchain/core/messages'
import { tool } from '@langchain/core/tools'
import type { PregelTaskDescription } from '@langchain/langgraph/dist/pregel/types'
import { z } from 'zod/v3'
import { channelName, type IXpertAgent, type TManagedInterrupt } from '@xpert-ai/contracts'
import type { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ToolsetGetToolsCommand } from '../../../xpert-toolset'
import { CompleteToolCallsQuery } from '../complete-tool-calls.query'
import { CompleteToolCallsHandler } from './complete-tool-calls.handler'

describe('CompleteToolCallsHandler workspace scope', () => {
    it.each([AIMessage, AIMessageChunk])(
        'enriches distinct same-name approvals after tool results (%p)',
        async (Message) => {
            const calls = [0, 1, 2, 3].map((index) => ({ id: `call-${index}`, name: 'read', args: { index } }))
            const tasks: PregelTaskDescription[] = [1, 2, 3].map((index) => ({
                id: `task-${index}`,
                name: 'read',
                interrupts: [{ value: 'approve' }],
                path: ['__pregel_push', index]
            }))
            const read = tool(async () => 'OK', {
                name: 'read',
                description: 'Read a file',
                schema: z.object({ index: z.number() })
            })
            const commandBus = { execute: jest.fn().mockResolvedValue([{ initTools: async () => [read] }]) }
            const queryBus = { execute: jest.fn().mockResolvedValue({ key: 'agent_current', toolsetIds: [] }) }
            const handler = new CompleteToolCallsHandler(
                commandBus as unknown as CommandBus,
                queryBus as unknown as QueryBus
            )
            const operation = await handler.execute(
                new CompleteToolCallsQuery(
                    'xpert',
                    tasks,
                    {
                        agent_old_channel: {
                            agent: { key: 'agent_old' },
                            messages: [
                                new Message({ content: '', tool_calls: [{ id: 'old', name: 'read', args: {} }] })
                            ]
                        },
                        agent_current_channel: {
                            agent: { key: 'agent_current' },
                            messages: [
                                new Message({ content: '', tool_calls: calls }),
                                new ToolMessage({ content: 'OK', tool_call_id: 'call-0' })
                            ]
                        }
                    },
                    false,
                    'project',
                    {
                        channel_values: {
                            __pregel_tasks: [[], calls.map((toolCall) => ({ node: 'read', args: { toolCall } }))]
                        }
                    }
                )
            )
            expect(operation.tasks.map((task) => task.call.id)).toEqual(['call-1', 'call-2', 'call-3'])
            expect(operation.tasks.map((task) => task.call.args)).toEqual([{ index: 1 }, { index: 2 }, { index: 3 }])
            expect(operation.tasks.every((task) => task.type === 'tool')).toBe(true)
            expect(queryBus.execute.mock.calls.every(([query]) => query.agentKey === 'agent_current')).toBe(true)
        }
    )

    it.each([
        ['Project', 'project-1'],
        ['user-Xpert', undefined]
    ] as const)('passes persisted Xpert policy through the %s toolset lookup', async (_label, projectId) => {
        const commandBus = { execute: jest.fn().mockResolvedValue([]) }
        const agent = {
            key: 'release_channel_assistant',
            toolsetIds: ['toolset-1'],
            team: {
                id: 'xpert-1',
                workspaceId: 'workspace-1',
                workspaceDataScope: 'user'
            }
        } as IXpertAgent
        const queryBus = { execute: jest.fn().mockResolvedValue(agent) }
        const handler = new CompleteToolCallsHandler(
            commandBus as unknown as CommandBus,
            queryBus as unknown as QueryBus
        )
        const toolCall = { id: 'call-1', name: 'search', type: 'tool_call' as const, args: {} }

        await handler.execute(
            new CompleteToolCallsQuery(
                'xpert-1',
                [{ id: 'task-1', name: 'search' }] as never,
                {
                    [channelName(agent.key)]: {
                        agent: { key: agent.key },
                        messages: [new AIMessageChunk({ content: '', tool_calls: [toolCall] })]
                    }
                } as never,
                false,
                projectId
            )
        )

        const getToolsCommand = commandBus.execute.mock.calls[0][0] as ToolsetGetToolsCommand
        expect(queryBus.execute.mock.calls[0][0].agentKey).toBe('release_channel_assistant')
        expect(getToolsCommand.environment).toEqual(
            expect.objectContaining({
                projectId,
                workspaceId: 'workspace-1',
                xpertId: 'xpert-1',
                workspaceDataScope: 'user'
            })
        )
        expect(getToolsCommand.environment).not.toHaveProperty('catalog')
        expect(getToolsCommand.environment).not.toHaveProperty('scopeId')
        expect(getToolsCommand.environment).not.toHaveProperty('isolateByUser')
    })
})

describe('CompleteToolCallsHandler managed interrupts', () => {
    const managed: TManagedInterrupt = {
        handling: 'owner',
        type: 'manual_prerequisite',
        requestId: 'request-1',
        title: 'Manual step',
        message: 'Confirm through the owning service'
    }
    const fixture = (interrupts: PregelTaskDescription['interrupts']) => {
        const call = { id: 'call', name: 'manual_step', args: {} }
        const task: PregelTaskDescription = { id: 'task', name: call.name, path: ['__pregel_push', 0], interrupts }
        const checkpoint = {
            channel_values: { __pregel_tasks: [[], [{ node: task.name, args: { toolCall: call } }]] }
        }
        const commandBus = {
            execute: jest
                .fn()
                .mockResolvedValue([{ initTools: async () => [{ name: call.name, description: 'Step' }] }])
        }
        const queryBus = { execute: jest.fn().mockResolvedValue({ key: 'agent_current', toolsetIds: [] }) }
        const handler = new CompleteToolCallsHandler(
            commandBus as unknown as CommandBus,
            queryBus as unknown as QueryBus
        )
        const query = new CompleteToolCallsQuery(
            'xpert',
            [task],
            {
                [channelName('agent_current')]: {
                    agent: { key: 'agent_current' },
                    messages: [new AIMessage({ content: '', tool_calls: [call] })]
                }
            },
            false,
            undefined,
            checkpoint
        )
        return { commandBus, queryBus, handler, query, task, call }
    }

    it.each(['manual_prerequisite', 'external_review'])(
        'preserves producer-owned %s without tool lookup',
        async (type) => {
            const f = fixture([{ value: { ...managed, type } }])
            const result = await f.handler.execute(f.query)
            expect(result.tasks[0]).toBe(f.task)
            expect(result.tasks[0]).not.toHaveProperty('call')
            expect(f.commandBus.execute).not.toHaveBeenCalled()
            expect(f.queryBus.execute).not.toHaveBeenCalled()
        }
    )

    it.each([
        ['ordinary approval', [{ value: 'approve' }]],
        ['static approval', []],
        ['unmarked payload', [{ value: { ...managed, handling: undefined } }]],
        ['incomplete owned payload', [{ value: { ...managed, requestId: '' } }]],
        ['mixed ownership', [{ value: managed }, { value: 'approve' }]]
    ] satisfies [string, PregelTaskDescription['interrupts']][])(
        'retains approval resolution for %s on the same tool',
        async (_label, interrupts) => {
            const f = fixture(interrupts)
            const result = await f.handler.execute(f.query)
            expect(result.tasks[0]).toMatchObject({ type: 'tool', call: f.call })
            expect(f.commandBus.execute).toHaveBeenCalledTimes(1)
            expect(f.queryBus.execute).toHaveBeenCalledTimes(1)
        }
    )
})
