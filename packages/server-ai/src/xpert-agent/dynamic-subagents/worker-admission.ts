import { Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { instanceToPlain } from 'class-transformer'
import { ChatMessageEventTypeEnum, ChatMessageTypeEnum, XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { DefaultRuntimeCapabilityRegistry, type AgentInvocationScope } from '@xpert-ai/plugin-sdk'
import { encryptSecret, decryptSecret } from '@xpert-ai/server-core'
import { environment } from '@xpert-ai/server-config'
import { AgentInvocationRuntime, agentInvocationId, invocationError } from '../../agent-invocation/invocation-runtime'
import { ExecutionCancelService } from '../../execution-control/execution-cancel.service'
import { XpertAgentExecutionUpsertCommand } from '../../xpert-agent-execution/commands/upsert.command'
import { XpertAgentExecutionDTO } from '../../xpert-agent-execution/dto'
import { workerExecution, type WorkerRun } from './worker-runner'
import { admitWorker, BACKGROUND_PROVIDER } from './background-strategy'
import { SPAWN } from './worker-host'
import { seedSchema, type Seed, type Task } from './worker-context'
import type { WorkerHost } from './worker-host'
import { toolNames } from './worker-tools'

type Preferences = Pick<
    WorkerHost['options'],
    | 'runtimeCapabilities'
    | 'toolPreferences'
    | 'language'
    | 'timeZone'
    | 'planMode'
    | 'primaryModelSource'
    | 'primaryAgentKey'
    | 'primaryCopilotModel'
>
type Job = { id: string; seed: Seed; task: Task; callId: string; preferences: Preferences }
export function openJob(id: string, value: unknown): Job {
    if (typeof value !== 'string') throw invocationError('InvalidRequest')
    // Only encrypted bytes authored by this adapter. Authenticate the ciphertext before parsing any options.
    const job: Job = JSON.parse(decryptSecret(value, environment.secretsEncryptionKey))
    if (job.id !== id || job.task.returnMode !== 'async' || !job.callId) throw invocationError('InvalidRequest')
    if (job.task.toolNames !== undefined) job.task.toolNames = toolNames.parse(job.task.toolNames)
    return { ...job, seed: seedSchema.parse(job.seed) }
}

@Injectable()
export class WorkerAdmission {
    constructor(
        private readonly runtime: AgentInvocationRuntime,
        private readonly commands: CommandBus,
        private readonly cancel: ExecutionCancelService
    ) {}
    async enqueue(run: Omit<WorkerRun, 'id'> & { digest: string; authorize(): Promise<void> }) {
        const { scope, options, task, callId, revision, authorize, seed, digest, agent } = run
        if (options.isDraft || !options.inputMessageId)
            throw new Error(
                'Background delegation requires a published Assistant and a persistent input. Use sync for previews.'
            )
        const key = `${SPAWN}:${callId}`
        const identity: AgentInvocationScope = await this.runtime.resolveIdentityScope(scope)
        const requestId = agentInvocationId(identity, key)
        const target = {
            provider: BACKGROUND_PROVIDER,
            bindingId: SPAWN,
            reference: scope.callerXpertId,
            revision,
            configuration: {}
        }
        this.runtime.assertBackgroundTarget(target, scope.organizationId)
        const capabilities = new DefaultRuntimeCapabilityRegistry().register(admitWorker, {
            accept: async (id) => {
                const {
                    runtimeCapabilities,
                    toolPreferences,
                    language,
                    timeZone,
                    planMode,
                    primaryModelSource,
                    primaryAgentKey,
                    primaryCopilotModel: model
                } = options
                const job: Job = {
                    id,
                    seed,
                    callId,
                    task,
                    preferences: {
                        runtimeCapabilities,
                        toolPreferences,
                        language,
                        timeZone,
                        planMode,
                        primaryModelSource,
                        primaryAgentKey,
                        primaryCopilotModel: model
                            ? {
                                  copilotId: model.copilotId ?? model.copilot?.id,
                                  model: model.model,
                                  modelType: model.modelType,
                                  options: model.options
                              }
                            : undefined
                    }
                }
                const encrypted = encryptSecret(JSON.stringify(job), environment.secretsEncryptionKey)
                // Acquire independent execution ownership while the parent is still live.
                await this.cancel.attach(id, scope.parentExecutionId, 'detached')
                const execution = workerExecution({ id, scope, options, agent, callId, task })
                const pending = await this.commands.execute(
                    new XpertAgentExecutionUpsertCommand({
                        ...execution,
                        status: XpertAgentExecutionStatusEnum.PENDING
                    })
                )
                options.subscriber?.next({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_AGENT_START,
                        data: instanceToPlain(new XpertAgentExecutionDTO(pending))
                    }
                } as MessageEvent)
                return {
                    status: 'running',
                    handle: { sessionId: id, runId: id, metadata: { job: encrypted, phase: 'ready' } }
                }
            }
        })
        const api = this.runtime.scoped({
            scope,
            authorize,
            capabilities,
            signal: run.parent?.signal,
            controlPolicy: 'detached'
        })
        const result = await api.start({
            callId: key,
            target,
            input: {
                prompt: task.input,
                parameters: { title: task.title ?? '', context: task.context, returnMode: task.returnMode, digest }
            },
            dispatch: {
                version: 1,
                requestId,
                sourceMessageId: options.inputMessageId,
                replyTo: {
                    type: 'xpert',
                    conversationId: scope.conversationId,
                    threadId: options.thread_id,
                    xpertId: scope.callerXpertId,
                    agentKey: scope.callerAgentKey
                }
            }
        })
        if (!result.handle || result.handle.runId !== requestId) throw invocationError('DispatchUnknown')
        return JSON.stringify({ status: 'accepted', invocationId: result.id })
    }
}
