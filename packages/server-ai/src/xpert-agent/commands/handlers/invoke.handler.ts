import { ExecutionTraceStore } from '../../../xpert-agent-execution/trace/trace.store'
import { prepareAgentWorkspace } from '../../prepare-agent-workspace'
import { taskControlledStream } from '@xpert-ai/server-core'
import { resolveAgentExecutionScope } from '../../../shared/agent/middleware-runtime/execution-scope'
import { executionToolReceipts } from '../../../execution-control/adapters/execution-tool-receipts'
import { ExecutionControlStore } from '../../../execution-control/execution-control.store'
import { AssertAssistantTemplateDependenciesCommand } from '../../../plugin-resource/template-installation/template-readiness.command'
import { dependencyUpdateEvent } from '../../../plugin-resource/template-installation/dependency-update-event'
import { isAIMessage, isBaseMessage, ToolMessage } from '@langchain/core/messages'
import { Command, CompiledStateGraph, GraphRecursionError, isGraphInterrupt, NodeInterrupt } from '@langchain/langgraph'
import {
    channelName,
    ChatMessageEventTypeEnum,
    ChatMessageTypeEnum,
    IKnowledgebaseTask,
    IUser,
    isNil,
    KnowledgebaseChannel,
    KnowledgeTask,
    LanguagesEnum,
    mapTranslationLanguage,
    STATE_SYS_AGENT_WORKSPACE_PATH,
    STATE_SYS_MEMORY_WORKSPACE_PATH,
    STATE_SYS_SESSION_WORKSPACE_PATH,
    STATE_SYS_SHARED_WORKSPACE_PATH,
    STATE_SYS_THREAD_ID,
    STATE_SYS_VOLUME,
    STATE_SYS_WORKSPACE_PATH,
    STATE_SYS_WORKSPACE_ROOT,
    STATE_SYS_WORKSPACE_URL,
    STATE_VARIABLE_HUMAN,
    STATE_VARIABLE_SYS,
    TInterruptCommand,
    TMessageContentComplex,
    TXpertAgentConfig,
    XpertAgentExecutionStatusEnum,
    figureOutXpert,
    getXpertAgentRecursionLimit,
    IXpert
} from '@xpert-ai/contracts'
import { OutboundActorTokenProvider, RequestContext } from '@xpert-ai/server-core'
import { getErrorMessage, omit } from '@xpert-ai/server-common'
import { HttpException, Logger, Optional } from '@nestjs/common'
import { CommandBus, CommandHandler, ICommandHandler, QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { format } from 'date-fns/format'
import { pick } from 'lodash'
import { I18nService } from 'nestjs-i18n'
import { catchError, concat, concatMap, defer, filter, from, map, Observable, of, switchMap, tap } from 'rxjs'
import { StoreToolDetailCommand } from '../../../chat-conversation/tool-details/store-tool-detail.command'
import { Repository } from 'typeorm'
import { CopilotCheckpointSaver, GetCopilotCheckpointsByParentQuery } from '../../../copilot-checkpoint'
import { ChatMessage } from '../../../chat-message/chat-message.entity'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands'
import { createMapStreamEvents } from '../../agent'
import { CompleteToolCallsQuery } from '../../queries'
import { CompileGraphCommand } from '../compile-graph.command'
import { XpertAgentInvokeCommand } from '../invoke.command'
import {
    EnvironmentService,
    getContextEnvState,
    mergeEnvironmentWithEnvState,
    mergeRuntimeContextWithEnv
} from '../../../environment'
import { isPlanModeEnabledFromState, XpertWorkAreaResolver } from '../../../shared'
import { assertPlanModeAvailable } from '../../../xpert-middleware/request-user-input/plan-mode-admission'
import { getPendingToolCallsAfterTrailingToolMessages } from './agent-navigation'
import { isInterruptedExecutionError } from './execution-error-status'
import { AgentInvocationAuthorizationError } from '../../../agent-invocation/invocation-errors'
import { ExecutionCancelledError } from '../../../execution-control/execution-cancelled.error'
import { ExecutionCancelService } from '../../../execution-control/execution-cancel.service'
import { KnowledgebaseTaskService, KnowledgeTaskServiceQuery } from '../../../knowledgebase'
import { validateXpertParameterValues } from '../../../shared/agent/parameter'
import { applicationTracing } from '../../../tracing'
import { resolveRunModel } from '../../effective-copilot-model'
import { ThreadRunControlService } from '../../../chat-conversation/thread-run-control.service'
import { threadGraphRevision, legacyThreadGraphRevision } from '../../../chat-conversation/thread-graph-revision'
import { isThreadPause } from '../../../shared/agent/thread-pause'
import { toolApprovalTasks } from './tool-approval-tasks'
import { MessageCheckpointService } from '../../../chat-conversation/message-checkpoint.service'
import {
    bindExecutionContextObservable,
    getExecutionContext,
    withExecutionContext,
    type ExecutionContext
} from '../../../shared/agent/execution-context'

@CommandHandler(XpertAgentInvokeCommand)
export class XpertAgentInvokeHandler implements ICommandHandler<XpertAgentInvokeCommand> {
    readonly #logger = new Logger(XpertAgentInvokeHandler.name)

    constructor(
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly checkpointSaver: CopilotCheckpointSaver,
        private readonly envService: EnvironmentService,
        private readonly i18nService: I18nService,
        private readonly executionCancelService: ExecutionCancelService,
        private readonly executionControls: ExecutionControlStore,
        private readonly workAreaResolver: XpertWorkAreaResolver,
        @Optional()
        private readonly outboundActorTokenProvider: OutboundActorTokenProvider | undefined,
        @InjectRepository(ChatMessage)
        private readonly chatMessageRepository: Repository<ChatMessage>,
        @Optional() private readonly threadRunControl?: ThreadRunControlService,
        @Optional() private readonly messageCheckpoints?: MessageCheckpointService,
        @Optional() private readonly traces?: ExecutionTraceStore
    ) {}

    private async downgradePendingSteerFollowUpsToQueue(conversationId?: string, executionId?: string) {
        if (!conversationId || !executionId) {
            return []
        }

        const pendingMessages = await this.chatMessageRepository.find({
            where: {
                conversationId,
                targetExecutionId: executionId,
                followUpMode: 'steer',
                followUpStatus: 'pending'
            },
            order: {
                createdAt: 'ASC'
            }
        })

        if (!pendingMessages.length) {
            return []
        }

        await this.chatMessageRepository.save(
            pendingMessages.map((message) => ({
                ...message,
                followUpMode: 'queue' as const
            }))
        )

        return pendingMessages.map((message) => message.id).filter((id): id is string => Boolean(id))
    }

    public async execute(command: XpertAgentInvokeCommand): Promise<Observable<string | TMessageContentComplex>> {
        const { state, agentKeyOrName, xpert, options } = command
        const { execution, subscriber } = options
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const userId = RequestContext.currentUserId()
        const user = RequestContext.currentUser()
        if (!tenantId) {
            throw new Error('Xpert workspace requires tenantId')
        }
        if (!userId) {
            throw new Error('Xpert workspace requires userId')
        }
        const mute = [] as TXpertAgentConfig['mute']
        let unmutes = [] as TXpertAgentConfig['mute']
        const threadId = options.thread_id
        const latestXpert = figureOutXpert(xpert as IXpert, options?.isDraft)
        const workspaceXpertId = resolveWorkspaceXpertId(latestXpert, xpert)
        const templateOptions = latestXpert.options
        const dependencyLocks =
            templateOptions?.templateDependencyLocks ?? templateOptions?.templateSource?.dependencyLocks
        if (dependencyLocks?.length) {
            const dependencies = await this.commandBus.execute(
                new AssertAssistantTemplateDependenciesCommand(
                    workspaceXpertId,
                    options.isDraft ? 'authoring' : 'runtime'
                )
            )
            for (const update of dependencies?.updates ?? []) {
                subscriber.next({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_CHAT_EVENT,
                        data: dependencyUpdateEvent(update, workspaceXpertId)
                    }
                } as MessageEvent)
            }
        }
        const { workArea, sandboxContext, workspacePath } = await prepareAgentWorkspace(
            { tenantId, userId, xpertId: workspaceXpertId, xpert: latestXpert, options },
            { commandBus: this.commandBus, workAreaResolver: this.workAreaResolver }
        )
        const { volumePath, workspaceUrl } = workArea

        // Env
        options.context = this.withOutboundOidcTokenEnv(options.context, {
            tenantId,
            organizationId,
            user,
            xpertId: xpert.id,
            xpertName: xpert.name,
            threadId,
            conversationId: options.conversationId,
            executionId: execution?.id,
            agentKey: agentKeyOrName
        })
        if (!options.environment && xpert.environmentId) {
            // Published Assistant users may run its dependencies without reading the authoring workspace.
            const environment = options.isDraft
                ? await this.envService.findOne(xpert.environmentId)
                : await this.envService.findOneForRuntime(xpert.environmentId)
            options.environment = environment
        }
        options.environment = mergeEnvironmentWithEnvState(options.environment, getContextEnvState(options.context))

        const abortController = new AbortController()
        if (execution?.id) {
            await this.threadRunControl?.ensureExecution(threadId, execution.id)
            this.executionCancelService.register(execution.id, abortController)
            await this.executionCancelService.check(execution.id)
            abortController.signal.throwIfAborted()
        }
        const executionContext: ExecutionContext = {
            sandbox: sandboxContext,
            workArea: { ...workArea, workingDirectory: workspacePath }
        }
        const planMode = options.planMode === true || isPlanModeEnabledFromState(state)
        const { graph, agent, xpertGraph } = await withExecutionContext(executionContext, () =>
            this.commandBus.execute(
                new CompileGraphCommand(agentKeyOrName, xpert, {
                    ...options,
                    shouldPause:
                        this.threadRunControl && options.thread_id && execution?.id
                            ? (nodeKey) => this.threadRunControl.shouldPause(options.thread_id, execution.id, nodeKey)
                            : undefined,
                    planMode,
                    execution,
                    rootController: abortController,
                    signal: abortController.signal,
                    workspacePath,
                    workspaceRoot: workArea.workspaceRoot,
                    mute,
                    unmutes
                })
            )
        )

        if (planMode) {
            try {
                assertPlanModeAvailable(xpertGraph, agent, options)
            } catch (error) {
                if (execution?.id) this.executionCancelService.unregister(execution.id)
                throw error
            }
        }

        const currentRevision = threadGraphRevision(xpertGraph, undefined, agent?.team)
        const graphRevision =
            (await this.threadRunControl?.recordGraph(
                threadId,
                execution.id,
                currentRevision,
                legacyThreadGraphRevision(xpertGraph)
            )) ?? currentRevision
        if (options.inputMessageId) {
            const previous = await this.checkpointSaver.getCopilotCheckpoint({
                configurable: { thread_id: threadId, checkpoint_ns: '' }
            })
            await this.chatMessageRepository.update(options.inputMessageId, {
                inputCheckpoint: {
                    version: 1,
                    graphRevision,
                    checkpoint: previous.checkpoint
                        ? {
                              threadId,
                              checkpointNs: previous.checkpoint.checkpoint_ns,
                              checkpointId: previous.checkpoint.checkpoint_id
                          }
                        : null
                }
            })
        }

        let task: IKnowledgebaseTask = null
        if (xpert.knowledgebase) {
            state[KnowledgebaseChannel] ??= {}
            state[KnowledgebaseChannel]['knowledgebaseId'] ??= xpert.knowledgebase.id
            if (!state[KnowledgebaseChannel][KnowledgeTask]) {
                const taskService = await this.queryBus.execute<KnowledgeTaskServiceQuery, KnowledgebaseTaskService>(
                    new KnowledgeTaskServiceQuery()
                )
                task = await taskService.createTask(xpert.knowledgebase.id, {
                    taskType: 'ingest',
                    conversationId: options.conversationId,
                    executionId: execution?.id
                })
                state[KnowledgebaseChannel][KnowledgeTask] = task.id
            }
        }

        const team = agent.team
        const copilotModel = await resolveRunModel(this.queryBus, team, agent, options)

        // Unmutes
        xpertGraph.nodes
            .filter((n) => n.type === 'agent')
            .forEach((node) => {
                unmutes.push([node.key, team.id])
            })
        if (team.agentConfig?.mute?.length) {
            mute.push(...team.agentConfig.mute)
        }
        // Remove unmutes from mute list
        mute.forEach((m) => {
            unmutes = unmutes.filter((um) => {
                if (m.every((value) => um.includes(value))) {
                    return false
                }
                return true
            })
        })

        const thread_id = command.options.thread_id
        const config = {
            thread_id,
            checkpoint_ns: '',
            ...(options.resumeCheckpoint ? { xpertResumeCheckpoint: options.resumeCheckpoint } : {}),
            // Use checkpoint id to resume thread state when retrying
            ...(options.checkpointId ? { checkpoint_id: options.checkpointId } : {})
        }

        let trace: Awaited<ReturnType<ExecutionTraceStore['observe']>>
        const recordLastState = async () => {
            // Don't pass checkpoint_id here - we want the LATEST state, not the state
            // from when graph execution started (which would be the retry checkpoint).
            const state = await graph.getState({
                configurable: {
                    thread_id: config.thread_id,
                    checkpoint_ns: config.checkpoint_ns ?? ''
                    // Intentionally omit checkpoint_id to get latest state
                }
            })

            const { checkpoint, pendingWrites } = await this.checkpointSaver.getCopilotCheckpoint(
                state.config ?? state.parentConfig
            )

            // Use checkpoint from saver as primary source (most up-to-date),
            // fallback to state.config for backwards compatibility.
            // pendingWrites takes highest priority if present.
            if (pendingWrites?.length) {
                execution.checkpointNs = pendingWrites[0].checkpoint_ns
                execution.checkpointId = pendingWrites[0].checkpoint_id
            } else if (checkpoint?.checkpoint_id) {
                execution.checkpointNs = checkpoint.checkpoint_ns
                execution.checkpointId = checkpoint.checkpoint_id
            } else {
                execution.checkpointNs = state.config?.configurable?.checkpoint_ns
                execution.checkpointId = state.config?.configurable?.checkpoint_id
            }
            trace?.checkpoint(state.values, !!state.tasks?.some((task) => task.interrupts?.length))
            // Update execution title from graph states
            if (state.values.title) {
                execution.title = state.values.title
            }

            return state
        }

        const languageCode = options.language || user.preferredLanguage || 'en-US'
        const runtimeContext = withHumanInputFileContext(
            mergeRuntimeContextWithEnv(options.context, options.environment),
            state?.[STATE_VARIABLE_HUMAN]?.files
        )
        const runtimeSystemState = buildRuntimeSystemState(state?.[STATE_VARIABLE_SYS], {
            language: languageCode,
            userEmail: user.email,
            timezone: user.timeZone || options.timeZone,
            threadId,
            volume: volumePath,
            workspacePath,
            workspaceUrl,
            workspaceRoot: workArea.workspaceRoot,
            sharedWorkspacePath: workArea.sharedPath?.workspacePath,
            agentWorkspacePath: workspacePath,
            sessionWorkspacePath: workArea.sessionPath?.workspacePath,
            memoryWorkspacePath: workArea.memoryPath?.workspacePath
        })
        let graphInput = null
        const interruptCommand = toInterruptCommand(options.resume)
        if (options.resumeCheckpoint) {
            graphInput = null
        } else if (options.resume) {
            const commandAgentKey = interruptCommand?.agentKey ?? agent.key
            const commandPayload = interruptCommand
                ? {
                      ...interruptCommand,
                      agentKey: commandAgentKey
                  }
                : ({
                      agentKey: commandAgentKey
                  } as TInterruptCommand)

            if (commandPayload.toolCalls?.length) {
                await this.updateToolCalls(graph, config, commandPayload)
            }
            if (shouldRejectResumeWithGraph(options.resume)) {
                await graph.updateState(
                    { configurable: config },
                    {
                        [STATE_VARIABLE_SYS]: runtimeSystemState
                    }
                )
                await this.reject(graph, config, commandPayload)
            } else {
                graphInput = new Command({
                    ...pick(commandPayload, 'resume'),
                    update: mergeCommandUpdateWithSystemState(commandPayload.update, runtimeSystemState)
                })
            }
        } else if (state[STATE_VARIABLE_HUMAN]) {
            // English note: Validate human-provided parameter values before building graph input.
            // This prevents oversized strings (max length) from silently passing into runtime.
            validateXpertParameterValues(agent?.parameters, state[STATE_VARIABLE_HUMAN] as any)
            if (options.checkpointId) {
                // Replay from the saved checkpoint state instead of submitting a fresh input.
                // This matches LangGraph time-travel semantics and avoids injecting a new HumanMessage on retry.
                graphInput = new Command({
                    update: {
                        [STATE_VARIABLE_SYS]: runtimeSystemState
                    }
                })
            } else {
                graphInput = {
                    ...(state ?? {}),
                    ...omit(state[STATE_VARIABLE_HUMAN], 'input', 'files'),
                    /**
                     * @deprecated use `human.input` instead
                     */
                    input: state[STATE_VARIABLE_HUMAN].input,
                    [STATE_VARIABLE_SYS]: runtimeSystemState,
                    [STATE_VARIABLE_HUMAN]: {
                        ...state[STATE_VARIABLE_HUMAN],
                        ...(planMode ? { planMode: true } : {})
                    },
                    inputIdentity: {
                        id: options.inputMessageId ?? execution.id,
                        ...(options.continuation ? { continuation: options.continuation } : {})
                    }
                }
            }
        }

        const recursionLimit = getXpertAgentRecursionLimit(team.agentConfig)
        const rootExecutionId = options.rootExecutionId ?? execution.id
        // Leave maxConcurrency unset: the official scheduler can drop queued
        // Send tasks at 1, including values persisted by older Assistants (#1251).
        const runConfig = {
            version: 'v2' as const,
            configurable: {
                ...config,
                tenantId: tenantId,
                organizationId: organizationId,
                language: languageCode,
                userId,
                executionId: execution.id,
                rootExecutionId,
                xpertGraphRevision: graphRevision,
                ...(options.retryInputCheckpointId
                    ? { xpertRetryInputCheckpointId: options.retryInputCheckpointId }
                    : {}),
                xpertId: xpert.id,
                agentKey: agent.key, // @todo In swarm mode, it needs to be taken from activeAgent
                rootAgentKey: agent.key,
                sandbox: sandboxContext,
                copilotModel,
                ...(runtimeContext ? { context: runtimeContext } : {}),
                /**
                 * @deprecated use customEvents instead
                 */
                subscriber
            },
            recursionLimit,
            metadata: {
                agentKey: agent.key,
                executionId: execution.id,
                rootExecutionId
            },
            callbacks: [executionToolReceipts(this.executionControls, execution.id)],
            signal: abortController.signal
            // debug: true
        }
        // Prepare the real input with every graph node interrupted. LangGraph flushes
        // checkpoint writes before invoke returns; candidate admission may still fail.
        if (await this.threadRunControl?.requiresInputAdmission(threadId, execution.id)) {
            await withExecutionContext(executionContext, () =>
                graph.invoke(graphInput, {
                    ...runConfig,
                    context: getExecutionContext(),
                    interruptBefore: '*',
                    durability: 'sync'
                })
            )
            graphInput = null
        }
        const controlTask = await this.executionControls.tasks.execution(execution.id)
        if (options.conversationId && threadId && execution.id === rootExecutionId) {
            trace = await this.traces?.observe(
                { tenantId, organizationId, userId, conversationId: options.conversationId, threadId },
                rootExecutionId,
                abortController.signal
            )
        }
        const source = () =>
            graph.streamEvents(graphInput, {
                ...runConfig,
                callbacks: trace ? [...runConfig.callbacks, trace.callback] : runConfig.callbacks,
                context: getExecutionContext()
            })
        const showStructuredDebugResult =
            options.from === 'debugger' &&
            agent.options?.structuredOutputMethod &&
            unmutes.some((tags) => tags.includes(agent.key) && tags.includes(team.id))
        let streamedAnswer = false
        const transformEvent = createMapStreamEvents(this.#logger, subscriber, {
            unmutes,
            agent,
            language: languageCode,
            writeToolDetail: (input) =>
                options.conversationId
                    ? this.commandBus.execute(
                          new StoreToolDetailCommand(options.conversationId, rootExecutionId, input)
                      )
                    : Promise.resolve(undefined)
        })
        const contentStream = defer(() =>
            controlTask
                ? taskControlledStream(
                      { version: 2, targetId: controlTask.id },
                      source,
                      () => resolveAgentExecutionScope({}).executionId ?? execution.id
                  )
                : source()
        ).pipe(
            concatMap(async (event) => transformEvent(event)),
            tap((content) => {
                if (showStructuredDebugResult && content?.type === 'text' && content.text) streamedAnswer = true
            }),
            catchError((err) =>
                from(
                    (async () => {
                        // Report missing receipts only on the failed run. Never create synthetic tool results or
                        // change the error object used for interruption, cancellation or authorization handling.
                        const latest = await recordLastState().catch(() => {
                            this.#logger.warn('Unable to capture the last checkpoint after an Agent failure')
                            return null
                        })
                        if (
                            latest &&
                            options.onUnconfirmedToolResults &&
                            !abortController.signal.aborted &&
                            !isInterruptedExecutionError(err) &&
                            !isGraphInterrupt(err) &&
                            !(err instanceof ExecutionCancelledError) &&
                            !(err instanceof AgentInvocationAuthorizationError) &&
                            !(err instanceof HttpException && [401, 403].includes(err.getStatus())) &&
                            !latest.tasks?.some((task) => task.interrupts?.length)
                        ) {
                            const messages = latest.values[channelName(agent.key)]?.messages ?? latest.values.messages
                            if (
                                Array.isArray(messages) &&
                                messages.every(isBaseMessage) &&
                                getPendingToolCallsAfterTrailingToolMessages(messages).length
                            ) {
                                try {
                                    const warning = await this.i18nService.t('xpert.Error.UnconfirmedToolResults', {
                                        lang: mapTranslationLanguage(languageCode as LanguagesEnum)
                                    })
                                    options.onUnconfirmedToolResults(warning)
                                } catch {
                                    this.#logger.warn('Unable to attach the missing tool result warning')
                                }
                            }
                        }
                        await this.downgradePendingSteerFollowUpsToQueue(options.conversationId, execution?.id)
                        // Translate recursion limit error
                        if (err instanceof GraphRecursionError) {
                            const recursionLimitReached = await this.i18nService.t(
                                'xpert.Error.RecursionLimitReached',
                                {
                                    lang: mapTranslationLanguage(languageCode as LanguagesEnum),
                                    args: { value: recursionLimit }
                                }
                            )
                            throw new Error(recursionLimitReached)
                        }

                        throw err
                    })()
                )
            )
        )

        const stream = concat(
            contentStream,
            of(1).pipe(
                // Then do the final async work after the graph events stream
                switchMap(async () => {
                    // record last state when finish
                    const state = await recordLastState()

                    // A manual pause is a run-control request, not a tool
                    // approval interrupt. The current node is allowed to
                    // finish, then the next persisted boundary is resumed
                    // from the checkpoint we just recorded.
                    const pauseRequested = Boolean(await this.threadRunControl?.shouldPause(threadId, execution.id))
                    const needsInput = state.tasks?.some(
                        (task) =>
                            task.result === undefined && task.interrupts?.some((item) => !isThreadPause(item.value))
                    )
                    if (pauseRequested && !needsInput) {
                        if (execution.checkpointId) {
                            await this.threadRunControl?.stageCheckpoint(threadId, execution.id, {
                                threadId,
                                checkpointNs: execution.checkpointNs ?? '',
                                checkpointId: execution.checkpointId
                            })
                        }
                        throw new NodeInterrupt({ type: 'thread_pause' })
                    }

                    // Interrupted event
                    const pendingTasks = toolApprovalTasks(state, graph.interruptBefore)
                    if (
                        !pendingTasks.length &&
                        state.tasks?.some(
                            (task) =>
                                task.result === undefined && task.interrupts?.some((item) => isThreadPause(item.value))
                        )
                    )
                        throw new NodeInterrupt({ type: 'thread_pause' })
                    if (pendingTasks.length) {
                        const checkpoint = (await this.checkpointSaver.getTuple(state.config))?.checkpoint
                        await this.threadRunControl?.stageInput(
                            threadId,
                            execution.id,
                            pendingTasks
                                .filter((task) => task.interrupts?.some((item) => !isThreadPause(item.value)))
                                .map((task) => task.name)
                        )
                        const operation = await this.queryBus.execute(
                            new CompleteToolCallsQuery(
                                xpert.id,
                                pendingTasks,
                                state.values,
                                options.isDraft,
                                options.projectId,
                                checkpoint
                            )
                        )
                        subscriber.next({
                            data: {
                                type: ChatMessageTypeEnum.EVENT,
                                event: ChatMessageEventTypeEnum.ON_INTERRUPT,
                                data: operation
                            }
                        } as MessageEvent)
                        throw new NodeInterrupt(`Confirm tool calls`)
                    }
                    // Pin graph state only after all tasks finish; the outer stream seals the final message later.
                    if (state.next?.length === 0 && state.config?.configurable?.checkpoint_id) {
                        await this.messageCheckpoints
                            ?.capture(
                                execution.id,
                                {
                                    threadId,
                                    checkpointNs: state.config.configurable.checkpoint_ns ?? '',
                                    checkpointId: state.config.configurable.checkpoint_id
                                },
                                graphRevision
                            )
                            .catch(() => this.#logger.warn('Unable to seal the assistant branch checkpoint'))
                    }
                    await this.commandBus.execute(
                        new XpertAgentExecutionUpsertCommand({
                            id: execution.id,
                            status: XpertAgentExecutionStatusEnum.SUCCESS
                        })
                    )
                    await this.downgradePendingSteerFollowUpsToQueue(options.conversationId, execution?.id)
                    // Function-calling models can put the entire structured answer in state without a text delta.
                    if (showStructuredDebugResult && !streamedAnswer) {
                        const reply = state.values[channelName(agent.key)]?.messages?.at(-1)
                        if (isBaseMessage(reply) && isAIMessage(reply) && typeof reply.content === 'string') {
                            return reply.content || null
                        }
                    }
                    return null
                })
            )
        ).pipe(
            filter((content) => !isNil(content)),
            tap({
                /**
                 * This function is triggered when the stream is unsubscribed
                 */
                unsubscribe: async () => {
                    this.#logger.debug(`Canceled by client!`)
                    if (!abortController.signal.aborted) {
                        try {
                            abortController.abort()
                        } catch (err) {
                            //
                        }
                    }

                    try {
                        const state = await graph.getState({
                            configurable: {
                                ...config
                            }
                        })
                        const checkpoints = await this.queryBus.execute(
                            new GetCopilotCheckpointsByParentQuery(
                                pick(state.parentConfig?.configurable, 'thread_id', 'checkpoint_ns', 'checkpoint_id')
                            )
                        )

                        await this.commandBus.execute(
                            new XpertAgentExecutionUpsertCommand({
                                id: execution.id,
                                checkpointId:
                                    state.config?.configurable?.checkpoint_id ?? checkpoints[0]?.checkpoint_id,
                                status: XpertAgentExecutionStatusEnum.ERROR,
                                error: 'Aborted!'
                            })
                        )
                        await this.downgradePendingSteerFollowUpsToQueue(options.conversationId, execution?.id)
                    } catch (err) {
                        //
                    }
                },
                finalize: () => {
                    // For cleanup toolset...
                    abortController.abort()
                    if (execution?.id) {
                        this.executionCancelService.unregister(execution.id)
                    }
                }
            })
        )

        const scopedStream = bindExecutionContextObservable(executionContext, () => stream)
        return applicationTracing.traceObservable(scopedStream, 'agent.invoke', {
            'execution.id': execution.id,
            'root.execution.id': rootExecutionId,
            'agent.key': agent.key,
            'thread.id': thread_id,
            'xpert.id': xpert.id,
            'sandbox.enabled': Boolean(sandboxContext)
        })
    }

    private withOutboundOidcTokenEnv(
        context: unknown,
        input: {
            tenantId?: string | null
            organizationId?: string | null
            user?: IUser | null
            xpertId?: string | null
            xpertName?: string | null
            threadId?: string | null
            conversationId?: string | null
            executionId?: string | null
            agentKey?: string | null
        }
    ): Record<string, unknown> | undefined {
        const baseContext = isRecord(context) ? { ...context } : {}
        const envState = isRecord(baseContext.env) ? { ...baseContext.env } : {}
        if (normalizeString(envState.oidc_token) || !this.outboundActorTokenProvider?.isAvailable()) {
            return isRecord(context) ? context : undefined
        }

        try {
            const result = this.outboundActorTokenProvider.mint({
                user: input.user,
                tenantId: input.tenantId,
                organizationId: input.organizationId,
                act: {
                    sub: 'xpert_agent',
                    xpert_id: normalizeString(input.xpertId),
                    xpert_name: normalizeString(input.xpertName),
                    thread_id: normalizeString(input.threadId),
                    conversation_id: normalizeString(input.conversationId),
                    execution_id: normalizeString(input.executionId),
                    agent_key: normalizeString(input.agentKey)
                }
            })
            return {
                ...baseContext,
                env: {
                    ...envState,
                    oidc_token: result.token
                }
            }
        } catch (error) {
            this.#logger.debug(
                `Outbound actor token was not injected: ${error instanceof Error ? error.message : String(error)}`
            )
            return isRecord(context) ? context : undefined
        }
    }

    /**
     * @deprecated use `rejectGraph` instead
     * @param graph
     * @param config
     * @param command
     */
    async reject(graph: CompiledStateGraph<any, any, any>, config: any, command: TInterruptCommand) {
        const state = await graph.getState({ configurable: config })
        const channel = channelName(command.agentKey)
        const messages = state.values[channel].messages
        if (messages) {
            const lastMessage = messages[messages.length - 1]
            if (isAIMessage(lastMessage)) {
                await graph.updateState(
                    { configurable: config },
                    {
                        [channel]: {
                            messages: lastMessage.tool_calls.map((call) => {
                                return new ToolMessage({
                                    name: call.name,
                                    content: `Error: Reject by user`,
                                    tool_call_id: call.id
                                })
                            })
                        }
                    },
                    command.agentKey
                )
            }
        }
    }

    /**
     * @deprecated use `updateToolCalls` instead
     * @param graph
     * @param config
     * @param command
     */
    async updateToolCalls(graph: CompiledStateGraph<any, any, any>, config: any, command: TInterruptCommand) {
        // Update parameters of the last tool call message
        const state = await graph.getState({ configurable: config })
        const channel = channelName(command.agentKey)
        const messages = state.values[channel].messages
        const lastMessage = messages[messages.length - 1]
        if (lastMessage.id) {
            const newMessage = {
                role: 'assistant',
                content: lastMessage.content,
                tool_calls: lastMessage.tool_calls.map((toolCall) => {
                    const newToolCall = command.toolCalls.find((call) => call.id === toolCall.id)
                    return { ...toolCall, args: { ...toolCall.args, ...(newToolCall?.args ?? {}) } }
                }),
                id: lastMessage.id
            }
            await graph.updateState(
                { configurable: config },
                { [channel]: { messages: [newMessage] } },
                command.agentKey
            )
        }
    }
}

