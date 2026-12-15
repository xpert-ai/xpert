import { EVENT_RUN_ORIGIN, eventOriginForRun } from '../../../agent-event/agent-event-run-context'
import { TemplateSubagentRuntimeService } from '../../template-subagents/template-subagent-runtime.service'
import { createTemplateSubagentsMiddleware } from '../../template-subagents/template-subagents.middleware'
import { resolveExecutionWorkflow } from '../../../shared/agent/execution-definition'
import { createGraphNodeChannel } from '../../graph-node-channel'
import { templateConnectorSelection } from '../../../xpert/template-setup/template-connector-selection'
import { AssistantTemplateSetupCommand } from '../../../xpert/template-setup/template-setup.command'
import { createTemplateOperationPolicy } from '../../../xpert/template-setup/template-operation-policy'
import { createTemplateRuntimeMiddleware } from '../../../xpert/template-setup/template-runtime.middleware'
import { MiddlewareMcpAppsService } from '../../../mcp-app-runtime/middleware-mcp-apps.service'
import { createInterruptAfterNode } from '../../../shared/agent/interrupt-after'
import { authorizeAgentInvocation } from '../../../agent-invocation/invocation-errors'
import { DISCOVERY_CONTEXT, type DiscoveryContext } from '../../../mcp-consumer/discovery/discovery-context'
import {
    RUNTIME_RESOURCE_SKILLS,
    RuntimeResourceMiddlewareContext
} from '../../../agent-plugin/runtime/runtime-resource-context'
import { applyRuntimeResourceGraph } from '../../../agent-plugin/runtime/runtime-resource-graph'
import type { RuntimeResourceService } from '../../../agent-plugin/runtime/runtime-resource.service'
import { BaseChatModel } from '@langchain/core/language_models/chat_models'
import { get_lc_unique_name, Serializable } from '@langchain/core/load/serializable'
import {
    AIMessage,
    BaseMessage,
    isAIMessage,
    isBaseMessage,
    isBaseMessageChunk,
    RemoveMessage
} from '@langchain/core/messages'
import { SystemMessagePromptTemplate } from '@langchain/core/prompts'
import { createStageAgentInputNode, prepareAgentInput } from '../../agent-input'
import { RunnableConfig, RunnableLambda, RunnableLike } from '@langchain/core/runnables'
import { installThreadPauseGuards } from '../../../shared/agent/thread-pause'
import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons'
import { DynamicStructuredTool } from '@langchain/core/tools'
import { Annotation, END, MessagesAnnotation, Send, START, StateGraph } from '@langchain/langgraph'
import {
    agentLabel,
    agentUniqueName,
    allChannels,
    channelName,
    ChatMessageEventTypeEnum,
    findStartNodes,
    getCurrentGraph,
    getWorkflowTriggers,
    GRAPH_NODE_SUMMARIZE_CONVERSATION,
    isAgentWorkflowNode,
    isAgentWorkflowNodeType,
    IXpert,
    IXpertAgent,
    KnowledgebaseChannel,
    mapTranslationLanguage,
    stringifyMessageContent,
    TStateVariable,
    TSummarize,
    TXpertGraph,
    TXpertParameter,
    TXpertTeamNode,
    WorkflowNodeTypeEnum,
    XpertTypeEnum
} from '@xpert-ai/contracts'
import { getErrorMessage } from '@xpert-ai/server-common'
import { BadRequestException, Inject, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common'
import { CommandBus, CommandHandler, ICommandHandler, QueryBus } from '@nestjs/cqrs'
import {
    AfterModelHandler,
    AgentBuiltInState,
    AgentMiddleware,
    AgentMiddlewareRegistry,
    AgentMiddlewareRuntimeScope,
    BeforeModelHandler,
    IAgentMiddlewareContext,
    JumpToTarget,
    ModelOutputValidationError,
    ModelRequest,
    RequestContext,
    WrapModelCallHandler,
    WrapToolCallHook
} from '@xpert-ai/plugin-sdk'
import { modelHistory } from '../../dynamic-subagents/worker-context'
import { WorkerReplyQuery } from '../../dynamic-subagents/queries/index'
import { validate as isUuid } from 'uuid'
import { isolatedLocalCandidate, type LocalDelegates, type LocalRoute } from '../../dynamic-subagents/local-migration'
import {
    workerHost,
    bindWorkerHost,
    isWorker,
    workerToolFilter,
    workerWorkflow,
    workerModelInput
} from '../../dynamic-subagents/worker-host'
import { get, isNil, omitBy, uniq } from 'lodash'
import { I18nService } from 'nestjs-i18n'
import { t } from 'i18next'
import { randomUUID } from 'crypto'
import { CopilotCheckpointSaver } from '../../../copilot-checkpoint'
import { exposeModelProfile, prepareModelCall } from '../../../shared/agent/model-call'
import { withModelRequirements } from '../../../shared/agent/model-requirements'
import { streamMiddlewareReply } from '../../../shared/agent/stream-text'
import {
    createExecutionModelUsageRecorder,
    type TExecutionUsageRecord,
    XpertAgentExecutionRecordUsageCommand,
    XpertAgentExecutionService
} from '../../../xpert-agent-execution'
import { ToolsetGetToolsCommand } from '../../../xpert-toolset'
import { GetXpertChatModelQuery } from '../../../xpert/queries'
import { CreateNodeConsumePendingSteerFollowUpsCommand } from '../create-node-consume-pending-steer-follow-ups.command'
import { CreateNodeStagePendingSteerFollowUpsCommand } from '../create-node-stage-pending-steer-follow-ups.command'
import { XpertAgentSubgraphCommand } from '../subgraph.command'
import { ToolNode } from './tool_node'
import { installAgentToolSnapshots } from './agent-tool-snapshots'
import { CopilotGetOneQuery } from '../../../copilot'
import { createKnowledgeRetriever } from '../../../knowledgebase/retrieval/retriever'
import { XpertConfigException } from '../../../core/errors'
import { getChannelState, messageEvent, TAgentSubgraphResult } from '../../agent'
import { CreateWorkflowNodeCommand, createWorkflowTaskTools } from '../../workflow'
import { toEnvState } from '../../../environment'
import {
    _BaseToolset,
    AgentStateAnnotation,
    stateToParameters,
    createSummarizeAgent,
    translate,
    stateVariable,
    TGraphTool,
    TWorkflowGraphNode,
    TStateChannel,
    hasMultipleInputs,
    filterDisabledTools,
    createAgentMiddlewareEntries,
    inheritMiddlewareToolDisplayMetadata,
    getRuntimeEnabledMiddlewareNodes,
    getRuntimeEnabledSubAgentConnections,
    getSubAgentConnectionTargetKey,
    createAgentChannel,
    getRuntimeConnectorBindingIds,
    isRuntimeCapabilitiesAllowlist
} from '../../../shared'
import { createCollaboratorsMiddleware } from '../../collaborators/collaborators.middleware'
import { AgentInvocationGraphService } from '../../../agent-invocation/agent-invocation-graph.service'
import { nativeInvocationTool } from '../../../agent-invocation/graph-tool'
import { AgentMiddlewareRuntimeService } from '../../../shared/agent/middleware-runtime/index'
import { AgenticWorkflowTypes } from '../../types'
import { createThreadContextUsageEventHook } from '../../hooks/context-usage.hook'
import { CONVERSATION_TURN, type ConversationMiddlewareContext } from '../../../chat-conversation/conversation-turn'
import { parseXmlString } from './types'
import { collectStartDrivenAgentEntrySources, rerouteAgentEntryTarget } from './subgraph-entry-routing'
import { XpertTitleMiddlewareService } from '../../title/xpert-title.middleware'
import {
    buildAgentDecisionPathMap,
    getPendingToolCallsAfterTrailingToolMessages,
    routeAgentToolCalls
} from './agent-navigation'
import { FILE_UNDERSTANDING_MIDDLEWARE_NAME } from '../../../file-understanding/middlewares'
import { createThreadReferenceMiddleware } from '../../../xpert-middleware/thread-reference.runtime'
import { createToolsetRuntimeCleanup } from './toolset-runtime-cleanup'
import {
    createInvalidToolCallDiagnostics,
    createInvalidToolCallErrorMessage,
    createInvalidToolCallRepairContext
} from './invalid-tool-call-diagnostics'
import { resolveEffectiveCopilotModel } from '../../effective-copilot-model'
import { resolveToolRuntimeScope } from '../../../tool-runtime/workspace-scope'
import { connectorRuntimeMiddlewareProvider } from '../../../xpert-middleware/connector.middleware'
import { getConnectorMiddlewareScope } from '../../../shared/agent/connector-runtime'

const XPERT_TITLE_MIDDLEWARE_NODE_KEY = '__xpert_title_middleware__'
const FILE_UNDERSTANDING_MIDDLEWARE_NODE_KEY = '__file_understanding_middleware__'
const GRAPH_JUMP_TO_STATE_KEY = '__xpertJumpTo'

@CommandHandler(XpertAgentSubgraphCommand)
export class XpertAgentSubgraphHandler implements ICommandHandler<XpertAgentSubgraphCommand> {
    readonly #logger = new Logger(XpertAgentSubgraphHandler.name)

    @Inject('XpertRuntimeResourceService')
    private readonly runtimeResourceService: RuntimeResourceService

    @Inject(AgentMiddlewareRegistry)
    private readonly agentMiddlewareRegistry: AgentMiddlewareRegistry

    @Inject(MiddlewareMcpAppsService)
    private readonly middlewareApps: MiddlewareMcpAppsService

    @Inject(AgentInvocationGraphService)
    private readonly invocationGraph: AgentInvocationGraphService

    @Inject(TemplateSubagentRuntimeService)
    private readonly templateSubagents: TemplateSubagentRuntimeService

    constructor(
        private readonly copilotCheckpointSaver: CopilotCheckpointSaver,
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly i18nService: I18nService,
        private readonly xpertTitleMiddlewareService: XpertTitleMiddlewareService,
        private readonly agentMiddlewareRuntimeService: AgentMiddlewareRuntimeService,
        private readonly executionService: XpertAgentExecutionService
    ) {}

    public async execute(command: XpertAgentSubgraphCommand): Promise<TAgentSubgraphResult> {
        const { agentKeyOrName, xpert, options } = command
        const {
            isStart,
            execution,
            leaderKey,
            channel: agentChannel,
            subscriber,
            rootController,
            signal,
            disableCheckpointer,
            variables,
            partners,
            handoffTools,
            environment,
            tools: additionalTools,
            mute
        } = options
        const resolveExecutionId = () => getCurrentExecutionId() ?? execution.id
        const persistExecutionUsage = async (executionId: string, usage: TExecutionUsageRecord) => {
            await this.commandBus.execute(new XpertAgentExecutionRecordUsageCommand(executionId, usage))
        }
        const modelUsageRecorder = createExecutionModelUsageRecorder(
            resolveExecutionId,
            persistExecutionUsage,
            () => execution.metadata
        )

        // Signal controller in this subgraph
        const abortController = new AbortController()
        // Create a named handler so we can remove it later
        const abortHandler = () => abortController.abort()
        signal?.addEventListener('abort', abortHandler)
        // Clean up the listener when this subgraph's controller is aborted
        abortController.signal.addEventListener(
            'abort',
            () => {
                signal?.removeEventListener('abort', abortHandler)
            },
            { once: true }
        )

        const {
            agent,
            graph: xpertGraph,
            next: agentNext,
            fail: agentFail
        } = workerWorkflow(
            command,
            await resolveExecutionWorkflow(
                this.queryBus,
                xpert.id,
                agentKeyOrName,
                command.options?.isDraft,
                options.executionDefinition
            )
        )
        if (!agent) {
            throw new NotFoundException(
                `Xpert agent not found for '${xpert.name}' and key or name '${agentKeyOrName}', draft is ${command.options?.isDraft}`
            )
        }

        let graph = xpertGraph
        let next = agentNext
        let fail = agentFail
        if (command.options.graph) {
            graph = command.options.graph
            const { nextNodes, failNodes } = this.getAgentWorkflowEdges(graph, agent.key)
            next = nextNodes
            fail = failNodes
        }

        const dynamicResources = isStart && !leaderKey ? options.runtimeResources : undefined
        const resourceSkillContext =
            isStart && !leaderKey
                ? {
                      selection: dynamicResources?.selection ?? { revision: 0, resources: [] },
                      projectId: options.projectId
                  }
                : undefined
        if (dynamicResources)
            graph = applyRuntimeResourceGraph(
                graph,
                agent,
                dynamicResources,
                (provider) =>
                    this.agentMiddlewareRegistry.get(provider, RequestContext.getOrganizationId() ?? undefined).meta
            )

        // Hidden this agent node: the graph created is a pure workflow starting from start node
        const hiddenAgent = agent.options?.hidden
        // Agent has next nodes or fail node
        const agentHasNextNodes = next?.length || fail?.length

        // The xpert (agent team)
        const team = agent.team
        options.unmutes?.push([agent.key, team.id])
        const runtimeXpert = {
            ...team,
            id: team?.id ?? xpert.id
        } as IXpert
        const delegationScope = {
            xpertId: runtimeXpert.id,
            caller: runtimeXpert,
            agentKey: agent.key,
            projectId: options.projectId,
            selection: dynamicResources?.selection
        }
        const promptWorkflowXpert = runtimeXpert
        const agentKey = agent.key
        const agentTitle = agent.title?.trim() || agent.name?.trim()
        const isRootExecution = Boolean(
            execution.id && options.rootExecutionId && execution.id === options.rootExecutionId
        )
        if (!isRootExecution && !execution.title && agentTitle) {
            execution.title = agentTitle
        }
        // const agentChannel = channelName(agent.key)
        const thread_id = command.options.thread_id

        // LLM
        let chatModel: BaseChatModel
        let effectiveCopilotModel = agent.copilotModel ?? team.copilotModel
        if (!hiddenAgent) {
            effectiveCopilotModel = resolveEffectiveCopilotModel(team, agent, options)
            chatModel = await this.queryBus.execute<GetXpertChatModelQuery, BaseChatModel>(
                new GetXpertChatModelQuery(agent.team, agent, {
                    copilotModel: effectiveCopilotModel,
                    abortController: rootController,
                    usageCallback: modelUsageRecorder.usageCallback,
                    resolveExecutionId,
                    threadId: thread_id
                })
            )

            // Record ai model info into execution
            const copilot =
                effectiveCopilotModel?.copilot ??
                (effectiveCopilotModel?.copilotId
                    ? await this.queryBus.execute(
                          new CopilotGetOneQuery(team.tenantId, effectiveCopilotModel.copilotId, ['modelProvider'])
                      )
                    : null)
            if (!copilot) {
                throw new XpertConfigException(
                    await this.i18nService.t('xpert.Error.CopilotModelConfigError', {
                        lang: mapTranslationLanguage(RequestContext.getLanguageCode()),
                        args: { model: effectiveCopilotModel.model }
                    })
                )
            }
            execution.metadata = {
                ...(execution.metadata ?? {}),
                provider: copilot.modelProvider?.providerName,
                model: effectiveCopilotModel.model || copilot.copilotModel?.model
            }
        }

        const runtimeUserId = RequestContext.currentUserId()
        const runtimeOrganizationId = RequestContext.getOrganizationId() ?? null
        const middlewareScope = {
            tenantId: runtimeXpert.tenantId,
            organizationId: runtimeOrganizationId,
            userId: runtimeUserId,
            workspaceId: runtimeXpert.workspaceId,
            projectId: options.projectId,
            conversationId: options.conversationId,
            threadId: thread_id,
            xpertId: runtimeXpert.id
        }
        const eventOrigin = eventOriginForRun(options, middlewareScope)
        const runtimeWorkspaceScope = resolveToolRuntimeScope(
            {
                tenantId: runtimeXpert.tenantId,
                organizationId: runtimeOrganizationId,
                userId: runtimeUserId,
                projectId: options.projectId,
                xpertId: runtimeXpert.id
            },
            runtimeXpert.workspaceDataScope
        )

        // Create tools
        const toolsetOptions = {
            projectId: options.projectId,
            workspaceId: runtimeXpert.workspaceId,
            conversationId: options.conversationId,
            xpertId: runtimeXpert.id,
            workspaceDataScope: runtimeXpert.workspaceDataScope,
            agentKey,
            executionId: execution.id,
            signal: abortController.signal,
            env: toEnvState(environment),
            store: options.store,
            getExecutionId: resolveExecutionId
        }
        const toolsets = await this.commandBus.execute<ToolsetGetToolsCommand, _BaseToolset[]>(
            new ToolsetGetToolsCommand(agent.toolsetIds ?? [], toolsetOptions)
        )
        const dynamicToolsetIds = new Set(dynamicResources?.toolsetIds ?? [])
        for (const id of dynamicToolsetIds) {
            if (agent.toolsetIds?.includes(id)) continue
            try {
                toolsets.push(
                    ...(await this.commandBus.execute<ToolsetGetToolsCommand, _BaseToolset[]>(
                        new ToolsetGetToolsCommand([id], toolsetOptions)
                    ))
                )
            } catch {
                this.#logger.warn(`Agent Plugin MCP component unavailable: ${id}`)
                subscriber?.next(
                    messageEvent(ChatMessageEventTypeEnum.ON_CHAT_EVENT, {
                        title: t('server-ai:Error.AgentResourceUnavailable'),
                        status: 'error'
                    })
                )
            }
        }
        const { closeToolsets, installGraphCloseHook } = createToolsetRuntimeCleanup({
            toolsets,
            abortSignal: abortController.signal,
            rootController,
            logger: this.#logger
        })

        const endNodes = team.agentConfig?.endNodes ?? []
        const allowTool = workerToolFilter(command)
        let tools: TGraphTool[] = []
        const workflowTools: TGraphTool[] = []
        const interruptBefore: string[] = []
        const toolsetVarirables: TStateVariable[] = []
        const stateVariables: TStateVariable[] = Array.from(team.agentConfig?.stateVariables ?? [])
        try {
            for await (const toolset of toolsets) {
                // Initialize toolset and it's state
                const initialized = await (async () => {
                    try {
                        return { items: await toolset.initTools(), variables: await toolset.getVariables() }
                    } catch (error) {
                        if (!dynamicToolsetIds.has(toolset.getId())) throw error
                        await toolset.close().catch(() => undefined)
                        this.#logger.warn(`Agent Plugin MCP component unavailable: ${toolset.getId()}`)
                        subscriber?.next(
                            messageEvent(ChatMessageEventTypeEnum.ON_CHAT_EVENT, {
                                title: t('server-ai:Error.AgentResourceUnavailable'),
                                status: 'error'
                            })
                        )
                        return null
                    }
                })()
                if (!initialized) continue
                const { items, variables: _variables } = initialized
                toolsetVarirables.push(...(_variables ?? []))
                stateVariables.push(...(_variables ?? []))
                // Filter available tools by agent
                const node = graph?.nodes?.find((n) => n.type === 'toolset' && n.key === toolset.getId())
                const boundName =
                    node?.type === 'toolset' && toolset.providerName === 'mcp' ? node.entity.name : toolset.getName()
                const selection = agent.options?.availableTools
                const availableTools = selection?.[boundName] ?? selection?.[toolset.getName()] ?? []
                const filteredItems = filterDisabledTools(
                    items.filter((tool) =>
                        availableTools.length
                            ? availableTools.includes(tool.name)
                            : !(tool instanceof DynamicStructuredTool && tool.metadata?.mcpExplicit)
                    ),
                    'toolset',
                    toolset.getId(),
                    options.toolPreferences
                )
                filteredItems.filter(allowTool).forEach((tool) => {
                    const lc_name =
                        tool instanceof DynamicStructuredTool
                            ? tool.name
                            : get_lc_unique_name(tool.constructor as typeof Serializable)
                    if (team.agentConfig?.tools?.[lc_name]?.description) {
                        tool.description = team.agentConfig.tools[lc_name].description
                    }
                    tools.push({
                        toolset: {
                            provider: toolset.providerName,
                            id: toolset.getId(),
                            title: translate(toolset.getToolTitle(tool.name))
                        },
                        caller: agent.key,
                        tool,
                        variables:
                            team.agentConfig?.tools?.[lc_name]?.memories || team.agentConfig?.toolsMemory?.[lc_name]
                    })

                    // Add sensitive tools into interruptBefore
                    if (team.agentConfig?.interruptBefore?.includes(lc_name)) {
                        interruptBefore.push(tool.name)
                    }
                })
            }
        } catch (error) {
            await closeToolsets()
            throw error
        }

        // Workflow Task tool
        const taskTools = await createWorkflowTaskTools(agentKey, graph, {
            executionDefinition: options.executionDefinition,
            planMode: options.planMode,
            workspacePath: options.workspacePath,
            workspaceRoot: options.workspaceRoot,
            environment,
            subscriber,
            isDraft: command.options.isDraft,
            mute: command.options.mute,
            store: command.options.store,
            commandBus: this.commandBus,
            queryBus: this.queryBus
        })
        tools.push(...taskTools.tools)
        endNodes.push(...taskTools.endNodes)

        // Additional Tools
        if (additionalTools) {
            additionalTools.forEach((tool) => {
                tools.push({ toolset: { provider: '', title: '' }, caller: agent.key, tool })
            })
        }

        this.#logger.debug(
            `\nUse tools:\n${tools.length ? tools.map((_, i) => `${i + 1}. ` + _.tool.name + ': ' + _.tool.description).join('\n') : 'No tools.'}`
        )

        await this.appendKnowledgebaseTools(tools, agent)

        // Local Agent calls use the same invocation runtime as published expert calls.
        const locals: LocalDelegates = new Map()
        let runtimeEnabledFollowers = agent.followers ?? []

        if (isRuntimeCapabilitiesAllowlist(options.runtimeCapabilities)) {
            const enabledSubAgentConnections = getRuntimeEnabledSubAgentConnections(graph, agent, {
                runtimeCapabilities: options.runtimeCapabilities
            })
            const enabledFollowerKeys = new Set(
                enabledSubAgentConnections
                    .filter((connection) => connection.type === 'agent')
                    .map((connection) => getSubAgentConnectionTargetKey(connection))
            )
            runtimeEnabledFollowers = runtimeEnabledFollowers.filter((follower) =>
                enabledFollowerKeys.has(follower.key)
            )
        }

        if (runtimeEnabledFollowers.length) {
            this.#logger.debug(
                `\nUse sub agents:\n${runtimeEnabledFollowers.map((_, i) => `${i + 1}. ` + _.name + ': ' + _.description).join('\n')}`
            )
            for await (const follower of runtimeEnabledFollowers) {
                if (partners?.includes(follower.key)) {
                    continue
                }
                const item = await this.invocationGraph.compileLocal(
                    follower,
                    {
                        executionDefinition: options.executionDefinition,
                        planMode: options.planMode,
                        mute: options.mute,
                        unmutes: options.unmutes,
                        store: options.store,
                        xpert: runtimeXpert,
                        options: {
                            [EVENT_RUN_ORIGIN]: eventOrigin,
                            leaderKey: agent.key,
                            isDraft: command.options.isDraft,
                            conversationId: options.conversationId,
                            projectId: options.projectId,
                            workspaceRoot: options.workspaceRoot,
                            workspacePath: options.workspacePath,
                            subscriber
                        },
                        thread_id,
                        rootController,
                        signal,
                        isTool: true,
                        partners,
                        isDraft: command.options.isDraft,
                        subscriber,
                        environment
                    },
                    delegationScope
                )

                const route: LocalRoute = {}
                if (
                    !options.runtimeResources?.selection?.resources?.length &&
                    isolatedLocalCandidate(agent, follower, item.name, xpertGraph)
                ) {
                    locals.set(follower.key, { agent: follower, route })
                }
                tools.push({
                    toolset: { provider: 'agent_invocation', title: item.name },
                    caller: agent.key,
                    tool: nativeInvocationTool(item.tool, item.stateGraph, route)
                })
                if (team.agentConfig?.interruptBefore?.includes(item.name)) {
                    interruptBefore.push(item.name)
                }
            }
        }

        // Graph nodes
        const nodes: Record<string, TWorkflowGraphNode['workflowNode']> = {}
        // Conditional Edges
        const conditionalEdges: Record<string, [RunnableLike, string[]?]> = {}
        // Fixed Edge
        const edges: Record<string, string | string[]> = {}
        // Add task nodes and edges
        taskTools.tools.forEach((_) => {
            nodes[_.tool.name] = { graph: _.graph, ends: [] }
            // Return to agent who calls it
            edges[_.tool.name] = _.caller
        })

        const summarize = ensureSummarize(team.summarize)
        // Next agent
        let nextNodeKey: string[] = []
        const agentKeys = new Set([agent.key])

        // Channels of workflow
        const channels: TStateChannel[] = []
        const pathMap = []
        if (summarize?.enabled) {
            pathMap.push(GRAPH_NODE_SUMMARIZE_CONVERSATION)
        }

        let startNodes: string[] = []

        /**
         * The root node is responsible for the overall workflow
         *
         * @param node next node
         * @param parentKey The pre-node of this node
         * @param finalReturn The end node if this node is the end of the workflow
         */
        const createSubgraph = async (node: TXpertTeamNode, parentKey?: string, finalReturn?: string) => {
            if (node?.type === 'agent') {
                if (agentKeys.has(node.key)) {
                    return
                }
                agentKeys.add(node.key)
                // Is sensitive node
                if (team.agentConfig?.interruptBefore?.includes(agentUniqueName(node.entity))) {
                    interruptBefore.push(node.key)
                }
                const { stateGraph, nextNodes, failNode } = await this.invocationGraph.compileLocal(
                    node.entity,
                    {
                        executionDefinition: options.executionDefinition,
                        planMode: options.planMode,
                        mute: options.mute,
                        unmutes: options.unmutes,
                        store: options.store,
                        xpert: runtimeXpert,
                        options: {
                            [EVENT_RUN_ORIGIN]: eventOrigin,
                            leaderKey: parentKey,
                            isDraft: command.options.isDraft,
                            conversationId: options.conversationId,
                            projectId: options.projectId,
                            workspaceRoot: options.workspaceRoot,
                            workspacePath: options.workspacePath,
                            subscriber
                        },
                        thread_id,
                        rootController,
                        signal,
                        isTool: false,
                        variables: toolsetVarirables,
                        partners,
                        environment: options.environment,
                        isDraft: command.options.isDraft,
                        subscriber
                    },
                    delegationScope
                )

                channels.push({
                    name: channelName(node.key),
                    annotation: createAgentChannel(node.entity)
                })

                // Conditional Edges
                const ends = []
                // The failure process of non-starting agents is created here
                if (failNode) {
                    ends.push(failNode.key)
                    await createSubgraph(failNode, null, finalReturn)
                }
                nodes[node.key] = {
                    graph: stateGraph,
                    ends
                }
                const _nextNodes = nextNodes.filter(
                    (_) => !(_.type === 'workflow' && AgenticWorkflowTypes.includes(_.entity.type))
                )
                if (_nextNodes?.length) {
                    // One2many edge or one2one
                    if (failNode || _nextNodes.length > 1) {
                        conditionalEdges[node.key] = [
                            (state) => {
                                const channelState = getChannelState(state, channelName(node.key))
                                if (channelState?.error) {
                                    return failNode ? [new Send(failNode.key, state)] : []
                                }
                                return _nextNodes.filter((_) => !!_).map(({ key }) => new Send(key, state))
                            },
                            _nextNodes.map(({ key }) => key)
                        ]
                    } else if (_nextNodes?.[0]?.key) {
                        edges[node.key] = _nextNodes[0].key
                    }
                    for await (const nextNode of _nextNodes) {
                        await createSubgraph(nextNode, node.key, finalReturn)
                    }
                } else if (finalReturn) {
                    if (failNode) {
                        conditionalEdges[node.key] = [
                            (state) => {
                                const channelState = getChannelState(state, channelName(node.key))
                                if (channelState?.error) {
                                    return failNode ? [new Send(failNode.key, state)] : []
                                }
                                return finalReturn
                            },
                            [finalReturn]
                        ]
                    } else {
                        edges[node.key] = finalReturn
                    }
                } else {
                    nodes[node.key].ends.push(END)
                    // edges[node.key] = END
                }
            } else if (node?.type === 'workflow') {
                if (nodes[node.key]) {
                    return
                }
                const { workflowNode, navigator, nextNodes, channel, tool, caller, toolset, variables } =
                    await this.commandBus.execute<CreateWorkflowNodeCommand, TWorkflowGraphNode>(
                        new CreateWorkflowNodeCommand(runtimeXpert.id, graph, node, parentKey, {
                            executionDefinition: options.executionDefinition,
                            planMode: options.planMode,
                            workspacePath: options.workspacePath,
                            workspaceRoot: options.workspaceRoot,
                            mute: options.mute,
                            store: options.store,
                            isDraft: options.isDraft,
                            subscriber,
                            environment,
                            conversationId: options.conversationId,
                            xpert: runtimeXpert
                        })
                    )
                if (channel) {
                    channels.push(channel)
                }
                nodes[node.key] = {
                    ...workflowNode
                }
                const graphNodeName = nodes[node.key].name || node.key
                // Agent Tools
                if (parentKey === agentKey) {
                    pathMap.push(graphNodeName)
                }
                const workflowNodeEnds = [...nextNodes.map((n) => n.key)]
                if (!nextNodes.length) {
                    workflowNodeEnds.push(END)
                }
                if (workflowNode.ends?.length) {
                    workflowNodeEnds.push(...workflowNode.ends)
                }
                // Tool
                if (tool) {
                    workflowTools.push({
                        tool,
                        caller: caller ?? parentKey ?? agentKey,
                        toolset: toolset ?? {
                            provider: 'workflow',
                            title: workflowNode.name ?? node.key
                        },
                        variables
                    })
                    finalReturn = graphNodeName
                    if (parentKey) {
                        workflowNodeEnds.push(parentKey)
                    }
                }
                if (navigator) {
                    conditionalEdges[graphNodeName] = [navigator, workflowNodeEnds]
                } else {
                    edges[graphNodeName] = nextNodes.map((n) => n.key)
                }

                for await (const nNode of nextNodes ?? []) {
                    await createSubgraph(nNode, null, finalReturn)
                }

                if (!nextNodes.length) {
                    if (isAgentWorkflowNode(node.entity) && node.entity.isEnd) {
                        edges[graphNodeName] = END
                    } else if (finalReturn) {
                        edges[graphNodeName] = finalReturn
                    }
                }
            }
        }

        if (isStart) {
            if (agentHasNextNodes) {
                const workflowNodes = next.filter(
                    (_) => !(_.type === 'workflow' && AgenticWorkflowTypes.includes(_.entity.type))
                )
                for await (const nextNode of workflowNodes) {
                    await createSubgraph(nextNode, agentKey)
                    pathMap.push(nextNode.key)
                }
                // The failure process of the starting agent is created here
                for await (const nextNode of fail) {
                    // failNodeKey = nextNode.key
                    await createSubgraph(nextNode, agentKey)
                    pathMap.push(nextNode.key)
                }

                nextNodeKey = workflowNodes.map((n) => n.key)
                if (nextNodeKey?.some((_) => !_)) {
                    console.error(`There is an empty nextNodeKey in Agent`)
                }
            }

            if (hiddenAgent) {
                const runtimeTriggerNodes = options.from
                    ? getWorkflowTriggers(graph, options.from).map((n) => n.key)
                    : []
                startNodes = runtimeTriggerNodes.length
                    ? runtimeTriggerNodes
                    : getWorkflowTriggers(graph, 'chat').map((n) => n.key)
            } else {
                startNodes = findStartNodes(getCurrentGraph(graph, agent.key), agent.key).filter((_) => _ !== agent.key)
            }
            if (startNodes.length) {
                for await (const key of startNodes) {
                    const node = graph.nodes.find((_) => _.key === key)
                    await createSubgraph(node, null)
                }
            }
        }
        // Agent tools in workflow
        for await (const nextNode of next.filter(
            (_) => _.type === 'workflow' && isAgentWorkflowNodeType(_.entity.type)
        )) {
            await createSubgraph(nextNode, agentKey)
        }
        if (leaderKey) {
            agentKeys.add(leaderKey)
        }

        // Apply limits before exposing tools to middleware, model binding or executable graph nodes.
        if (isWorker(command)) tools = tools.filter(({ tool }) => allowTool(tool))
        const toolMap = tools.reduce<IAgentMiddlewareContext['tools']>((map, item) => {
            map.set(item.tool.name, item.tool)
            return map
        }, new Map())
        const declaredConnectors =
            runtimeXpert.options?.templateDefinition?.manifest?.connectors ??
            runtimeXpert.options?.templateSource?.manifest?.connectors
        const templateSetup =
            options.executionDefinition?.setup ??
            (declaredConnectors?.length
                ? await this.commandBus.execute(new AssistantTemplateSetupCommand(runtimeXpert.id))
                : undefined)
        const enabledNodes = getRuntimeEnabledMiddlewareNodes(graph, agent, {
            runtimeCapabilities: options.runtimeCapabilities
        })
        const templateSelection = templateConnectorSelection(enabledNodes, templateSetup)
        const visibleMiddlewareNodes = templateSelection.nodes
        const usageRecorder = createExecutionModelUsageRecorder(resolveExecutionId, persistExecutionUsage)
        const connectorBindingIds = [
            ...new Set([...getRuntimeConnectorBindingIds(options.runtimeCapabilities), ...templateSelection.bindingIds])
        ]
        const middlewareRuntimeScope: AgentMiddlewareRuntimeScope = {
            ...middlewareScope,
            catalog: runtimeWorkspaceScope.catalog,
            scopeId: runtimeWorkspaceScope.scopeId,
            isolateByUser: runtimeWorkspaceScope.isolateByUser,
            xpertName: runtimeXpert.name,
            agentKey,
            executionId: resolveExecutionId(),
            connectorBindingIds,
            usageCallback: usageRecorder.usageCallback,
            workspaceRoot: options.workspaceRoot,
            workspacePath: options.workspacePath
        }
        const selectedRuntimeConnectorBindings =
            await this.agentMiddlewareRuntimeService.resolveSelectedConnectorRuntimeBindings(middlewareRuntimeScope)
        // Template setup may pin a chat tool. Use the original enabled graph for programmatic grants.
        const visibleKeys = new Set(visibleMiddlewareNodes.map((node) => node.key))
        const connectorScope = getConnectorMiddlewareScope(
            enabledNodes.filter((node) => visibleKeys.has(node.key)),
            selectedRuntimeConnectorBindings
        )
        const { additionalBindings } = connectorScope
        const chatBindingIds = new Set(connectorScope.connectorBindingIds)
        for (const { bindingId } of selectedRuntimeConnectorBindings) chatBindingIds.add(bindingId)
        const conversationTurn =
            options.conversationId && thread_id && execution.id && runtimeUserId && runtimeXpert.tenantId
                ? {
                      conversationId: options.conversationId,
                      threadId: thread_id,
                      executionId: execution.id,
                      inputMessageId: options.inputMessageId,
                      tenantId: runtimeXpert.tenantId,
                      organizationId: runtimeOrganizationId,
                      userId: runtimeUserId,
                      isStart,
                      leaderKey
                  }
                : undefined
        const middlewareRuntime = this.agentMiddlewareRuntimeService.createScopedApi(
            {
                ...middlewareRuntimeScope,
                // Selected chat tools retain their exact legacy binding, without any operation grant.
                connectorBindingIds: [...chatBindingIds],
                connectorProviders: connectorScope.connectorProviders
            },
            undefined,
            conversationTurn
        )
        const middlewareContext: Omit<IAgentMiddlewareContext, 'node'> &
            RuntimeResourceMiddlewareContext &
            DiscoveryContext &
            ConversationMiddlewareContext = {
            [DISCOVERY_CONTEXT]: {
                bound: new Set([...(agent.toolsetIds ?? []), ...dynamicToolsetIds]),
                preferences: options.toolPreferences,
                env: toolsetOptions.env
            },
            [CONVERSATION_TURN]: conversationTurn,
            executionId: execution.id,
            [RUNTIME_RESOURCE_SKILLS]:
                options.executionDefinition?.skills[agent.key] ?? dynamicResources?.skillSources ?? [],
            ...middlewareScope,
            eventReceiptId: eventOrigin?.receiptId,
            inputMessageId: options.inputMessageId,
            workspaceDataScope: runtimeXpert.workspaceDataScope,
            xpertFeatures: runtimeXpert.features ?? null,
            agentKey,
            knowledgebaseIds: agent.knowledgebaseIds,
            store: options.store,
            tools: toolMap,
            runtime: middlewareRuntime
        }
        bindWorkerHost(middlewareContext, command, agent, xpertGraph, locals)
        const builtinMiddlewareEntries: Array<{ key: string; middleware: AgentMiddleware }> = []
        const templateRuntime = createTemplateRuntimeMiddleware(
            runtimeXpert,
            this.commandBus,
            options.executionDefinition?.taskSetup
        )
        if (!isWorker(command) && templateRuntime)
            builtinMiddlewareEntries.push({ key: templateRuntime.name, middleware: templateRuntime })
        if (!isWorker(command))
            builtinMiddlewareEntries.push(
                await createThreadReferenceMiddleware(this.agentMiddlewareRegistry, middlewareContext)
            )
        const collaboratorsMiddleware = await createCollaboratorsMiddleware(
            {
                agent,
                graph,
                isStart,
                leaderKey,
                runtimeCapabilities: options.runtimeCapabilities,
                runtimeResources: dynamicResources
            },
            (experts) =>
                this.invocationGraph.compileExperts(experts, {
                    ...delegationScope,
                    agentKey,
                    parallelToolCalls: agent.options?.parallelToolCalls === true,
                    // Resolved below after all middleware has been assembled; invoked only at runtime.
                    wrapToolCall: (request, handler) =>
                        wrapToolCall ? wrapToolCall(request, handler) : handler(request),
                    options,
                    occupiedNames: [
                        agentKey,
                        ...Object.keys(nodes),
                        ...tools.map(({ tool }) => tool.name),
                        ...workflowTools.map(({ tool }) => tool.name),
                        ...(handoffTools ?? []).map((tool) => tool.name)
                    ]
                })
        )
        builtinMiddlewareEntries.push({ key: collaboratorsMiddleware.name, middleware: collaboratorsMiddleware })
        if (dynamicResources?.templates?.length) {
            const middleware = createTemplateSubagentsMiddleware(
                dynamicResources.templates,
                (template, input, config) =>
                    this.templateSubagents.invoke(
                        template,
                        input,
                        config,
                        { ...delegationScope, options, occupiedNames: [], agentKey },
                        effectiveCopilotModel
                    )
            )
            builtinMiddlewareEntries.push({ key: middleware.name, middleware })
        }
        if (options.executionDefinition) {
            builtinMiddlewareEntries.push({
                key: 'templateAuthorization',
                middleware: {
                    name: 'templateAuthorization',
                    wrapToolCall: async (request, handler) => {
                        await options.executionDefinition.authorize()
                        return handler(request)
                    }
                }
            })
        }
        if (isFileUnderstandingEnabled(agent)) {
            const fileUnderstandingStrategy = this.agentMiddlewareRegistry.get(FILE_UNDERSTANDING_MIDDLEWARE_NAME)
            // Platform middleware: it is hidden from the graph UI but is still
            // created through the normal middleware path so its tools enter
            // toolMap, tracing, and runtime filtering consistently.
            const fileUnderstandingMiddleware = inheritMiddlewareToolDisplayMetadata(
                await fileUnderstandingStrategy.createMiddleware(
                    { conversationId: options.conversationId, projectId: options.projectId },
                    {
                        ...middlewareContext,
                        node: {
                            id: FILE_UNDERSTANDING_MIDDLEWARE_NODE_KEY,
                            key: FILE_UNDERSTANDING_MIDDLEWARE_NODE_KEY,
                            type: WorkflowNodeTypeEnum.MIDDLEWARE,
                            provider: FILE_UNDERSTANDING_MIDDLEWARE_NAME,
                            required: true
                        }
                    }
                ),
                fileUnderstandingStrategy.meta
            )
            fileUnderstandingMiddleware.tools?.filter(allowTool).forEach((tool) => toolMap.set(tool.name, tool))
            builtinMiddlewareEntries.push({
                key: FILE_UNDERSTANDING_MIDDLEWARE_NODE_KEY,
                middleware: fileUnderstandingMiddleware
            })
        }
        for (const binding of additionalBindings) {
            const runtimeProvider = connectorRuntimeMiddlewareProvider(binding.provider)
            const strategy = (() => {
                try {
                    return this.agentMiddlewareRegistry.get(runtimeProvider, runtimeOrganizationId ?? undefined)
                } catch {
                    throw new InternalServerErrorException(
                        t('server-ai:Error.ConnectorRuntimeNotRegistered', {
                            provider: binding.provider,
                            defaultValue: `Connector runtime '${binding.provider}' is not registered`
                        })
                    )
                }
            })()
            const key = `__connector_runtime_${binding.bindingId}__`
            const middleware = inheritMiddlewareToolDisplayMetadata(
                await strategy.createMiddleware(
                    { connectorId: binding.bindingId },
                    {
                        ...middlewareContext,
                        node: {
                            id: key,
                            key,
                            type: WorkflowNodeTypeEnum.MIDDLEWARE,
                            provider: runtimeProvider,
                            required: true
                        }
                    }
                ),
                strategy.meta
            )
            middleware.tools?.filter(allowTool).forEach((tool) => toolMap.set(tool.name, tool))
            builtinMiddlewareEntries.push({ key, middleware })
        }
        const visibleMiddlewareEntries = await createAgentMiddlewareEntries(
            visibleMiddlewareNodes,
            this.agentMiddlewareRegistry,
            middlewareContext,
            {
                toolPreferences: options.toolPreferences,
                runtimeCapabilities: options.runtimeCapabilities
            },
            (middleware, context) =>
                middleware.apps
                    ? this.middlewareApps.bind(middleware, context, {
                          interruptAfter: team.agentConfig?.interruptAfter,
                          isDraft: options.isDraft,
                          connectorGrants: {
                              bindingIds: connectorScope.connectorBindingIds,
                              providers: connectorScope.connectorProviders
                          }
                      })
                    : middleware
        )
        const effectiveVisibleAgentMiddlewares = visibleMiddlewareEntries.map(({ middleware }) => middleware)
        const shouldEnableTitleMiddleware = Boolean(
            runtimeXpert.features?.title?.enabled &&
            isStart &&
            !hiddenAgent &&
            !leaderKey &&
            (!runtimeXpert.agent || runtimeXpert.agent.key === agent.key)
        )
        const titleMiddleware = shouldEnableTitleMiddleware
            ? this.xpertTitleMiddlewareService.createMiddleware({
                  agentChannel,
                  xpert: team
              })
            : null
        const resourceGuard: AgentMiddleware[] = dynamicResources?.selection.resources.length
            ? [
                  {
                      name: 'runtimeResourceAuthorization',
                      wrapToolCall: async (request, handler) => {
                          await authorizeAgentInvocation(async () => {
                              await this.runtimeResourceService.resolve(
                                  runtimeXpert.id,
                                  dynamicResources.selection,
                                  options.projectId
                              )
                          })
                          return handler(request)
                      }
                  }
              ]
            : []
        const middlewareEntries: Array<{ key: string; middleware: AgentMiddleware }> = [
            ...(runtimeXpert.options?.operationPolicy
                ? [
                      {
                          key: 'assistant_operation_policy',
                          middleware: createTemplateOperationPolicy(runtimeXpert.options.operationPolicy)
                      }
                  ]
                : []),
            ...resourceGuard.map((middleware) => ({ key: 'runtime_resource_authorization', middleware })),
            ...(titleMiddleware
                ? [
                      {
                          key: XPERT_TITLE_MIDDLEWARE_NODE_KEY,
                          middleware: titleMiddleware
                      }
                  ]
                : []),
            ...builtinMiddlewareEntries,
            ...visibleMiddlewareEntries
        ]
        // Middleware tools
        const middlewareTools: TGraphTool[] = [
            ...builtinMiddlewareEntries.map(({ middleware }) => middleware),
            ...effectiveVisibleAgentMiddlewares
        ]
            .filter((middleware) => middleware?.tools?.length)
            .flatMap((middleware) =>
                middleware.tools.filter(allowTool).map((tool) => {
                    if (team.agentConfig?.tools?.[tool.name]?.description) {
                        tool.description = team.agentConfig.tools[tool.name].description
                    }
                    toolMap.set(tool.name, tool)
                    return {
                        toolset: {
                            provider: middleware.name,
                            title: tool.name
                        },
                        caller: agent.key,
                        tool,
                        variables:
                            team.agentConfig?.tools?.[tool.name]?.memories || team.agentConfig?.toolsMemory?.[tool.name]
                    }
                })
            )
        if (middlewareTools.length) {
            tools.push(...middlewareTools)
        }

        // All Agent calls are ordinary tools; graph routing has no provider-specific branch.
        const callableNames = [
            ...tools.map(({ tool }) => tool.name),
            ...workflowTools.map(({ tool }) => tool.name),
            ...(handoffTools ?? []).map((tool) => tool.name)
        ]
        if (new Set(callableNames).size !== callableNames.length) {
            await closeToolsets()
            throw new BadRequestException(t('server-ai:Error.AgentResourceToolConflict'))
        }
        for (const tool of collaboratorsMiddleware.tools ?? []) {
            if (team.agentConfig?.interruptBefore?.includes(tool.name)) interruptBefore.push(tool.name)
        }
        // Middleware state annotations
        const existedStateVariables = new Set<string>([
            ...Object.keys(AgentStateAnnotation.spec),
            ...(variables ?? []).map((variable) => variable.name),
            ...stateVariables.map((variable) => variable.name)
        ])
        const middlewareStateAnnotations = middlewareEntries.reduce<Record<string, ReturnType<typeof Annotation>>>(
            (acc, { middleware }) => {
                const shape = (middleware.stateSchema as any)?.shape
                if (!shape) {
                    return acc
                }
                Object.keys(shape).forEach((key) => {
                    if (key.startsWith('_') || existedStateVariables.has(key) || acc[key]) {
                        return
                    }
                    acc[key] = Annotation({
                        reducer: (a, b) => (b === undefined ? a : b),
                        default: () => {
                            try {
                                const def = (shape as any)[key]?._def?.defaultValue
                                if (typeof def === 'function') {
                                    return def()
                                }
                                if (def !== undefined) {
                                    return def
                                }
                            } catch (error) {
                                // ignore default parse errors
                            }
                            return null
                        }
                    })
                })
                return acc
            },
            {}
        )

        const {
            beforeAgentHooks,
            beforeModelHooks,
            afterModelHooks: userAfterModelHooks,
            afterAgentExecutionOrder,
            wrapToolCall
        } = getModelHooks(middlewareEntries)
        const afterModelHooks = [
            ...userAfterModelHooks,
            ...(!hiddenAgent && !isWorker(command)
                ? [
                      createThreadContextUsageEventHook(agent, thread_id, async () => {
                          const executionId = resolveExecutionId()
                          return executionId ? await this.executionService.findOne(executionId) : null
                      })
                  ]
                : [])
        ]
        const afterModelExecutionOrder = [...afterModelHooks].reverse()

        // Model tools
        const withTools = [...tools.map((item) => item.tool), ...(handoffTools ?? [])]
        pathMap.push(...withTools.map((tool) => tool.name))
        if (workflowTools.length) {
            withTools.push(...workflowTools.map((_) => _.tool))
        }

        if (
            dynamicResources?.selection.resources.length &&
            new Set(withTools.map((tool) => tool.name)).size !== withTools.length
        ) {
            await closeToolsets()
            throw new BadRequestException(t('server-ai:Error.AgentResourceToolConflict'))
        }

        // State
        // State channel for knowledgebase pipeline
        // Runtime projections may omit the relation; pipeline state must survive regardless.
        if (runtimeXpert.type === XpertTypeEnum.Knowledge || runtimeXpert.knowledgebase) {
            channels.push({
                name: KnowledgebaseChannel,
                annotation: Annotation<Record<string, unknown>>({
                    reducer: (a, b) => {
                        return b
                            ? {
                                  ...a,
                                  ...b
                              }
                            : a
                    },
                    default: () => ({})
                })
            })
        }
        // All workflow channels in local agent graph
        const parameters: TXpertParameter[] = []
        if (!hiddenAgent && agent.parameters?.length) {
            parameters.push(...agent.parameters)
        }
        if (team.agentConfig?.parameters?.length) {
            parameters.push(...team.agentConfig.parameters)
        }
        const workflowNodes = allChannels(graph, agent.key)
        // Collect channels used in the graph
        const SubgraphStateAnnotation = Annotation.Root({
            [GRAPH_JUMP_TO_STATE_KEY]: Annotation<JumpToTarget | null>({
                reducer: (a, b) => (b === undefined ? a : b),
                default: () => null
            }),
            // Temp parameters
            ...(variables?.reduce((state, schema) => {
                state[schema.name] = Annotation(stateVariable(schema))
                return state
            }, {}) ?? {}),
            ...AgentStateAnnotation.spec, // Common agent states
            ...middlewareStateAnnotations,
            // Global conversation variables
            ...(stateVariables.reduce((acc, variable) => {
                acc[variable.name] = Annotation({
                    ...(variable.reducer
                        ? {
                              reducer: variable.reducer,
                              default: variable.default
                          }
                        : stateVariable(variable))
                })
                return acc
            }, {}) ?? {}),
            ...parameters.reduce((acc, parameter) => {
                acc[parameter.name] = Annotation(stateVariable(parameter))
                return acc
            }, {}),
            // Default channels for nodes
            ...Object.fromEntries(
                uniq([...(hiddenAgent ? [] : [agent.key]), ...workflowNodes]).map((key) => {
                    return [channelName(key), createGraphNodeChannel(graph.nodes.find((node) => node.key === key))]
                })
            ),
            // Channels for workflow nodes
            ...channels.reduce((state, channel) => {
                state[channel.name] = channel.annotation
                return state
            }, {})
        })

        const enableMessageHistory = !agent.options?.disableMessageHistory
        const historyVariable = agent.options?.historyVariable
        const errorHandling = agent.options?.errorHandling
        const hasAfterModelHooks = afterModelExecutionOrder.length > 0
        const createScopedAbortSignal = () => {
            const controller = new AbortController()
            const abortHandler = () => controller.abort(abortController.signal.reason)

            if (abortController.signal.aborted) {
                controller.abort(abortController.signal.reason)
            } else {
                abortController.signal.addEventListener('abort', abortHandler, { once: true })
            }

            return {
                signal: controller.signal,
                cleanup: () => {
                    abortController.signal.removeEventListener('abort', abortHandler)
                    if (!controller.signal.aborted) {
                        controller.abort()
                    }
                }
            }
        }

        const stateModifier = async (state: typeof AgentStateAnnotation.State, config?: RunnableConfig) => {
            const summary = getChannelState(state, agentChannel)?.summary
            const parameters = stateToParameters(state, environment)
            let systemTemplate = `Current date: ${state.sys.date}\nYour ID is '${agent.key}'. Your name is '${agent.name || runtimeXpert.name}'.\n${parseXmlString(agent.prompt) ?? ''}`
            if (state.sys.project_instruction?.trim()) {
                systemTemplate += `\n\n<ProjectInstructions>\n${state.sys.project_instruction}\n</ProjectInstructions>`
            }
            if (summary) {
                systemTemplate += `\nSummary of conversation earlier: \n${summary}`
            }
            const systemMessage = await SystemMessagePromptTemplate.fromTemplate(systemTemplate, {
                templateFormat: 'mustache'
            }).format(parameters)

            this.#logger.verbose(`SystemMessage of ${agentLabel(agent)}:`, systemMessage.content)

            const channelState = getChannelState(state, agentChannel)
            const messageHistory = modelHistory(state, channelState, historyVariable)
            const retryInputCheckpointId = config?.configurable?.xpertRetryInputCheckpointId
            const input = await prepareAgentInput(
                state,
                channelState,
                agent,
                environment,
                this.commandBus,
                this.queryBus,
                { xpert: promptWorkflowXpert, resourceSkillContext },
                enableMessageHistory ? messageHistory : [],
                !leaderKey && typeof retryInputCheckpointId === 'string' ? retryInputCheckpointId : undefined
            )

            return {
                systemMessage,
                messageHistory,
                ...input
            }
        }

        // Execute agent
        const callModel = async (state: typeof SubgraphStateAnnotation.State, config?: RunnableConfig) => {
            let fallbackModel: Promise<BaseChatModel> | undefined
            const resolveFallbackModel = () =>
                (fallbackModel ??= this.queryBus.execute<GetXpertChatModelQuery, BaseChatModel>(
                    new GetXpertChatModelQuery(agent.team, null, {
                        copilotModel: agent.options.fallback.copilotModel,
                        abortController: rootController,
                        usageCallback: modelUsageRecorder.usageCallback,
                        threadId: thread_id
                    })
                ))
            // Keep registration separate from the mutable per-request selection.
            const registeredTools = [...withTools]
            const { systemMessage, messageHistory, humanMessages, interruptedTools, inputReceipt } =
                await stateModifier(state, config)
            const host = workerHost(middlewareContext)
            const replies =
                host && humanMessages.length && isUuid(execution.id)
                    ? await this.queryBus.execute<WorkerReplyQuery, BaseMessage[]>(
                          new WorkerReplyQuery(
                              execution.id,
                              {
                                  tenantId: runtimeXpert.tenantId,
                                  organizationId: runtimeOrganizationId,
                                  userId: runtimeUserId,
                                  xpertId: runtimeXpert.id,
                                  conversationId: options.conversationId,
                                  threadId: thread_id,
                                  agentKey
                              },
                              host.revision
                          )
                      )
                    : []
            const turnMessages = [...humanMessages, ...replies]
            const inputMessages = [...interruptedTools, ...turnMessages]
            const channelState = getChannelState(state, agentChannel)
            const isInternalGoalVerification = readGoalPhaseFromChannelState(channelState) === 'verify'
            // Disable history and new human request then remove history
            const deleteMessages =
                !enableMessageHistory && humanMessages.length
                    ? messageHistory.map((m) => new RemoveMessage({ id: m.id as string }))
                    : []
            const channelInputMessages = [...deleteMessages, ...(deleteMessages.length ? turnMessages : inputMessages)]
            const baseMessages = [
                ...(enableMessageHistory || !humanMessages.length ? messageHistory : []),
                ...(enableMessageHistory || !humanMessages.length ? interruptedTools : []),
                ...turnMessages
            ]
            const baseRequest: ModelRequest<AgentBuiltInState> = {
                model: exposeModelProfile(chatModel),
                ...workerModelInput(command, systemMessage, baseMessages),
                tools: [...registeredTools],
                state,
                runtime: config
            }
            let systemMessageContent = systemMessage.content
            let invokedModel = false
            const defaultModelHandler: WrapModelCallHandler = async (request) => {
                invokedModel = true
                const {
                    model,
                    messages: finalMessages,
                    systemMessage: effectiveSystemMessage
                } = await prepareModelCall(request, { registeredTools, agent, resolveFallbackModel })
                systemMessageContent = effectiveSystemMessage?.content ?? ''
                const scopedSignal = createScopedAbortSignal()
                const invokeConfig = isInternalGoalVerification
                    ? {
                          ...config,
                          metadata: {
                              ...(config?.metadata ?? {}),
                              internal: true
                          }
                      }
                    : config
                const response = await model
                    .invoke(finalMessages, { ...invokeConfig, signal: scopedSignal.signal })
                    .finally(() => {
                        scopedSignal.cleanup()
                    })
                if (isBaseMessage(response) && isAIMessage(response)) {
                    const invalidToolCalls = response.invalid_tool_calls
                    if (invalidToolCalls?.length) {
                        const diagnosticId = randomUUID()
                        this.#logger.error(
                            createInvalidToolCallDiagnostics({
                                diagnosticId,
                                invalidToolCalls,
                                threadId: thread_id,
                                executionId: resolveExecutionId(),
                                xpertId: runtimeXpert.id,
                                agentKey,
                                agentChannel,
                                model: execution.metadata,
                                aiMessageId: response.id
                            })
                        )
                        throw new ModelOutputValidationError(
                            createInvalidToolCallErrorMessage(invalidToolCalls, diagnosticId),
                            createInvalidToolCallRepairContext(invalidToolCalls)
                        )
                    }
                }
                return response
            }
            const wrappedModelHandler = middlewareEntries.reduceRight<WrapModelCallHandler>((next, { middleware }) => {
                if (!middleware?.wrapModelCall) {
                    return next
                }
                return withModelRequirements((request, handler) => middleware.wrapModelCall(request, handler), next)
            }, defaultModelHandler)
            try {
                const message: AIMessage | object = await wrappedModelHandler(baseRequest)
                if (!invokedModel) await streamMiddlewareReply(message, config)

                const nState: Record<string, any> = {
                    [GRAPH_JUMP_TO_STATE_KEY]: null,
                    messages: [...inputMessages],
                    [channelName(agentKey)]: {
                        system: systemMessageContent,
                        error: null,
                        inputReceipt,
                        messages: channelInputMessages
                    }
                }
                if (isBaseMessage(message) || isBaseMessageChunk(message)) {
                    nState.messages.push(message)
                    nState[channelName(agentKey)].messages.push(message)
                    nState[channelName(agentKey)].output = stringifyMessageContent(message.content)
                } else if (message) {
                    const aiMessage = new AIMessage(stringifyStructuredResponse(message))
                    nState.messages.push(aiMessage)
                    nState[channelName(agentKey)].messages.push(aiMessage)
                    nState[channelName(agentKey)] = {
                        ...(message as Record<string, any>),
                        ...nState[channelName(agentKey)]
                    }
                    nState[channelName(agentKey)].output ??= aiMessage.content
                }
                const baseState: Record<string, any> = { ...nState }
                if (hasAfterModelHooks) {
                    return baseState
                }
                return writeAgentMemories(baseState, agent.options?.memories)
            } catch (err) {
                if (errorHandling?.type === 'failBranch') {
                    return {
                        messages: [...inputMessages, new AIMessage(`Error: ${getErrorMessage(err)}`)],
                        [channelName(agentKey)]: {
                            system: systemMessage.content,
                            error: getErrorMessage(err),
                            inputReceipt,
                            messages: [...channelInputMessages, new AIMessage(`Error: ${getErrorMessage(err)}`)]
                        }
                    }
                }
                throw err
            }
        }

        const stagePendingFollowUpsNodeKey = `${agentKey}_stage_pending_follow_ups`
        const consumePendingFollowUpsNodeKey = `${agentKey}_consume_pending_follow_ups`
        const hasSteerPreTurnNodes = !hiddenAgent
        const agentLoopEntryNode = hasSteerPreTurnNodes
            ? stagePendingFollowUpsNodeKey
            : (beforeModelHooks[0]?.key ?? agentKey)
        const modelLoopEntryNode = beforeModelHooks[0]?.key ?? agentKey
        const stageAgentInputNodeKey = `${agentKey}_stage_input`
        const agentStartNode = hiddenAgent ? agentLoopEntryNode : stageAgentInputNodeKey
        const agentDecisionNode = afterModelExecutionOrder[afterModelExecutionOrder.length - 1]?.key ?? agentKey
        const afterAgentEntryNode = afterAgentExecutionOrder[0]?.key
        const agentFinalExitNode =
            afterAgentExecutionOrder[afterAgentExecutionOrder.length - 1]?.key ?? agentDecisionNode
        // A start agent can also be reached by ordinary workflow nodes, such as an iterating child agent
        // with preprocessing steps in front of it. The first handoff from that start-driven workflow path
        // must enter through `agentStartNode`; otherwise the injected pre-turn chain becomes unreachable.
        const startDrivenAgentEntrySources = isStart
            ? collectStartDrivenAgentEntrySources({
                  startNodes,
                  nodes,
                  edges,
                  conditionalEdges,
                  agentKey
              })
            : new Set<string>()

        const subgraphBuilder = new StateGraph<any, any, any, string>(SubgraphStateAnnotation)

        if (!hiddenAgent) {
            subgraphBuilder.addNode(
                stageAgentInputNodeKey,
                createStageAgentInputNode(agentChannel, options.inputMessageId, !leaderKey)
            )
            subgraphBuilder.addEdge(stageAgentInputNodeKey, beforeAgentHooks[0]?.key ?? agentLoopEntryNode)
            beforeAgentHooks.forEach(({ key, hook }) =>
                subgraphBuilder.addNode(
                    key,
                    createBeforeAgentNode(hook, agentChannel).withConfig({
                        runName: key,
                        tags: [thread_id, runtimeXpert.id, key]
                    })
                )
            )
            subgraphBuilder
                .addNode(
                    stagePendingFollowUpsNodeKey,
                    (
                        await this.commandBus.execute(
                            new CreateNodeStagePendingSteerFollowUpsCommand({
                                conversationId: isWorker(command) ? undefined : options.conversationId
                            })
                        )
                    ).withConfig({
                        runName: stagePendingFollowUpsNodeKey,
                        tags: [thread_id, runtimeXpert.id, stagePendingFollowUpsNodeKey]
                    })
                )
                .addNode(
                    consumePendingFollowUpsNodeKey,
                    (
                        await this.commandBus.execute(
                            new CreateNodeConsumePendingSteerFollowUpsCommand({
                                agentKey,
                                agentChannel,
                                xpert: promptWorkflowXpert,
                                subscriber,
                                attachmentOptions: agent.options?.attachment ?? agent.options?.vision,
                                resourceSkillContext
                            })
                        )
                    ).withConfig({
                        runName: consumePendingFollowUpsNodeKey,
                        tags: [thread_id, runtimeXpert.id, consumePendingFollowUpsNodeKey]
                    })
                )
            beforeModelHooks.forEach(({ key, hook }) =>
                subgraphBuilder.addNode(
                    key,
                    createBeforeModelNode(hook, agentChannel).withConfig({
                        runName: key,
                        tags: [thread_id, runtimeXpert.id, key]
                    })
                )
            )
            subgraphBuilder.addNode(
                agentKey,
                new RunnableLambda({ func: callModel }).withConfig({
                    runName: agentKey,
                    tags: [thread_id, runtimeXpert.id, agentKey]
                }),
                {
                    defer: hasMultipleInputs(graph, agent.key)
                }
            )
            afterModelExecutionOrder.forEach(({ key, hook }, index) =>
                subgraphBuilder.addNode(
                    key,
                    createAfterModelNode(
                        hook,
                        agentChannel,
                        index === afterModelExecutionOrder.length - 1,
                        errorHandling,
                        agent.options?.memories
                    ).withConfig({ runName: key, tags: [thread_id, runtimeXpert.id, key] })
                )
            )
            afterAgentExecutionOrder.forEach(({ key, hook }) =>
                subgraphBuilder.addNode(
                    key,
                    createAfterAgentNode(hook, agentChannel, errorHandling).withConfig({
                        runName: key,
                        tags: [thread_id, runtimeXpert.id, key]
                    })
                )
            )
            if (beforeAgentHooks.length) {
                for (let i = 0; i < beforeAgentHooks.length - 1; i++) {
                    subgraphBuilder.addEdge(beforeAgentHooks[i].key, beforeAgentHooks[i + 1].key)
                }
                subgraphBuilder.addEdge(beforeAgentHooks[beforeAgentHooks.length - 1].key, agentLoopEntryNode)
            }
            subgraphBuilder.addEdge(stagePendingFollowUpsNodeKey, consumePendingFollowUpsNodeKey)
            if (beforeModelHooks.length) {
                for (let i = 0; i < beforeModelHooks.length - 1; i++) {
                    subgraphBuilder.addEdge(beforeModelHooks[i].key, beforeModelHooks[i + 1].key)
                }
                subgraphBuilder.addEdge(consumePendingFollowUpsNodeKey, beforeModelHooks[0].key)
                subgraphBuilder.addEdge(beforeModelHooks[beforeModelHooks.length - 1].key, agentKey)
            } else {
                subgraphBuilder.addEdge(consumePendingFollowUpsNodeKey, agentKey)
            }
            if (afterModelExecutionOrder.length) {
                subgraphBuilder.addEdge(agentKey, afterModelExecutionOrder[0].key)
                for (let i = 0; i < afterModelExecutionOrder.length - 1; i++) {
                    subgraphBuilder.addEdge(afterModelExecutionOrder[i].key, afterModelExecutionOrder[i + 1].key)
                }
            }
            if (afterAgentExecutionOrder.length) {
                for (let i = 0; i < afterAgentExecutionOrder.length - 1; i++) {
                    subgraphBuilder.addEdge(afterAgentExecutionOrder[i].key, afterAgentExecutionOrder[i + 1].key)
                }
            }
        }
        if (isStart && startNodes.length) {
            /**
             * @todo use Send does not avoid multiple executions
             */
            if (startNodes.length > 1) {
                subgraphBuilder.addConditionalEdges(
                    START,
                    (state) => startNodes.map((key) => new Send(key, state)),
                    startNodes
                )
            } else {
                subgraphBuilder.addEdge(START, startNodes[0])
            }
        } else if (!hiddenAgent) {
            subgraphBuilder.addEdge(START, agentStartNode)
        } else if (isStart) {
            throw new XpertConfigException(t('server-ai:Error.NoTriggerNodes'))
        }

        // Add nodes for tools
        if (!hiddenAgent) {
            const pauseAfterTools = tools.filter(({ tool }) => team.agentConfig?.interruptAfter?.includes(tool.name))
            const afterToolsGate = pauseAfterTools.length ? `${agentKey}__interrupt_after_tools` : null
            if (afterToolsGate) {
                subgraphBuilder.addNode(
                    afterToolsGate,
                    createInterruptAfterNode(
                        agentChannel,
                        pauseAfterTools.map(({ tool }) => ({
                            name: tool.name,
                            app: tool instanceof DynamicStructuredTool && tool.metadata?.middlewareMcpApp === true
                        }))
                    )
                )
                subgraphBuilder.addEdge(afterToolsGate, agentLoopEntryNode)
            }
            tools
                ?.filter((_) => !_.graph)
                .forEach(({ caller, tool, variables, toolset }) => {
                    const name = tool.name
                    const afterNode =
                        endNodes?.includes(name) && team.agentConfig?.interruptAfter?.includes(name)
                            ? `${name}__interrupt_after`
                            : name
                    if (afterNode !== name) {
                        subgraphBuilder.addNode(
                            afterNode,
                            createInterruptAfterNode(agentChannel, [
                                {
                                    name,
                                    app:
                                        tool instanceof DynamicStructuredTool &&
                                        tool.metadata?.middlewareMcpApp === true
                                }
                            ])
                        )
                        subgraphBuilder.addEdge(name, afterNode)
                    }
                    const ends = []
                    if (endNodes?.includes(tool.name)) {
                        // If it is end of the agent, connect the subsequent nodes of the agent
                        if (nextNodeKey?.length) {
                            ends.push(...nextNodeKey)
                            subgraphBuilder.addConditionalEdges(afterNode, (state, config) => {
                                return nextNodeKey.filter((_) => !!_).map((n) => new Send(n, state))
                            })
                        } else {
                            // No subsequent node, go to the end
                            subgraphBuilder.addEdge(afterNode, END)
                            ends.push(END)
                        }
                    } else {
                        // Not the end of the agent, return to the agent node
                        subgraphBuilder.addEdge(afterNode, afterToolsGate ?? agentLoopEntryNode)
                        // ends.push(agentKey)
                    }
                    subgraphBuilder.addNode(
                        name,
                        new ToolNode([tool], { caller, variables, toolName: toolset.title, wrapToolCall }),
                        {
                            ends,
                            metadata: omitBy({ toolset: toolset.provider, toolsetId: toolset.id }, isNil)
                        }
                    )
                })

            handoffTools?.forEach((tool) => {
                const name = tool.name
                subgraphBuilder.addNode(name, new ToolNode([tool], { caller: '', toolName: tool.description }), {
                    metadata: { toolset: 'transfer_to' }
                })
            })
        }

        if (summarize?.enabled) {
            const summarizationChatModel =
                effectiveCopilotModel === options.primaryCopilotModel
                    ? await this.queryBus.execute<GetXpertChatModelQuery, BaseChatModel>(
                          new GetXpertChatModelQuery(agent.team, agent, {
                              abortController: rootController,
                              usageCallback: modelUsageRecorder.usageCallback,
                              threadId: thread_id
                          })
                      )
                    : chatModel
            subgraphBuilder
                .addNode(
                    GRAPH_NODE_SUMMARIZE_CONVERSATION,
                    createSummarizeAgent(summarizationChatModel, summarize, agentKey)
                )
                .addEdge(GRAPH_NODE_SUMMARIZE_CONVERSATION, END)
        }

        // Conditional navigator for entry Agent
        if (!hiddenAgent) {
            const toolNames = withTools.map((tool) => tool.name)
            const unknownToolNode = `${agentKey}__unknown_tool`
            subgraphBuilder.addNode(unknownToolNode, new ToolNode([], { caller: agent.key, toolName: 'Tool' }))
            subgraphBuilder.addEdge(unknownToolNode, agentLoopEntryNode)
            const baseDecisionPathMap = afterAgentEntryNode ? [...pathMap, afterAgentEntryNode, END] : [...pathMap, END]
            const decisionPathMap = buildAgentDecisionPathMap(baseDecisionPathMap, modelLoopEntryNode, [
                ...toolNames,
                unknownToolNode
            ])

            subgraphBuilder.addConditionalEdges(
                agentDecisionNode,
                createAgentNavigator(
                    agentChannel,
                    { toolNames: new Set(toolNames), unknownToolNode },
                    summarize,
                    afterAgentEntryNode ? undefined : nextNodeKey,
                    isStart ? fail?.[0]?.key : undefined,
                    afterAgentEntryNode,
                    { model: modelLoopEntryNode }
                ),
                decisionPathMap
            )

            if (afterAgentEntryNode) {
                const exitPathMap = pathMap.filter((destination) => !toolNames.includes(destination))
                if (!nextNodeKey.length) {
                    exitPathMap.push(END)
                }
                subgraphBuilder.addConditionalEdges(
                    agentFinalExitNode,
                    createAfterAgentNavigator(
                        agentChannel,
                        summarize,
                        nextNodeKey,
                        isStart ? fail?.[0]?.key : undefined
                    ),
                    exitPathMap
                )
            }
        }

        // Has other nodes
        if (Object.keys(nodes).length) {
            Object.keys(nodes).forEach((name) =>
                subgraphBuilder.addNode(nodes[name].name || name, nodes[name].graph, {
                    ends: nodes[name].ends,
                    defer: hasMultipleInputs(graph, name)
                })
            )
            Object.entries(edges).forEach(([name, value]) => {
                const ends: string[] = Array.isArray(value) ? value : [value]
                ends.forEach((end) => {
                    // Ensure workflow-driven start paths enter through the agent start chain so
                    // injected pre-turn nodes remain reachable before the first agent turn.
                    if (startDrivenAgentEntrySources.has(name) && end === agentKey) {
                        subgraphBuilder.addEdge(name, agentStartNode)
                        return
                    }
                    subgraphBuilder.addEdge(name, end)
                })
            })
            Object.keys(conditionalEdges).forEach((name) => {
                const [navigator, destinations] = conditionalEdges[name]
                const shouldRerouteAgentEntry =
                    startDrivenAgentEntrySources.has(name) && destinations?.includes(agentKey)

                subgraphBuilder.addConditionalEdges(
                    name,
                    shouldRerouteAgentEntry
                        ? async (state, config) =>
                              rerouteAgentEntryTarget(await (navigator as any)(state, config), agentKey, agentStartNode)
                        : (navigator as any),
                    shouldRerouteAgentEntry
                        ? destinations.map((destination) =>
                              rerouteAgentEntryTarget(destination, agentKey, agentStartNode)
                          )
                        : destinations
                )
            })
        }

        // Verbose
        this.#logger.verbose(
            agentLabel(agent) +
                ': \n' +
                Array.from(subgraphBuilder.allEdges).join('\n') +
                '\n\n' +
                Object.keys(subgraphBuilder.nodes)
        )

        let compiledGraph: ReturnType<typeof subgraphBuilder.compile>
        installThreadPauseGuards(subgraphBuilder.nodes, options.shouldPause)
        try {
            compiledGraph = subgraphBuilder.compile({
                checkpointer: disableCheckpointer ? false : this.copilotCheckpointSaver,
                interruptBefore,
                name: agentKey,
                store: options.store
            })
        } catch (error) {
            await closeToolsets()
            throw error
        }
        installAgentToolSnapshots(compiledGraph)
        installGraphCloseHook(compiledGraph)

        return {
            agent,
            graph: compiledGraph,
            nextNodes: next,
            failNode: fail?.[0],
            mute: mute
        }
    }

    private async appendKnowledgebaseTools(tools: TGraphTool[], agent: IXpertAgent) {
        const knowledgebaseIds = agent.knowledgebaseIds
        if (!knowledgebaseIds?.length) return

        const recalls = agent.team.agentConfig?.recalls
        const retrievals = agent.team.agentConfig?.retrievals
        const recall = agent.options?.recall
        for (const id of knowledgebaseIds) {
            const retrieval = retrievals?.[id]
            const retriever = createKnowledgeRetriever(this.queryBus, id, {
                recall: {
                    ...(omitBy(recalls?.[id], isNil) ?? {}),
                    ...(omitBy(recall, isNil) ?? {}),
                    score: recall?.score === undefined ? recalls?.[id]?.score : recall.score
                },
                retrieval
            })
            const knowledgeToolset = {
                id: knowledgebaseIds.join(','),
                provider: 'knowledgebase',
                title: translate({ en_US: 'Knowledge Tools', zh_Hans: '知识库工具' })
            }
            tools.push({
                toolset: knowledgeToolset,
                caller: agent.key,
                tool: await retriever.toTool({
                    name: 'retriever-' + id
                })
            })
            if (retrieval?.filtering?.agent?.enabled) {
                tools.push({
                    toolset: knowledgeToolset,
                    caller: agent.key,
                    tool: await retriever.toFilterOptionsTool({
                        name: 'knowledge-filter-options-' + id
                    })
                })
            }
            const graphExplorerTool = await retriever.toGraphExplorerTool({
                name: 'knowledge-graph-explorer-' + id
            })
            if (graphExplorerTool) {
                tools.push({
                    toolset: knowledgeToolset,
                    caller: agent.key,
                    tool: graphExplorerTool
                })
            }
        }
    }

    private getAgentWorkflowEdges(graph: TXpertGraph, agentKey: string) {
        const nodeMap = new Map(graph.nodes.map((node) => [node.key, node]))
        const nextNodes = graph.connections
            .filter((conn) => ['edge', 'workflow'].includes(conn.type) && conn.from === agentKey)
            .map((conn) => nodeMap.get(conn.to))
            .filter(
                (node): node is TXpertTeamNode =>
                    !!node &&
                    (node.type === 'agent' || node.type === 'workflow') &&
                    !(node.type === 'workflow' && node.entity.type === WorkflowNodeTypeEnum.TASK)
            )
        const failNodes = graph.connections
            .filter((conn) => conn.type === 'edge' && conn.from === `${agentKey}/fail`)
            .map((conn) => nodeMap.get(conn.to))
            .filter((node): node is TXpertTeamNode => !!node && (node.type === 'agent' || node.type === 'workflow'))

        return {
            nextNodes,
            failNodes
        }
    }

    /**
     * Create two types of sub-agent graphs (isTool):
     * - Tool: Sub graph as a tool
     * - Node: Sub graph as subsequent node
     */
}

