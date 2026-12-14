import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages'
import { Annotation, END, MemorySaver, messagesStateReducer, Send, START, StateGraph } from '@langchain/langgraph'
import type { RunnableConfig } from '@langchain/core/runnables'
import type { CommandBus, QueryBus } from '@nestjs/cqrs'
import { Subscriber } from 'rxjs'
import { WorkflowNodeTypeEnum, type IXpertAgentExecution } from '@xpert-ai/contracts'
import { runtimeStreamPayload } from '../../../ai/runtime-presentation'
import { serializeRunStreamPayload } from '../../../shared/stream/run-stream-payload'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands'
import { XpertAgentExecutionOneQuery } from '../../../xpert-agent-execution/queries'
import { routeAgentToolCalls } from '../../commands/handlers/agent-navigation'
import { installAgentToolSnapshots } from '../../commands/handlers/agent-tool-snapshots'
import { XpertAgentSubgraphCommand } from '../../commands/subgraph.command'
import { createWorkflowTaskTools } from './index'

it.each([false, true])(
    'correlates repeated Workflow Tasks through the parent tool calls (legacy=%s)',
    async (legacy) => {
        const position = { x: 0, y: 0 }
        const agent = { key: 'review', name: 'Reviewer', title: 'Review' }
        const events: unknown[] = []
        const rows = new Map<string, Partial<IXpertAgentExecution>>()
        const invoke = jest.fn(async (input: { human: { input: string } }, config: RunnableConfig) => {
            expect(input).toEqual({ human: { input: expect.any(String) }, sys: { language: 'en' } })
            expect(config.metadata).toMatchObject({
                executionId: config.configurable.executionId,
                parentExecutionId: 'parent'
            })
            return { messages: [new AIMessage('intermediate'), new AIMessage('done ' + input.human.input)] }
        })
        const execute = async (command: unknown) => {
            if (command instanceof XpertAgentSubgraphCommand) return { agent, graph: { invoke } }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                const id = command.execution.id ?? 'child-' + command.execution.metadata.sourceToolCallId
                rows.set(id, { ...command.execution, id })
                return rows.get(id)
            }
            if (command instanceof XpertAgentExecutionOneQuery) return rows.get(command.id)
            throw new Error('Unexpected operation')
        }
        const { tools } = await createWorkflowTaskTools(
            'leader',
            {
                nodes: [
                    {
                        type: 'workflow',
                        key: 'task',
                        position,
                        entity: { id: 'task', key: 'task', type: WorkflowNodeTypeEnum.TASK }
                    },
                    { type: 'agent', key: 'review', position, entity: agent }
                ],
                connections: [
                    { key: 'route', type: 'workflow', from: 'leader', to: 'task' },
                    { key: 'worker', type: 'agent', from: 'task', to: 'review' }
                ]
            },
            {
                commandBus: { execute } as unknown as CommandBus,
                queryBus: { execute } as unknown as QueryBus,
                mute: [],
                store: undefined,
                isDraft: false,
                subscriber: new Subscriber<MessageEvent>({
                    next: (event) => events.push(runtimeStreamPayload(serializeRunStreamPayload(event.data))),
                    complete: () => {},
                    error: (error) => {
                        throw error
                    }
                })
            }
        )
        const calls = ['a', 'b'].map((id) => ({
            id,
            name: 'task',
            args: { description: id, subagent_type: 'Reviewer' }
        }))
        const State = Annotation.Root({
            sys: Annotation<{ language: string }>(),
            messages: Annotation<BaseMessage[]>({ reducer: messagesStateReducer, default: () => [] })
        })
        const graph = installAgentToolSnapshots(
            new StateGraph(State)
                .addNode('task', tools[0].graph)
                .addConditionalEdges(
                    START,
                    (state, config) =>
                        legacy
                            ? calls.map((toolCall) => new Send('task', { ...state, toolCall }))
                            : routeAgentToolCalls(calls, state, new Set(['task']), 'unknown', config),
                    ['task']
                )
                .addEdge('task', END)
                .compile({ checkpointer: new MemorySaver() })
        )
        const result = await graph.invoke(
            { messages: [new HumanMessage('parent history')], sys: { language: 'en' } },
            { configurable: { thread_id: 'thread', executionId: 'parent' }, metadata: { executionId: 'parent' } }
        )
        expect(invoke).toHaveBeenCalledTimes(2)
        expect(rows.size).toBe(2)
        expect(events).toHaveLength(4)
        expect(result.messages).toHaveLength(3)
        for (const { id } of calls) {
            const identity = { invocationKind: 'sub_agent', sourceToolCallId: id }
            expect(rows.get('child-' + id)).toMatchObject({
                metadata: identity,
                parentId: 'parent',
                threadId: 'thread'
            })
            for (const event of ['on_agent_start', 'on_agent_end']) {
                expect(events).toContainEqual({
                    type: 'event',
                    event,
                    data: expect.objectContaining({ id: 'child-' + id, parentId: 'parent', ...identity })
                })
            }
            expect(
                result.messages.filter((message) => message instanceof ToolMessage && message.tool_call_id === id)
            ).toMatchObject([{ content: 'done ' + id }])
        }
    }
)