type TResumeCommand = {
    decision: {
        type: 'confirm' | 'reject'
        payload?: unknown
    }
    patch?: Pick<TInterruptCommand, 'agentKey' | 'toolCalls' | 'update'>
}

function toInterruptCommand(resume?: TResumeCommand | null): TInterruptCommand | null {
    if (!resume) {
        return null
    }

    const command: TInterruptCommand = {}
    if (resume.decision.type === 'confirm') {
        command.resume = resume.decision.payload ?? {}
    } else if (resume.decision.payload !== undefined) {
        command.resume = resume.decision.payload
    }
    if (resume.patch?.toolCalls?.length) {
        command.toolCalls = resume.patch.toolCalls
    }
    if (resume.patch?.update !== undefined) {
        command.update = resume.patch.update
    }
    if (resume.patch?.agentKey) {
        command.agentKey = resume.patch.agentKey
    }

    return Object.keys(command).length ? command : null
}

function shouldRejectResumeWithGraph(resume?: TResumeCommand | null): boolean {
    return resume?.decision.type === 'reject' && resume.decision.payload === undefined
}

function withHumanInputFileContext(context: Record<string, unknown> | null | undefined, files: unknown) {
    if (!Array.isArray(files) || !files.length) {
        return context
    }

    const base = context ?? {}
    const humanInput = isRecord(base.humanInput) ? base.humanInput : {}
    return {
        ...base,
        humanInput: {
            ...humanInput,
            files
        }
    }
}