export function getCurrentExecutionId() {
    const configurable = AsyncLocalStorageProviderSingleton.getRunnableConfig()?.configurable
    const executionId = configurable?.executionId
    return typeof executionId === 'string' && executionId ? executionId : undefined
}

function ensureSummarize(summarize?: TSummarize) {
    return (
        summarize && {
            ...summarize,
            maxMessages: summarize.maxMessages ?? 100,
            retainMessages: summarize.retainMessages ?? 90
        }
    )
}

/**
 * Create conditionalEdges function for agent
 *
 * @param agentChannel Channel name of agent
 * @param summarize Summarize config
 * @param nextNodes Next nodes after agent
 * @param fail Failure node of agent
 * @returns conditionalEdgesFun
 */
function createAgentNavigator(
    agentChannel: string,
    toolRouting: { toolNames: ReadonlySet<string>; unknownToolNode: string },
    summarize: TSummarize,
    nextNodes?: string[] | ((state, config) => string),
    fail?: string,
    exitNode?: string,
    jumpTargets?: Partial<Record<JumpToTarget, string>>
) {
    return (state: typeof AgentStateAnnotation.State, config) => {
        const jumpTo = consumeJumpTo(state, config)
        if (jumpTo === 'end') {
            return END
        }
        if (jumpTo === 'model' && jumpTargets?.model) {
            return jumpTargets.model
        }

        const subState = getChannelState(state, agentChannel)
        const messages = subState?.messages ?? []
        const lastMessage = messages[messages.length - 1]
        const pendingToolCalls = getPendingToolCallsAfterTrailingToolMessages(messages)
        if (pendingToolCalls.length) {
            pendingToolCalls.forEach((toolCall) => {
                if (!toolCall.name) {
                    throw new InternalServerErrorException(`tool_call's name is empty in '${agentChannel}'.`)
                }
            })
            return routeAgentToolCalls(
                pendingToolCalls,
                state,
                toolRouting.toolNames,
                toolRouting.unknownToolNode,
                config
            )
        }

        if (isBaseMessage(lastMessage) && isAIMessage(lastMessage)) {
            if (!lastMessage.tool_calls || lastMessage.tool_calls.length === 0) {
                if (exitNode) {
                    return exitNode
                }
                const nexts: Send[] = []
                // If there are more than six messages, then we summarize the conversation
                if (summarize?.enabled && messages.length > summarize.maxMessages) {
                    nexts.push(new Send(GRAPH_NODE_SUMMARIZE_CONVERSATION, state))
                }

                if (nextNodes && !subState?.error) {
                    if (Array.isArray(nextNodes)) {
                        if (nextNodes.length) {
                            nexts.push(...nextNodes.filter((_) => !!_).map((name) => new Send(name, state)))
                        }
                    } else {
                        nexts.push(new Send(nextNodes(state, config), state))
                    }
                }

                if (nexts.length) {
                    if (subState?.error && fail) {
                        nexts.push(new Send(fail, state))
                    }
                    return nexts
                }

                if (subState?.error && fail) {
                    return fail
                }

                return END
            }
        }

        if (exitNode) {
            return exitNode
        }

        if (nextNodes) {
            if (Array.isArray(nextNodes)) {
                if (nextNodes.length) {
                    return nextNodes.map((name) => new Send(name, state))
                }
            } else {
                return new Send(nextNodes(state, config), state)
            }
        }

        return END
    }
}

