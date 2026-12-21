import { delegationTitle, delegationDisplay } from '../../../shared/agent/delegation-title'
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'
import { ToolMessage } from '@langchain/core/messages'
import { RunnableLambda } from '@langchain/core/runnables'
import { tool } from '@langchain/core/tools'
import { CompiledStateGraph } from '@langchain/langgraph'
import {
    agentLabel,
    channelName,
    ChatMessageEventTypeEnum,
    IWFNTask,
    IXpertAgent,
    IXpertAgentExecution,
    STATE_VARIABLE_HUMAN,
    STATE_VARIABLE_SYS,
    TAgentRunnableConfigurable,
    TMessageComponent,
    TMessageComponentStep,
    TXpertGraph,
    TXpertTeamNode,
    WorkflowNodeTypeEnum,
    XpertAgentExecutionStatusEnum
} from '@xpert-ai/contracts'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { t } from 'i18next'
import { z } from 'zod'
import { AgentStateAnnotation, TAgentSubgraphParams, TGraphTool } from '../../../shared'
import { wrapAgentExecution } from '../../../shared/agent/execution'
import { XpertAgentSubgraphCommand } from '../../commands/subgraph.command'
import { resolveAgentToolInput } from '../../commands/handlers/agent-tool-input'

/**
 * Create task tools for agent
 * @param agentKey
 * @param graph
 */
export async function createWorkflowTaskTools(
    agentKey: string,
    graph: TXpertGraph,
    params: TAgentSubgraphParams & {
        commandBus: CommandBus
        queryBus: QueryBus
    }
) {
    const tools: TGraphTool[] = []
    const endNodes = []

    // Create task tools
    const taskNodes = graph.connections
        .filter((c) => c.from === agentKey && c.type === 'workflow')
        .map((c) =>
            graph.nodes.find(
                (n) => n.key === c.to && n.type === 'workflow' && n.entity.type === WorkflowNodeTypeEnum.TASK
            )
        )
        .filter((n) => !!n)
    await Promise.all(
        taskNodes.map(async (taskNode) => {
            const taskTool = createTaskTool(agentKey, taskNode.entity as IWFNTask, graph, params)
            tools.push(taskTool)
        })
    )

    return { tools, endNodes }
}

