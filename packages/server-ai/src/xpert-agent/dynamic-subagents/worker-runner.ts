import { resolveRunModel } from '../effective-copilot-model'
import { PROJECT_CONTEXT } from '../../shared/agent/project-context'
import { Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import type { RunnableConfig } from '@langchain/core/runnables'
import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons'
import { Command, isGraphInterrupt, interrupt } from '@langchain/langgraph'
import {
    channelName,
    getXpertAgentRecursionLimit,
    type IXpertAgent,
    type IXpertAgentExecution,
    type TSandboxConfigurable
} from '@xpert-ai/contracts'
import type { AgentInvocationScope } from '@xpert-ai/plugin-sdk'
import { ExecutionCancelService } from '../../execution-control/execution-cancel.service'
import { executionAbortScope } from '../../execution-control/execution-abort-scope'
import { ExecutionCancelledError } from '../../execution-control/execution-cancelled.error'
import { wrapAgentExecution } from '../../shared/agent/execution'
import { withExecutionContext } from '../../shared/agent/execution-context'
import { XpertWorkAreaResolver } from '../../shared/volume/work-area'
import { SandboxAcquireBackendCommand } from '../../sandbox/commands/acquire-backend.command'
import { resolveSandboxWorkFor } from '../../sandbox/sandbox-work-for'
import { createTemplateTaskContext } from '../template-subagents/template-task-context'
import { closeGraphRuntimeCleanups } from '../commands/handlers/toolset-runtime-cleanup'
import { XpertAgentSubgraphCommand } from '../commands/subgraph.command'
import { getChannelState, type TAgentSubgraphResult } from '../agent'
import { executionOutcome } from '../../shared/agent/execution-outcome'
import { finalResult, initialState, type Seed, type Task } from './worker-context'
import { markWorker, type WorkerHost } from './worker-host'

export class WorkerOutcomeUnknown extends Error {}
export type WorkerRun = {
    id: string
    scope: AgentInvocationScope
    callId: string
    task: Task
    seed: Seed
    revision: string
    agent: IXpertAgent
    options: WorkerHost['options']
    parent?: RunnableConfig
    resume?: unknown
    recoverOnly?: boolean
}
export function workerExecution(
    run: Pick<WorkerRun, 'id' | 'agent' | 'scope' | 'callId' | 'options' | 'task'>
): IXpertAgentExecution {
    const { id, scope, agent, task, options, callId } = run
    return {
        id,
        parentId: scope.parentExecutionId,
        xpert: agent.team,
        agentKey: agent.key,
        threadId: options.thread_id,
        title: task.title || 'Sub-agent',
        inputs: { input: task.input },
        checkpointNs: `fork_${id}`,
        metadata: {
            invocationKind: 'sub_agent',
            sourceToolCallId: callId,
            worker: { context: task.context, returnMode: task.returnMode }
        }
    }
}

@Injectable()
export class WorkerRunner {
    constructor(
        private readonly commands: CommandBus,
        private readonly queries: QueryBus,
        private readonly cancellations: ExecutionCancelService,
        private readonly areas: XpertWorkAreaResolver
    ) {}

    async run(run: WorkerRun): Promise<string> {
        const { id, scope, options, task, seed, agent, parent } = run
        const team = agent.team
        const execution = workerExecution(run)
        if (task.returnMode === 'sync') await this.cancellations.attach(id, scope.parentExecutionId, 'attached')
        const abort = executionAbortScope(id, this.cancellations, [parent?.signal, options.signal])
        const { controller } = abort
        const signal = controller.signal
        try {
            await this.cancellations.check(id)
            signal.throwIfAborted()
            const area = await this.areas.resolve({
                tenantId: scope.tenantId,
                userId: scope.userId,
                xpertId: team.id,
                projectId: scope.projectId,
                conversationId: scope.conversationId,
                workspaceDataScope: team.workspaceDataScope,
                provider: team.features?.sandbox?.provider
            })
            const { workingDirectory } = await createTemplateTaskContext(
                area,
                id,
                team,
                undefined,
                this.commands,
                async () => signal.throwIfAborted()
            )
            let sandbox: TSandboxConfigurable | null = null
            if (team.features?.sandbox?.enabled)
                sandbox = await this.commands.execute(
                    new SandboxAcquireBackendCommand({
                        provider: team.features.sandbox.provider,
                        tenantId: scope.tenantId,
                        organizationId: scope.organizationId,
                        conversationId: scope.conversationId,
                        workFor: resolveSandboxWorkFor({ projectId: scope.projectId, userId: scope.userId }),
                        volumeScope: area.volumeScope,
                        workingDirectory,
                        workspaceBinding: { ...area.workspaceBinding, workspacePath: workingDirectory }
                    })
                )
            const context = { sandbox, workArea: { ...area, workingDirectory } }
            const key = agent.key
            const channel = channelName(key)
            const model = await resolveRunModel(this.queries, team, agent, options)
            const child = markWorker(
                new XpertAgentSubgraphCommand(key, team, {
                    isStart: true,
                    leaderKey: scope.callerAgentKey,
                    channel,
                    execution,
                    inputMessageId: id,
                    rootExecutionId: id,
                    rootController: controller,
                    signal,
                    thread_id: options.thread_id,
                    [PROJECT_CONTEXT]: options[PROJECT_CONTEXT],
                    conversationId: scope.conversationId,
                    projectId: scope.projectId,
                    isDraft: options.isDraft,
                    subscriber: options.subscriber,
                    store: null,
                    mute: [],
                    unmutes: [],
                    environment: options.environment,
                    planMode: options.planMode,
                    language: options.language,
                    timeZone: options.timeZone,
                    xpertId: team.id,
                    defaultModelSnapshots: options.defaultModelSnapshots,
                    primaryAgentKey: options.primaryAgentKey,
                    primaryCopilotModel: options.primaryCopilotModel,
                    primaryModelSource: options.primaryModelSource,
                    runtimeCapabilities: options.runtimeCapabilities,
                    toolPreferences: options.toolPreferences,
                    shouldPause: options.shouldPause,
                    workspaceRoot: area.workspaceRoot,
                    workspacePath: workingDirectory
                }),
                run.revision,
                task
            )
            const operation = wrapAgentExecution(
                async () => {
                    const { graph } = await this.commands.execute<XpertAgentSubgraphCommand, TAgentSubgraphResult>(
                        child
                    )
                    const cfg = {
                        signal,
                        context,
                        callbacks: parent?.callbacks,
                        recursionLimit: getXpertAgentRecursionLimit(team.agentConfig),
                        metadata: {
                            executionId: id,
                            rootExecutionId: id,
                            parentExecutionId: scope.parentExecutionId,
                            agentKey: key
                        },
                        configurable: {
                            tenantId: scope.tenantId,
                            organizationId: scope.organizationId,
                            userId: scope.userId,
                            language: options.language,
                            executionId: id,
                            rootExecutionId: id,
                            thread_id: options.thread_id,
                            agentKey: key,
                            rootAgentKey: key,
                            xpertId: team.id,
                            // LangGraph clears checkpoint_ns for root calls. Mark this as nested without
                            // granting the worker access to the parent's read/write closures.
                            __pregel_scratchpad: parent?.configurable?.__pregel_scratchpad,
                            __pregel_resume_map: parent?.configurable?.__pregel_resume_map,
                            __pregel_read: () => {
                                throw new Error('Parent channels are not available to workers.')
                            },
                            checkpoint_ns: execution.checkpointNs,
                            __pregel_checkpointer: graph.checkpointer,
                            sandbox,
                            context: {},
                            subscriber: options.subscriber,
                            xpertGraphRevision: run.revision,
                            copilotModel: model
                        }
                    }
                    signal.throwIfAborted()
                    const saved = await graph.getState(cfg)
                    const started = !!saved?.config?.configurable?.checkpoint_id
                    const state = initialState(seed, task, key, id, !!options.planMode, {
                        workspace_path: workingDirectory,
                        workspace_root: area.workspaceRoot,
                        memory_workspace_path: `${workingDirectory}/.memory`
                    })
                    if (run.recoverOnly && (!started || saved.next.length)) throw new WorkerOutcomeUnknown()
                    if (run.resume !== undefined && !started) throw new WorkerOutcomeUnknown()
                    const output =
                        started && !saved.next.length
                            ? saved.values
                            : await graph.invoke(
                                  started
                                      ? run.resume !== undefined
                                          ? new Command({ resume: run.resume })
                                          : null
                                      : state,
                                  cfg
                              )
                    signal.throwIfAborted()
                    const current = await graph.getState(cfg)
                    if (current.next.length)
                        return interrupt({ type: 'agent_invocation', invocationId: id, status: 'waiting' })
                    const messages = getChannelState(output, channel)?.messages ?? []
                    const text = finalResult(messages, id, key)
                    const businessOutcome = executionOutcome(messages, id)
                    if (businessOutcome) execution.metadata = { ...execution.metadata, businessOutcome }
                    const result = businessOutcome ? JSON.stringify({ businessOutcome, assistantMessage: text }) : text
                    return { output: result, state: result }
                },
                { execution, subscriber: options.subscriber, commandBus: this.commands, queryBus: this.queries, signal }
            )
            // LangChain otherwise merges the outer ToolNode's configurable values, including runtimeState.
            return await AsyncLocalStorageProviderSingleton.runWithConfig({ callbacks: parent?.callbacks }, () =>
                withExecutionContext(context, operation)
            )
        } catch (error) {
            if (signal.aborted && !isGraphInterrupt(error)) throw new ExecutionCancelledError(id, 'Worker cancelled')
            throw error
        } finally {
            try {
                await closeGraphRuntimeCleanups(controller)
            } finally {
                abort.dispose(task.returnMode === 'sync')
            }
        }
    }
}