function consumeJumpTo(state: unknown, config?: RunnableConfig): JumpToTarget | undefined {
    const stateJumpTo = readStateJumpTo(state)
    if (stateJumpTo) {
        return stateJumpTo
    }
    const jumpTo = (config as { jumpTo?: JumpToTarget } | undefined)?.jumpTo
    if (jumpTo) {
        delete (config as { jumpTo?: JumpToTarget }).jumpTo
    }
    return jumpTo
}

function readStateJumpTo(state: unknown): JumpToTarget | undefined {
    if (!state || typeof state !== 'object') {
        return undefined
    }
    const value = Reflect.get(state, GRAPH_JUMP_TO_STATE_KEY)
    return value === 'model' || value === 'tools' || value === 'end' ? value : undefined
}

function readGoalPhaseFromChannelState(state: unknown): 'act' | 'verify' | undefined {
    if (!state || typeof state !== 'object') {
        return undefined
    }
    const value = Reflect.get(state, 'threadGoalPhase')
    return value === 'act' || value === 'verify' ? value : undefined
}

function createAfterAgentNavigator(
    agentChannel: string,
    summarize: TSummarize,
    nextNodes?: string[] | ((state, config) => string),
    fail?: string
) {
    return (state: typeof AgentStateAnnotation.State, config) => {
        const subState = getChannelState(state, agentChannel)
        const messages = subState?.messages ?? []
        const lastMessage = messages[messages.length - 1]

        if (isBaseMessage(lastMessage) && isAIMessage(lastMessage)) {
            const nexts: Send[] = []
            if (summarize?.enabled && messages.length > summarize.maxMessages) {
                nexts.push(new Send(GRAPH_NODE_SUMMARIZE_CONVERSATION, state))
            }

            if (nextNodes && !subState?.error) {
                if (Array.isArray(nextNodes)) {
                    if (nextNodes.length) {
                        nexts.push(...nextNodes.filter((_) => !!_).map((name) => new Send(name, state)))
                    }
                } else {
                    nexts.push(new Send(nextNodes(state, config), state))
                }
            }

            if (nexts.length) {
                if (subState?.error && fail) {
                    nexts.push(new Send(fail, state))
                }
                return nexts
            }

            if (subState?.error && fail) {
                return fail
            }

            return END
        }

        if (nextNodes) {
            if (Array.isArray(nextNodes)) {
                if (nextNodes.length) {
                    return nextNodes.map((name) => new Send(name, state))
                }
            } else {
                return new Send(nextNodes(state, config), state)
            }
        }

        if (subState?.error && fail) {
            return fail
        }

        return END
    }
}