function createTaskTool(
    caller: string,
    taskEntity: IWFNTask,
    graph: TXpertGraph,
    params: TAgentSubgraphParams & {
        commandBus: CommandBus
        queryBus: QueryBus
    }
) {
    const subAgentNodes = graph.connections
        .filter((_) => _.type === 'agent' && _.from === taskEntity.key)
        .map(
            (_) =>
                graph.nodes.find((node) => node.key === _.to) as TXpertTeamNode & { type: 'agent'; entity: IXpertAgent }
        )
    const agentNodes = subAgentNodes.map((node) => {
        return {
            key: node.key,
            name: node.entity.name || node.key,
            description: node.entity.description,
            title: node.entity.title || node.entity.name
        }
    })
    const subAgentsDesc = agentNodes
        ?.map(({ name, description }) => {
            return `- ${name}: ${description || 'No description'}`
        })
        .join('\n')

    const description = `${taskEntity.descriptionPrefix ?? ''}
${subAgentsDesc}
${taskEntity.descriptionSuffix ?? ''}`

    const toolName = taskEntity.key.toLowerCase()
    // Subagent graph tool
    return {
        tool: tool(
            async (_, config) => {
                //
            },
            {
                name: toolName,
                description,
                schema: z.object({
                    taskTitle: delegationTitle,
                    description: z.string().optional().nullable().describe('Task description or prompt'),
                    subagent_type: z.string().optional().nullable().describe('Sub-agent type')
                })
            }
        ),
        caller,
        toolset: {
            provider: 'workflow_task',
            title: t('server-ai:Xpert.TaskHandover'),
            id: ''
        },
        graph: RunnableLambda.from(async (state: typeof AgentStateAnnotation.State, config) => {
            const configurable = config.configurable as TAgentRunnableConfigurable
            const { xpertId, thread_id, checkpoint_ns, checkpoint_id, executionId, signal } = configurable
            const toolCall = state.toolCall
            // Send carries only the call and its dispatch snapshot ID. Resolve the original sys
            // channel for this task without forwarding the parent's message channels.
            const input = resolveAgentToolInput(state, config)
            const sys =
                input && typeof input === 'object' && STATE_VARIABLE_SYS in input
                    ? input[STATE_VARIABLE_SYS]
                    : undefined
            const _ = toolCall.args
            const toolCallId = toolCall.id

            await dispatchCustomEvent(ChatMessageEventTypeEnum.ON_TOOL_MESSAGE, {
                id: toolCallId,
                category: 'Tool',
                title: t('server-ai:Xpert.TaskHandover'),
                toolset: 'workflow_task',
                tool: toolName,
                status: 'running',
                created_date: new Date().toISOString(),
                input: _
            } as TMessageComponent<Partial<TMessageComponentStep>>)

            const agentNode = agentNodes.find((node) => node.name === _.subagent_type)
            if (!agentNode) {
                throw new Error(
                    `invoked agent of type ${_.subagent_type}, the only allowed types are ${agentNodes.map((node) => node.name).join(', ')}`
                )
            }

            // Instantiate sub-agent graph
            const agentKey = agentNode.key
            const abortController = new AbortController()
            const execution: IXpertAgentExecution = {
                category: 'agent',
                inputs: { input: _.description },
                parentId: executionId,
                threadId: thread_id,
                checkpointNs: checkpoint_ns,
                checkpointId: checkpoint_id,
                agentKey,
                title: agentNode.title,
                metadata: { invocationKind: 'sub_agent', sourceToolCallId: toolCallId, ...delegationDisplay(_) }
            }

            signal?.addEventListener('abort', () => {
                // Handle abort signal
                abortController.abort()
                if (execution.status !== XpertAgentExecutionStatusEnum.SUCCESS) {
                    dispatchCustomEvent(ChatMessageEventTypeEnum.ON_TOOL_MESSAGE, {
                        id: toolCallId,
                        category: 'Tool',
                        status: 'fail',
                        end_date: new Date().toISOString()
                    } as TMessageComponent<Partial<TMessageComponentStep>>).catch((err) => {
                        console.error(err)
                    })
                }
            })

            // Update event message
            await dispatchCustomEvent(ChatMessageEventTypeEnum.ON_TOOL_MESSAGE, {
                id: toolCallId,
                category: 'Tool',
                message: `${agentNode.title || agentNode.key}: ` + _.description
            })

            //
            const compiled = await params.commandBus.execute<
                XpertAgentSubgraphCommand,
                { agent: IXpertAgent; graph: CompiledStateGraph<any, any, any, any, typeof AgentStateAnnotation.spec> }
            >(
                new XpertAgentSubgraphCommand(
                    agentKey,
                    { id: xpertId },
                    {
                        executionDefinition: params.executionDefinition,
                        planMode: params.planMode,
                        workspacePath: params.workspacePath,
                        workspaceRoot: params.workspaceRoot,
                        thread_id,
                        isDraft: params.isDraft,
                        mute: params.mute,
                        store: params.store,
                        isStart: true,
                        rootController: abortController,
                        signal: abortController.signal,
                        execution: execution,
                        subscriber: params.subscriber,
                        // disableCheckpointer: true,
                        channel: channelName(agentKey),
                        partners: [],
                        environment: params.environment
                    }
                )
            )
            const subgraph = compiled.graph
            const xpertName = compiled.agent ? agentLabel(compiled.agent) : agentKey

            const lastMessage = await wrapAgentExecution(
                async (execution) => {
                    const outputState = await subgraph.invoke(
                        {
                            [STATE_VARIABLE_HUMAN]: {
                                input: _.description
                            },
                            [STATE_VARIABLE_SYS]: sys
                        },
                        {
                            ...config,
                            configurable: {
                                ...config.configurable,
                                agentKey,
                                xpertName,
                                executionId: execution.id
                            },
                            metadata: {
                                ...(config.metadata ?? {}),
                                agentKey,
                                xpertName,
                                executionId: execution.id,
                                parentExecutionId: executionId
                            }
                        }
                    )

                    const messages = outputState.messages
                    const lastMessage = messages[messages.length - 1]

                    return {
                        state: lastMessage,
                        output: lastMessage.content as string
                    }
                },
                {
                    commandBus: params.commandBus,
                    queryBus: params.queryBus,
                    subscriber: params.subscriber,
                    execution: execution
                }
            )()

            // End execution event
            await dispatchCustomEvent(ChatMessageEventTypeEnum.ON_TOOL_MESSAGE, {
                id: toolCallId,
                category: 'Tool',
                status: 'success',
                end_date: new Date().toISOString()
            } as TMessageComponent<Partial<TMessageComponentStep>>)

            return {
                messages: [
                    new ToolMessage({
                        tool_call_id: toolCall.id,
                        content: lastMessage.content
                    })
                ],
                [channelName(caller)]: {
                    messages: [
                        new ToolMessage({
                            tool_call_id: toolCall.id,
                            content: lastMessage.content
                        })
                    ]
                }
            }
        })
    } as TGraphTool
}
