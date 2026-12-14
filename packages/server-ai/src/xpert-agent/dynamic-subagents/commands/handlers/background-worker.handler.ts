import { RunBackgroundWorkerCommand } from '../index'
import { CommandHandler, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { isGraphInterrupt } from '@langchain/langgraph'
import { withTaskControl, encryptSecret, decryptSecret } from '@xpert-ai/server-core'
import { environment } from '@xpert-ai/server-config'
import { isAgentInvocationTerminal, type AgentInvocation, type AgentRuntimeObservation } from '@xpert-ai/plugin-sdk'
import { XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import { AgentInvocationEntity } from '../../../../agent-invocation/invocation.entity'
import { AgentInvocationStore } from '../../../../agent-invocation/invocation-store'
import { InvocationActivityService } from '../../../../agent-invocation/activity/activity.service'
import { RuntimeMessageAccessService } from '../../../../handoff/runtime-messaging/runtime-message-access.service'
import { isRuntimeMessageBlocked } from '../../../../handoff/runtime-messaging/runtime-message.errors'
import { ChatConversationThread } from '../../../../chat-conversation/conversation-thread.entity'
import { XpertAgentExecution } from '../../../../xpert-agent-execution/agent-execution.entity'
import { ExecutionControlStore } from '../../../../execution-control/execution-control.store'
import { ExecutionCancelledError } from '../../../../execution-control/execution-cancelled.error'
import {
    GetXpertWorkflowQuery,
    type TXpertWorkflowQueryOutput
} from '../../../../xpert/queries/get-xpert-workflow.query'
import { EnvironmentService } from '../../../../environment/environment.service'
import { threadGraphRevision } from '../../../../chat-conversation/thread-graph-revision'
import { isBackgroundWorker } from '../../background-strategy'
import { openJob } from '../../worker-admission'
import { WorkerActivity } from '../../worker-activity'
import { WorkerOutcomeUnknown, WorkerRunner } from '../../worker-runner'

/** The monitor already owns the observation lease. CAS additionally fences launch, including after lease expiry. */
@CommandHandler(RunBackgroundWorkerCommand)
export class RunBackgroundWorkerHandler {
    constructor(
        private readonly database: DataSource,
        private readonly store: AgentInvocationStore,
        private readonly access: RuntimeMessageAccessService,
        private readonly controls: ExecutionControlStore,
        private readonly runner: WorkerRunner,
        private readonly queries: QueryBus,
        private readonly environments: EnvironmentService,
        private readonly activity: InvocationActivityService
    ) {}
    async execute({ id, leaseToken }: RunBackgroundWorkerCommand) {
        const repo = this.database.getRepository(AgentInvocationEntity)
        const owned = { id, observationLeaseToken: leaseToken }
        const row = await repo.findOneBy(owned)
        if (!row || row.providerSource.kind !== 'builtin' || !isBackgroundWorker(row.invocation)) return
        let current = row.invocation
        const defer = (message: string | null, delay?: number) =>
            repo.update(
                { ...owned, revision: current.revision },
                {
                    nextObservationAt: delay ? new Date(Date.now() + delay) : null,
                    observationError: message
                }
            )
        if (isAgentInvocationTerminal(current.status)) {
            await this.finishControl(current)
            await defer(null)
            return
        }
        if (current.startPendingId || !current.handle) {
            await defer('admission_unconfirmed', 60000)
            return
        }
        const save = async (change: AgentRuntimeObservation) => {
            const invocation = {
                ...current,
                ...change,
                revision: current.revision + 1,
                updatedAt: new Date().toISOString()
            }
            if (isAgentInvocationTerminal(change.status)) invocation.completedAt = invocation.updatedAt
            if (!(await this.store.replace({ invocation, providerSource: row.providerSource }, current.revision)))
                throw new Error('Worker revision changed')
            current = invocation
        }
        if (current.status === 'waiting' || current.status === 'unknown') {
            await defer(current.status)
            return
        }
        try {
            const deferred = await this.access.withReply(id, row, async ({ invocation, dispatch }) => {
                if (invocation.revision !== current.revision) return
                const { scope, handle } = current
                const job = openJob(id, handle.metadata.job)
                const threadId = dispatch.replyTo.threadId
                const revision = current.request.target.revision
                const { agent, graph } = await this.queries.execute<GetXpertWorkflowQuery, TXpertWorkflowQueryOutput>(
                    new GetXpertWorkflowQuery(scope.callerXpertId, scope.callerAgentKey)
                )
                if (
                    !agent ||
                    agent.team?.id !== scope.callerXpertId ||
                    threadGraphRevision(graph, undefined, agent.team) !== revision
                ) {
                    await save({
                        status: 'failed',
                        error: 'Worker definition changed before dispatch.',
                        handle: { sessionId: id, runId: id }
                    })
                    return
                }
                const controller = new AbortController()
                const check = async () => {
                    const thread = await this.database.getRepository(ChatConversationThread).findOneBy({
                        tenantId: scope.tenantId,
                        organizationId: scope.organizationId,
                        conversationId: scope.conversationId,
                        threadId
                    })
                    const owner = await this.controls.tasks.execution(scope.parentExecutionId)
                    const intent = owner ? await this.controls.tasks.desired(owner.id) : 'terminated'
                    if (
                        !thread ||
                        intent === 'terminated' ||
                        thread.runtimeContinuationBlockedAt?.getTime() >= Date.parse(current.createdAt)
                    )
                        controller.abort()
                    return intent
                }
                const intent = await check()
                if (intent === 'paused') {
                    await defer('paused', 5000)
                    return true
                }
                const task = await this.controls.tasks.execution(id)
                if (!task || task.currentExecutionId !== id) throw new Error('Worker owner unavailable')
                const recovery = handle.metadata.phase === 'executing'
                const answer = handle.metadata.answer
                const resume =
                    typeof answer === 'string'
                        ? JSON.parse(decryptSecret(answer, environment.secretsEncryptionKey))
                        : undefined
                const env = agent.team.environmentId
                    ? await this.environments.findOneForRuntime(agent.team.environmentId)
                    : undefined
                const activity = new WorkerActivity(this.activity.recorder(current))
                if (!recovery)
                    await save({
                        status: 'running',
                        interaction: undefined,
                        handle: { ...handle, metadata: { job: handle.metadata.job, phase: 'executing' } }
                    })
                const timer = setInterval(() => void check().catch(() => controller.abort()), 2500)
                let outcome: AgentRuntimeObservation
                try {
                    if (controller.signal.aborted) throw new ExecutionCancelledError(id, 'Parent stopped')
                    const result = await withTaskControl(
                        { version: 2, targetId: task.id },
                        () =>
                            this.runner.run({
                                id,
                                scope,
                                agent,
                                task: job.task,
                                callId: job.callId,
                                seed: job.seed,
                                revision,
                                resume,
                                recoverOnly: recovery,
                                parent: { callbacks: [activity] },
                                options: {
                                    ...job.preferences,
                                    isStart: true,
                                    isDraft: false,
                                    execution: { id },
                                    rootController: controller,
                                    signal: controller.signal,
                                    conversationId: scope.conversationId,
                                    thread_id: threadId,
                                    environment: env,
                                    store: null,
                                    subscriber: null,
                                    mute: [],
                                    channel: agent.key
                                }
                            }),
                        () => id
                    )
                    outcome = { status: 'succeeded', result: { text: result } }
                } catch (error) {
                    if (error instanceof WorkerOutcomeUnknown)
                        outcome = {
                            status: 'unknown',
                            error: 'Interrupted worker has an unconfirmed operation. No automatic replay.'
                        }
                    else if (isGraphInterrupt(error)) {
                        const request = error.interrupts[0]
                        if (!request) outcome = { status: 'unknown', error: 'Approval state unavailable' }
                        else
                            outcome = {
                                status: 'waiting',
                                interaction: { kind: 'approval', id: randomUUID(), prompt: 'Worker needs input' },
                                handle: {
                                    ...handle,
                                    metadata: {
                                        phase: 'waiting',
                                        job: handle.metadata.job,
                                        question: encryptSecret(
                                            JSON.stringify(request.value),
                                            environment.secretsEncryptionKey
                                        )
                                    }
                                }
                            }
                    } else if (error instanceof ExecutionCancelledError)
                        outcome = {
                            status: 'cancelled',
                            controlEvidence: {
                                version: 1,
                                source: 'provider',
                                subject: { kind: 'invocation', id },
                                scope: 'operation',
                                state: 'settled',
                                outcome: 'cancelled',
                                observedAt: new Date().toISOString(),
                                sessionId: id,
                                runId: id,
                                receiptKey: leaseToken
                            }
                        }
                    else
                        outcome = {
                            status: 'failed',
                            error: error instanceof Error ? error.message.slice(0, 1000) : 'Worker failed'
                        }
                } finally {
                    clearInterval(timer)
                }
                if (isAgentInvocationTerminal(outcome.status)) {
                    await activity.finish(outcome.result?.text).catch(() => undefined)
                    outcome.handle = { sessionId: id, runId: id }
                }
                await save(outcome)
            })
            if (deferred) return
        } catch (error) {
            if (!isRuntimeMessageBlocked(error)) throw error
            await defer('access_or_target_changed', 60000)
            return
        }
        if (isAgentInvocationTerminal(current.status)) await this.finishControl(current)
        await defer(null)
    }
    private async finishControl(invocation: AgentInvocation) {
        const { id, scope } = invocation
        await this.database.transaction(async (manager) => {
            await this.controls.end(manager, id)
            const task = await this.controls.tasks.find(scope, 'invocation', id, manager)
            if (task) await this.controls.tasks.receipt(task.id, 'completed', undefined, manager)
            const child = await this.controls.tasks.execution(id, manager)
            if (child) await this.controls.tasks.receipt(child.id, 'completed', undefined, manager)
            if (invocation.status !== 'succeeded')
                await manager.getRepository(XpertAgentExecution).update(
                    { id, tenantId: scope.tenantId, organizationId: scope.organizationId },
                    {
                        status:
                            invocation.status === 'cancelled'
                                ? XpertAgentExecutionStatusEnum.INTERRUPTED
                                : XpertAgentExecutionStatusEnum.ERROR
                    }
                )
        })
    }
}