function isFileUnderstandingEnabled(agent: IXpertAgent) {
    return !agent.options?.structuredOutputMethod && agent.options?.fileUnderstanding?.enabled !== false
}

function stringifyStructuredResponse(response: unknown) {
    if (typeof response === 'string') {
        return response
    }
    if (isNil(response)) {
        return ''
    }
    try {
        return JSON.stringify(response, null, 2)
    } catch {
        return String(response)
    }
}

function getModelHooks(middlewareWithKeys: Array<{ key: string; middleware: AgentMiddleware }>) {
    const beforeAgentHooks = middlewareWithKeys
        .map(({ key, middleware }) => {
            const hook =
                typeof middleware?.beforeAgent === 'function' ? middleware.beforeAgent : middleware?.beforeAgent?.hook
            return hook ? { key: key + '_before_agent', hook } : null
        })
        .filter(Boolean)
    const beforeModelHooks = middlewareWithKeys
        .map(({ key, middleware }) => {
            const hook =
                typeof middleware?.beforeModel === 'function' ? middleware.beforeModel : middleware?.beforeModel?.hook
            return hook ? { key: key + '_before_model', hook } : null
        })
        .filter(Boolean)
    const afterModelHooks = middlewareWithKeys
        .map(({ key, middleware }) => {
            const hook =
                typeof middleware?.afterModel === 'function' ? middleware.afterModel : middleware?.afterModel?.hook
            return hook ? { key: key + '_after_model', hook } : null
        })
        .filter(Boolean)
    const afterModelExecutionOrder = [...afterModelHooks].reverse()
    const afterAgentHooks = middlewareWithKeys
        .map(({ key, middleware }) => {
            const hook =
                typeof middleware?.afterAgent === 'function' ? middleware.afterAgent : middleware?.afterAgent?.hook
            return hook ? { key: key + '_after_agent', hook } : null
        })
        .filter(Boolean)
    const afterAgentExecutionOrder = [...afterAgentHooks].reverse()
    const middlewares = middlewareWithKeys.map(({ middleware }) => middleware)
    const wrapToolCall = middlewares.some((middleware) => middleware?.wrapToolCall)
        ? middlewares.reduceRight<WrapToolCallHook>(
              (next, middleware) => {
                  if (!middleware?.wrapToolCall) {
                      return next
                  }
                  return (request, handler) =>
                      middleware.wrapToolCall(request, (nextRequest) => next(nextRequest, handler))
              },
              (request, handler) => handler(request)
          )
        : undefined

    return {
        beforeAgentHooks,
        beforeModelHooks,
        afterModelHooks,
        afterModelExecutionOrder,
        afterAgentHooks,
        afterAgentExecutionOrder,
        wrapToolCall
    }
}

