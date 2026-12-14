import type { LocalDelegates } from './local-migration'
import { type BaseMessage, HumanMessage, isHumanMessage, SystemMessage } from '@langchain/core/messages'
import type { Task } from './worker-context'
import {
    normalizeMiddlewareProvider,
    WorkflowNodeTypeEnum,
    type IXpertAgent,
    type TXpertGraph
} from '@xpert-ai/contracts'
import type { IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import type { TXpertWorkflowQueryOutput } from '../../xpert/queries/get-xpert-workflow.query'
import type { XpertAgentSubgraphCommand } from '../commands/subgraph.command'
import { threadGraphRevision } from '../../chat-conversation/thread-graph-revision'

function provider(entity: object) {
    return normalizeMiddlewareProvider(
        'provider' in entity && typeof entity.provider === 'string' ? entity.provider : undefined
    )
}
export const WORKER_PROVIDER = 'DynamicSubagents'
export const SPAWN = 'spawn_agent'
export type WorkerHost = {
    agent: IXpertAgent
    options: XpertAgentSubgraphCommand['options']
    revision: string
    locals: LocalDelegates
}
const hosts = new WeakMap<IAgentMiddlewareContext['tools'], WorkerHost>()
const workers = new WeakMap<
    XpertAgentSubgraphCommand,
    { revision: string; context: Task['context']; allowed?: ReadonlySet<string> }
>()

// The tools map is unique to a compilation. No credentials or graph references in the SDK context or tool schema.
export function bindWorkerHost(
    context: Pick<IAgentMiddlewareContext, 'tools'>,
    command: XpertAgentSubgraphCommand,
    agent: IXpertAgent,
    graph: TXpertGraph,
    locals: LocalDelegates
) {
    const options = command.options
    if (
        workers.has(command) ||
        options.leaderKey ||
        !options.isStart ||
        options.executionDefinition ||
        agent.options?.hidden ||
        (agent.team.agent?.key && agent.team.agent.key !== agent.key)
    )
        return
    if (
        graph.nodes?.some(
            (n) =>
                n.type === 'workflow' &&
                n.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE &&
                provider(n.entity) === WORKER_PROVIDER
        )
    )
        hosts.set(context.tools, {
            agent,
            options,
            locals,
            revision: threadGraphRevision(graph, undefined, agent.team)
        })
}
export function workerHost(ctx: Pick<IAgentMiddlewareContext, 'tools'>) {
    return hosts.get(ctx.tools)
}
export function markWorker(command: XpertAgentSubgraphCommand, revision: string, task: Task) {
    workers.set(command, {
        revision,
        context: task.context,
        allowed: task.toolNames === undefined ? undefined : new Set(task.toolNames)
    })
    return command
}
export function workerToolFilter(command: XpertAgentSubgraphCommand) {
    const allowed = workers.get(command)?.allowed
    return (tool: { name: string }) => !allowed || (tool.name !== SPAWN && allowed.has(tool.name))
}
export function isWorker(command: XpertAgentSubgraphCommand) {
    return workers.has(command)
}

const forkRole =
    'You are the sub-agent. The parent has already delegated the task marked [Delegated task] to you. ' +
    'Earlier messages are inherited parent conversation. Use their facts and applicable constraints as context. ' +
    'Requests there to dispatch, wait for, or relay a sub-agent result are addressed to the parent. ' +
    'Perform your marked task and return its result directly to the parent.'

// The parent's dispatch and the assignment can be adjacent human messages, even merged by an adapter.
// Project the boundary for each model call without editing either checkpoint or the displayed task.
export function workerModelInput(
    command: XpertAgentSubgraphCommand,
    systemMessage: SystemMessage,
    messages: BaseMessage[]
) {
    if (workers.get(command)?.context !== 'fork') return { systemMessage, messages }
    const taskId = `input:${command.options.inputMessageId}:${command.agentKeyOrName}:0`
    const system = systemMessage.content
    const label = '[Delegated task]\n'
    return {
        systemMessage: new SystemMessage({
            ...systemMessage,
            content:
                typeof system === 'string' ? `${system}\n\n${forkRole}` : [...system, { type: 'text', text: forkRole }]
        }),
        messages: messages.map((message) => {
            if (message.id !== taskId || !isHumanMessage(message)) return message
            const { content } = message
            return new HumanMessage({
                ...message,
                content: typeof content === 'string' ? label + content : [{ type: 'text', text: label }, ...content]
            })
        })
    }
}

// Only an in-process command may enter this path. Preserve the authored tool/middleware bindings and filter them again at compile time.
export function workerWorkflow(
    command: XpertAgentSubgraphCommand,
    workflow: TXpertWorkflowQueryOutput
): TXpertWorkflowQueryOutput {
    const worker = workers.get(command)
    if (!worker) return workflow
    const { agent, graph } = workflow
    if (
        !agent ||
        agent.team.id !== command.xpert.id ||
        agent.key !== command.agentKeyOrName ||
        threadGraphRevision(graph, undefined, agent.team) !== worker.revision
    )
        throw new Error('Assistant definition changed before worker execution.')
    const nodes = graph.nodes.filter(
        (n) =>
            (n.type === 'agent' && n.key === agent.key) ||
            n.type === 'knowledge' ||
            n.type === 'toolset' ||
            (n.type === 'workflow' &&
                (n.entity.type === WorkflowNodeTypeEnum.SKILL ||
                    (n.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE && provider(n.entity) !== WORKER_PROVIDER)))
    )
    const keys = new Set(nodes.map((n) => n.key))
    return {
        agent: {
            ...agent,
            ...(worker.allowed?.size === 0 ? { toolsetIds: [], knowledgebaseIds: [] } : {}),
            followers: [],
            collaborators: [],
            promptTemplates: [],
            team: {
                ...agent.team,
                agentConfig: { ...agent.team.agentConfig, toolsMemory: {}, tools: {}, endNodes: [] }
            },
            options: {
                ...agent.options,
                historyVariable: undefined,
                disableMessageHistory: false,
                memories: undefined,
                errorHandling: undefined
            }
        },
        graph: {
            nodes,
            connections: graph.connections.filter(
                (edge) => keys.has(edge.from) && keys.has(edge.to) && !['edge', 'agent', 'xpert'].includes(edge.type)
            )
        },
        next: [],
        fail: []
    }
}
