import { get_lc_unique_name, Serializable } from '@langchain/core/load/serializable'
import { DynamicStructuredTool } from '@langchain/core/tools'
import {
    agentUniqueName,
    isManagedInterrupt,
    IXpertAgent,
    IXpertToolset,
    STATE_VARIABLE_INPUT,
    TSensitiveOperation,
    TToolCall,
    TToolCallType,
    XpertParameterTypeEnum
} from '@xpert-ai/contracts'
import { Logger } from '@nestjs/common'
import { CommandBus, IQueryHandler, QueryBus, QueryHandler } from '@nestjs/cqrs'
import { _BaseToolset, BuiltinToolset, closeToolsets, identifyAgent } from '../../../shared'
import { ToolsetGetToolsCommand } from '../../../xpert-toolset'
import { GetXpertAgentQuery } from '../../../xpert/queries'
import { CompleteToolCallsQuery } from '../complete-tool-calls.query'
import { findToolCallOrigin } from './tool-call-origin'

@QueryHandler(CompleteToolCallsQuery)
export class CompleteToolCallsHandler implements IQueryHandler<CompleteToolCallsQuery> {
    readonly #logger = new Logger(CompleteToolCallsHandler.name)

    constructor(
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus
    ) {}

    public async execute(command: CompleteToolCallsQuery): Promise<TSensitiveOperation> {
        const { xpertId, tasks, values, isDraft, projectId, checkpoint } = command

        const _tasks = await Promise.all(
            tasks.map(async (task) => {
                if (!xpertId) return task
                // The producer owns this interaction and validates its resume receipt.
                // Mixed or unmarked interrupts retain normal tool-approval resolution.
                if (task.interrupts?.length && task.interrupts.every((item) => isManagedInterrupt(item.value)))
                    return task
                const origin = findToolCallOrigin(values, task, checkpoint)
                if (!origin) {
                    return task
                }
                const { channelName, toolCall } = origin

                const agentKey = channelName.replace('_channel', '')
                const agent = await this.queryBus.execute<GetXpertAgentQuery, IXpertAgent>(
                    new GetXpertAgentQuery(xpertId, agentKey, isDraft)
                )
                const toolsets = await this.commandBus.execute<ToolsetGetToolsCommand, _BaseToolset[]>(
                    new ToolsetGetToolsCommand(agent.toolsetIds, {
                        projectId,
                        workspaceId: agent.team?.workspaceId,
                        xpertId,
                        workspaceDataScope: agent.team?.workspaceDataScope
                    })
                )
                try {
                    const subAgents: Record<string, IXpertAgent> = {}
                    if (agent.collaborators) {
                        for await (const collaborator of agent.collaborators) {
                            const agent = await this.queryBus.execute<GetXpertAgentQuery, IXpertAgent>(
                                new GetXpertAgentQuery(collaborator.id)
                            )
                            const uniqueName = agentUniqueName(agent)
                            subAgents[uniqueName] = agent
                        }
                    }

                    if (agent.followers) {
                        for (const follower of agent.followers) {
                            const uniqueName = agentUniqueName(follower)
                            subAgents[uniqueName] = follower
                        }
                    }

                    const tools = []
                    for await (const toolset of toolsets) {
                        const items = await toolset.initTools()
                        tools.push(
                            ...items.map((tool) => {
                                const lc_name =
                                    tool instanceof DynamicStructuredTool
                                        ? tool.name
                                        : get_lc_unique_name(tool.constructor as typeof Serializable)
                                let toolsetDefinition: IXpertToolset = null
                                if (toolset instanceof BuiltinToolset) {
                                    toolsetDefinition = toolset.getToolset()
                                }
                                return {
                                    tool,
                                    definition: toolsetDefinition?.tools.find((_) => _.name === lc_name)
                                }
                            })
                        )
                    }

                    // Find in agents
                    if (subAgents[toolCall.name]) {
                        const parameters = [
                            {
                                name: STATE_VARIABLE_INPUT,
                                title: 'Input',
                                description: 'Input content',
                                type: XpertParameterTypeEnum.TEXT
                            }
                        ]
                        subAgents[toolCall.name].parameters?.forEach((param) =>
                            parameters.push({
                                name: param.name,
                                title: param.title,
                                description: param.description as string,
                                type: param.type
                            })
                        )
                        return {
                            ...task,
                            call: toolCall as TToolCall,
                            type: 'agent' as TToolCallType,
                            info: {
                                name: subAgents[toolCall.name].name,
                                title: subAgents[toolCall.name].title,
                                description: subAgents[toolCall.name].description
                            },
                            parameters,
                            agent: identifyAgent(agent)
                        }
                    } else {
                        const tool = tools.find((_) => _.tool.name === toolCall.name)
                        if (tool) {
                            return {
                                ...task,
                                call: toolCall,
                                type: 'tool' as TToolCallType,
                                info: {
                                    name: tool.tool.name,
                                    description: tool.tool.description
                                },
                                parameters: tool.definition?.schema?.parameters?.map((param) => ({
                                    name: param.name,
                                    title: param.label,
                                    description: param.human_description,
                                    placeholder: param.placeholder,
                                    type: param.type
                                })),
                                agent: identifyAgent(agent)
                            }
                        }

                        return task
                    }
                } finally {
                    await closeToolsets(toolsets, (error) => this.#logger.debug(error))
                }
            })
        )

        return {
            tasks: _tasks
        }
    }
}