function buildRuntimeSystemState(
    existingSystemState: unknown,
    options: {
        language: string
        userEmail?: string
        timezone?: string
        threadId?: string
        volume?: string
        workspacePath?: string
        workspaceUrl?: string
        workspaceRoot?: string
        sharedWorkspacePath?: string
        agentWorkspacePath?: string
        sessionWorkspacePath?: string
        memoryWorkspacePath?: string
    }
) {
    const currentSystemState = isRecord(existingSystemState) ? existingSystemState : {}
    const now = new Date()

    return {
        ...currentSystemState,
        language: options.language,
        user_email: options.userEmail,
        timezone: options.timezone,
        date: format(now, 'yyyy-MM-dd'),
        datetime: now.toLocaleString(),
        [STATE_SYS_THREAD_ID]: options.threadId,
        [STATE_SYS_VOLUME]: options.volume,
        [STATE_SYS_WORKSPACE_PATH]: options.workspacePath,
        [STATE_SYS_WORKSPACE_URL]: options.workspaceUrl,
        [STATE_SYS_WORKSPACE_ROOT]: options.workspaceRoot,
        [STATE_SYS_SHARED_WORKSPACE_PATH]: options.sharedWorkspacePath,
        [STATE_SYS_AGENT_WORKSPACE_PATH]: options.agentWorkspacePath,
        [STATE_SYS_SESSION_WORKSPACE_PATH]: options.sessionWorkspacePath,
        [STATE_SYS_MEMORY_WORKSPACE_PATH]: options.memoryWorkspacePath
    }
}

function mergeCommandUpdateWithSystemState(update: unknown, systemState: Record<string, any>) {
    const currentUpdate = isRecord(update) ? update : {}
    const currentSystemState = isRecord(currentUpdate[STATE_VARIABLE_SYS]) ? currentUpdate[STATE_VARIABLE_SYS] : {}

    return {
        ...currentUpdate,
        [STATE_VARIABLE_SYS]: {
            ...currentSystemState,
            ...systemState
        }
    }
}

function resolveWorkspaceXpertId(
    latestXpert: Partial<IXpert> | null | undefined,
    xpert: Partial<IXpert> | null | undefined
) {
    const candidate = latestXpert?.id ?? xpert?.id
    if (typeof candidate === 'string' && candidate.trim()) {
        return candidate
    }

    throw new Error('Xpert workspace requires xpertId')
}

function isRecord(value: unknown): value is Record<string, any> {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