function createBeforeAgentNode(hook: BeforeModelHandler<typeof MessagesAnnotation.State, any>, agentChannel: string) {
    return createBeforeModelNode(hook, agentChannel)
}

function createBeforeModelNode(hook: BeforeModelHandler<typeof MessagesAnnotation.State, any>, agentChannel: string) {
    return new RunnableLambda({
        func: async (
            state: typeof AgentStateAnnotation.State,
            config?: RunnableConfig
        ): Promise<Partial<typeof AgentStateAnnotation.State>> => {
            const middlewareState = getChannelState(state, agentChannel)
            const result = await hook(middlewareState, { ...(config ?? {}), state })
            if (result && typeof result === 'object') {
                const { jumpTo, ...partial } = result
                if (jumpTo) {
                    ;(config as any) ??= {}
                    ;(config as any).jumpTo = jumpTo
                }
                return {
                    [GRAPH_JUMP_TO_STATE_KEY]: jumpTo ?? null,
                    [agentChannel]: {
                        ...middlewareState,
                        ...partial
                    }
                }
            }
            return {
                [GRAPH_JUMP_TO_STATE_KEY]: null
            }
        }
    })
}

function createAfterModelNode(
    hook: AfterModelHandler<typeof MessagesAnnotation.State, any>,
    agentChannel: string,
    isLast: boolean,
    errorHandling?: IXpertAgent['options']['errorHandling'],
    memories?: IXpertAgent['options']['memories']
) {
    return new RunnableLambda({
        func: async (
            state: typeof AgentStateAnnotation.State,
            config?: RunnableConfig
        ): Promise<Record<string, any>> => {
            const channelState = getChannelState(state, agentChannel)
            if (errorHandling?.type === 'failBranch' && channelState?.error) {
                return state
            }
            let nextState: Record<string, any> = { ...channelState }
            let nextJumpTo: JumpToTarget | undefined
            if (hook) {
                const result = await hook(channelState, config)
                if (result && typeof result === 'object') {
                    const { jumpTo, ...partial } = result
                    nextState = {
                        ...nextState,
                        ...partial
                    }
                    if (jumpTo) {
                        ;(config as any) ??= {}
                        ;(config as any).jumpTo = jumpTo
                        nextJumpTo = jumpTo
                    }
                }
            }
            const rootState = {
                ...state,
                ...(nextJumpTo ? { [GRAPH_JUMP_TO_STATE_KEY]: nextJumpTo } : {}),
                [agentChannel]: nextState
            }
            if (isLast) {
                return writeAgentMemories(rootState, memories)
            }
            return rootState
        }
    })
}

