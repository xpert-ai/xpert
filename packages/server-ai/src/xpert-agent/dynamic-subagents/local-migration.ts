import type { RunnableConfig } from '@langchain/core/runnables'
import { WorkflowNodeTypeEnum, type IXpertAgent, type TXpertGraph } from '@xpert-ai/contracts'

export type LocalRoute = { run?: (input: string, config: RunnableConfig) => Promise<string> }
export type LocalDelegates = Map<string, { agent: IXpertAgent; route: LocalRoute }>

// Opt in by key only. This path returns one tool result and never writes follower channels.
// Connections, outputs, prompts and interrupt dependencies must retain their native compiler.
export function isolatedLocalCandidate(parent: IXpertAgent, agent: IXpertAgent, name: string, graph: TXpertGraph) {
    const { team } = parent
    const config = team.agentConfig
    const options = agent.options
    if (
        !agent.key ||
        agent.key === parent.key ||
        (agent.teamId && agent.teamId !== team.id) ||
        (agent.team && agent.team.id !== team.id) ||
        (agent.team?.workspaceId && agent.team.workspaceId !== team.workspaceId) ||
        (agent.leaderKey && agent.leaderKey !== parent.key) ||
        !graph.connections.some((edge) => edge.type === 'agent' && edge.from === parent.key && edge.to === agent.key) ||
        options?.hidden ||
        options?.memories?.length ||
        options?.historyVariable ||
        options?.structuredOutputMethod ||
        options?.errorHandling ||
        agent.promptTemplates?.length ||
        agent.outputVariables?.length ||
        agent.parameters?.length ||
        agent.followers?.length ||
        agent.collaborators?.length ||
        agent.collaboratorNames?.length ||
        config?.toolsMemory?.[name]?.length ||
        config?.tools?.[name]?.memories?.length ||
        config?.interruptBefore?.length ||
        config?.interruptAfter?.length ||
        config?.endNodes?.length
    )
        return false
    return graph.connections.every((edge) => {
        if (edge.type === 'edge' && edge.to === agent.key) return false
        if (edge.from !== agent.key && !edge.from.startsWith(agent.key + '/')) return true
        const target = graph.nodes.find((node) => node.key === edge.to)
        return (
            (edge.type === 'toolset' && target?.type === 'toolset') ||
            (edge.type === 'knowledge' && target?.type === 'knowledge') ||
            (edge.type === 'workflow' &&
                target?.type === 'workflow' &&
                (target.entity.type === WorkflowNodeTypeEnum.SKILL ||
                    target.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE))
        )
    })
}