function createAfterAgentNode(
    hook: AfterModelHandler<typeof MessagesAnnotation.State, any>,
    agentChannel: string,
    errorHandling?: IXpertAgent['options']['errorHandling']
) {
    return new RunnableLambda({
        func: async (
            state: typeof AgentStateAnnotation.State,
            config?: RunnableConfig
        ): Promise<Record<string, any>> => {
            const channelState = getChannelState(state, agentChannel)
            if (errorHandling?.type === 'failBranch' && channelState?.error) {
                return state
            }
            if (hook) {
                const result = await hook(state as any, config as any)
                if (result && typeof result === 'object') {
                    const { jumpTo, ...partial } = result as any
                    if (jumpTo) {
                        ;(config as any) ??= {}
                        ;(config as any).jumpTo = jumpTo
                    }
                    return {
                        ...partial,
                        ...(jumpTo ? { [GRAPH_JUMP_TO_STATE_KEY]: jumpTo } : {})
                    }
                }
            }
            return null
        }
    })
}

function writeAgentMemories(state: Record<string, any>, memories?: IXpertAgent['options']['memories']) {
    if (!memories?.length) {
        return state
    }
    const finalState: Record<string, any> = { ...state }
    const response = (finalState.messages as BaseMessage[] | undefined)?.[finalState.messages?.length - 1]

    memories?.forEach((item) => {
        if (item.inputType === 'constant') {
            finalState[item.variableSelector] = item.value
        } else if (item.inputType === 'variable') {
            if (item.value === 'content') {
                if (response && (isBaseMessage(response) || isBaseMessageChunk(response))) {
                    finalState[item.variableSelector] = response.content
                }
            } else if (item.value) {
                finalState[item.variableSelector] = get(response, item.value)
            }
        }
    })

    return finalState
}
