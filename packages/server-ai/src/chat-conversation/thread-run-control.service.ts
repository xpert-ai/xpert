// Invariants: the thread row owns pause and the single-writer resume claim.
// A pause is acknowledged only after checkpoints and message finalization.
// Process observations and recovery scans run independently. None replays work.
import { InstanceRegistryService, REDIS_CLIENT, requireControlSchema } from '@xpert-ai/server-core'
import { threadControlSchema } from '../execution-control/control-admission'
import {
    TChatCheckpointReference,
    TChatConversationStatus,
    TChatThreadRunControl,
    TSensitiveOperation,
    XpertAgentExecutionStatusEnum
} from '@xpert-ai/contracts'
import { ConflictException, Inject, Injectable, OnModuleInit, OnModuleDestroy, Logger, Optional } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { randomUUID } from 'crypto'
import { t } from 'i18next'
import { DataSource, EntityManager, Repository, In, IsNull } from 'typeorm'
import { environment } from '@xpert-ai/server-config'
import { decryptSecret, encryptSecret } from '@xpert-ai/server-core'
import z from 'zod'
import { ExecutionControl } from '../execution-control/execution-control.entity'
import { ExecutionControlStore } from '../execution-control/execution-control.store'
import { CopilotCheckpoint } from '../copilot-checkpoint/copilot-checkpoint.entity'
import { ExecutionCancelledError } from '../execution-control/execution-cancelled.error'
import { AgentInvocationWaitEntity } from '../agent-invocation/invocation.entity'
import { ExecutionCancelService } from '../execution-control/execution-cancel.service'
import { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import { ChatMessage } from '../chat-message/chat-message.entity'
import { ChatConversation } from './conversation.entity'
import { acceptsRunWriter, ownerState, currentRunWriter, type RunWriter } from './thread-run-writer'
import { ThreadProcessOwner, requireProcessOwner } from './thread-process-owner'
import {
    RUN_OWNER_KEY,
    hasRunBinding,
    displayOwner,
    readRunOwner,
    sameOwner,
    invalidRunBinding,
    stopRecoveryAction,
    type ThreadRunOwner
} from './thread-run-owner'
import { ChatConversationThread } from './conversation-thread.entity'
import { clearThreadDisplayPause, readThreadDisplayPause } from './thread-display-pause'
import { recoveryConflict } from './recovery/recovery-error'
import { threadGraphRevisionMatches } from './thread-graph-revision'
import { assertAppPlatformRunCapacity } from './app-platform-run-capacity'
import { WriterTransition, executionLogKey, ThreadRunWriterRegistry } from './thread-run-writer-registry'
import { RunThreadNotFoundException, ThreadRunReconciliation } from './thread-run-reconciliation'
import type { ReplyRedis } from '../shared/stream/display-snapshot/durable-reply'
import { prepareOrphanReply, recoverOrphanReply } from './orphan-reply'
import { finalizeInterruptedToolMessages } from './interrupted-tool-messages'

export { threadGraphRevision } from './thread-graph-revision'

// Control updates touch scalar columns, not the entity's cyclic relation graph.
type ConversationControlUpdate = Pick<
    ChatConversation,
    'id' | 'threadId' | 'tenantId' | 'organizationId' | 'status' | 'error'
> & { operation: unknown } // Replace the JSON column atomically; do not deep-partialize its recursive value type.

export function threadControlConflict(key: string, defaultValue: string): ConflictException {
    return new ConflictException(t(`server-ai:Error.${key}`, { defaultValue }))
}

@Injectable()
export class ThreadRunControlService implements OnModuleInit, OnModuleDestroy {
    private readonly writers = new ThreadRunWriterRegistry()
    private readonly logger = new Logger(ThreadRunControlService.name)
    private readonly process: ThreadProcessOwner
    private readonly reconciliation: ThreadRunReconciliation

    onModuleInit() {
        this.reconciliation.onModuleInit()
    }
    async onModuleDestroy() {
        await this.reconciliation.onModuleDestroy()
        this.writers.clear()
    }
    reconcileRuns() {
        return this.reconciliation.reconcileRuns()
    }

    displaySnapshotOwner(threadId: string, executionId: string): string | undefined {
        const writer = this.captureWriter(threadId, executionId)
        return writer ? displayOwner(writer.binding) : undefined
    }

    captureWriter(threadId: string, executionId: string) {
        return this.writers.writer(threadId, executionId)
    }

    private async checkWriter(
        manager: EntityManager,
        thread: ChatConversationThread,
        executionId: string,
        writer?: RunWriter,
        ownerExecutionId = executionId
    ) {
        if (!(await acceptsRunWriter(manager, thread.metadata, ownerExecutionId, writer)))
            throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
    }

    async forceStop(threadId: string, runId: string) {
        if (!runId || !(await this.recoverOrphanRun(threadId, runId))) {
            throw threadControlConflict('RunNotActive', 'This run is no longer active.')
        }
        return { canceledExecutionIds: [runId] }
    }

    async recoverOrphanRun(threadId: string, forceRunId?: string, expected?: ThreadRunOwner | null): Promise<boolean> {
        // Redis I/O never holds the Thread lock. An unavailable stream defers
        // settlement to the next maintenance scan, preserving the recovery evidence.
        const prepare = !forceRunId && this.redis
        const prepared = prepare ? await prepareOrphanReply(this.dataSource.manager, this.redis, threadId) : undefined
        let stopped = !!forceRunId
        const executionId = await this.locked(threadId, async (thread, manager, transition) => {
            const current = thread.runControl?.executionId
            if (!current || !['busy', 'pausing'].includes(thread.status)) return null
            const owner = readRunOwner(thread.metadata)
            if (invalidRunBinding(thread.metadata) || (owner && owner.executionId !== current)) return null
            if (expected !== undefined && (!expected || !sameOwner(expected, owner))) return null
            const revoked = !!owner && (await ownerState(manager, owner.ownerId)) === 'revoked'
            if (revoked && prepare && (!prepared || prepared.source.owner !== displayOwner(owner))) return null
            if (forceRunId) {
                if (forceRunId !== current || !stopRecoveryAction(thread, revoked)) return null
                const task = await this.controls.tasks.execution(current, manager)
                if (!task || (await this.controls.tasks.desired(task.id, manager)) !== 'terminated') return null
            } else if (!revoked) return null
            if (['settling', 'input_wait'].includes(thread.runControl?.state)) return null
            const interrupted = new Set([current])
            if (!(await this.controls.settleOrphan(manager, thread, current, { force: !!forceRunId, interrupted }))) {
                if (forceRunId)
                    throw threadControlConflict(
                        'RunRecoveryUnconfirmed',
                        'Attached work has not confirmed termination.'
                    )
                if (
                    thread.runControl.state === 'terminating' &&
                    thread.status === 'busy' &&
                    thread.encryptedRunContext == null &&
                    Boolean(thread.runtimeContinuationBlockedAt)
                )
                    return null
                thread.runControl.state = 'terminating'
                thread.status = 'busy'
                thread.encryptedRunContext = null
                thread.runtimeContinuationBlockedAt = new Date()
                await manager.save(thread)
                return current
            }
            if (revoked && thread.runControl.state === 'terminating')
                stopped ||= await manager.existsBy(ExecutionControl, {
                    executionId: current,
                    terminationCause: 'stopped'
                })
            const error = stopped
                ? t('server-ai:Error.RunForcedStop', {
                      defaultValue: 'Execution ended by user. Completed actions were preserved.'
                  })
                : t('server-ai:Error.RunOwnerLost', {
                      defaultValue:
                          'Execution was interrupted before its progress could be finalized. Completed actions were not undone.'
                  })
            // Even a staged checkpoint may precede message persistence. Only finish() can confirm paused.
            thread.status = stopped ? 'interrupted' : 'error'
            thread.error = error
            thread.operation = null
            thread.runControl = null
            thread.encryptedRunContext = null
            thread.runtimeContinuationBlockedAt = new Date()
            transition.release(thread)
            clearThreadDisplayPause(thread)
            await manager.save(thread)
            const scope = { tenantId: thread.tenantId, organizationId: thread.organizationId ?? IsNull() }
            await manager.update(
                XpertAgentExecution,
                {
                    ...scope,
                    id: In([...interrupted]),
                    threadId,
                    status: In([XpertAgentExecutionStatusEnum.RUNNING, XpertAgentExecutionStatusEnum.PENDING])
                },
                {
                    status: XpertAgentExecutionStatusEnum.INTERRUPTED,
                    error,
                    completedAt: new Date()
                }
            )
            if (!stopped && revoked && owner) await recoverOrphanReply(manager, thread, owner, prepared)
            await finalizeInterruptedToolMessages(manager, thread, current)
            await manager.update(
                ChatMessage,
                { ...scope, executionId: current, status: In(['thinking', 'reasoning', 'answering']) },
                { status: 'aborted', error }
            )
            await manager.update(
                AgentInvocationWaitEntity,
                { ...scope, threadId, state: In(['waiting', 'ready', 'blocked']) },
                {
                    state: 'stale',
                    leaseToken: null,
                    leaseUntil: null,
                    lastError: 'parent_owner_lost'
                }
            )
            await manager.update(
                ChatConversation,
                { ...scope, id: thread.conversationId, threadId },
                {
                    status: thread.status,
                    error,
                    operation: null
                }
            )
            return current
        })
        if (!executionId) return false
        if (!forceRunId)
            this.logger.warn({
                event: 'thread.owner.reconciled',
                executionKey: executionLogKey(executionId)
            })
        await this.cancellations?.notifyTermination([executionId], stopped ? 'Canceled by user' : 'Run owner lost')
        return true
    }

    constructor(
        @InjectRepository(ChatConversationThread) private readonly threads: Repository<ChatConversationThread>,
        private readonly dataSource: DataSource,
        private readonly controls: ExecutionControlStore,
        @Optional() private readonly cancellations: ExecutionCancelService,
        registry: InstanceRegistryService,
        @Inject(REDIS_CLIENT) private readonly redis?: ReplyRedis
    ) {
        this.process = new ThreadProcessOwner(dataSource, registry)
        this.reconciliation = new ThreadRunReconciliation(
            threads,
            dataSource,
            controls,
            this.process,
            this.writers,
            (...args) => this.recoverOrphanRun(...args),
            (thread) =>
                this.finalize(
                    thread.threadId,
                    thread.runControl.executionId,
                    'interrupted',
                    thread.runControl.state === 'terminating' ? 'Canceled by user' : null,
                    undefined,
                    undefined,
                    thread
                )
        )
    }

    private async locked<T>(
        threadId: string,
        work: (thread: ChatConversationThread, manager: EntityManager, transition: WriterTransition) => Promise<T>,
        beforeLock?: (manager: EntityManager) => Promise<void>
    ) {
        return this.writers.transition(threadId, (transition) =>
            this.dataSource.transaction(async (manager) => {
                await manager.query("SET LOCAL lock_timeout='2s'")
                await beforeLock?.(manager)
                const thread = await manager.getRepository(ChatConversationThread).findOne({
                    where: { threadId },
                    lock: { mode: 'pessimistic_write' }
                })
                if (!thread) throw new RunThreadNotFoundException()
                return work(thread, manager, transition)
            })
        )
    }

    async get(threadId: string): Promise<TChatThreadRunControl | null> {
        return (await this.threads.findOne({ where: { threadId }, select: { runControl: true } }))?.runControl ?? null
    }

    async prepareWriter(threadId: string, executionId: string) {
        const id = await this.process.acquire()
        return this.process.writer(id, executionId, threadId)
    }

    reservation(writer: RunWriter) {
        return async (manager: EntityManager, thread: ChatConversationThread) => {
            thread.runControl = { state: 'running', executionId: writer.binding.executionId }
            await this.reserve(manager, thread, writer)
        }
    }

    /** Bind the owner before a newly allocated execution can become visible as busy. */
    async reserve(manager: EntityManager, thread: ChatConversationThread, writer: RunWriter) {
        const { executionId } = writer.binding
        if (
            writer.threadId !== thread.threadId ||
            thread.runControl?.executionId !== executionId ||
            hasRunBinding(thread.metadata)
        )
            throw threadControlConflict('RunNotActive', 'This run is no longer active.')
        await requireProcessOwner(manager, writer)
        await this.controls.root(manager, thread, executionId)
        thread.metadata = { ...thread.metadata, [RUN_OWNER_KEY]: writer.binding }
    }

    /** Return the newly admitted writer only. A duplicate cannot obtain an existing producer's proof. */
    async start(
        threadId: string,
        executionId: string,
        context?: Record<string, unknown>,
        inputResumeOnly = false,
        prepared?: RunWriter,
        beforeLock?: (manager: EntityManager) => Promise<void>
    ): Promise<RunWriter | undefined> {
        const prior = this.captureWriter(threadId, executionId)
        const writer = prepared ?? prior ?? (await this.prepareWriter(threadId, executionId))
        return this.locked(
            threadId,
            async (thread, manager, transition) => {
                await requireControlSchema(manager, threadControlSchema)

                const binding = readRunOwner(thread.metadata)
                if (
                    invalidRunBinding(thread.metadata) ||
                    (binding && !sameOwner(binding, writer.binding)) ||
                    (!binding && prior && writer === prior) ||
                    writer.threadId !== threadId ||
                    writer.binding.executionId !== executionId
                )
                    throw threadControlConflict('RunNotActive', 'This run is no longer active.')
                await requireProcessOwner(manager, writer)
                if (
                    inputResumeOnly &&
                    (thread.status !== 'interrupted' || (thread.runControl && thread.runControl.state !== 'input_wait'))
                )
                    throw threadControlConflict(
                        'ThreadHasActiveOperation',
                        'Thread already has a running or paused operation.'
                    )
                if (thread.runControl && thread.runControl.executionId !== executionId)
                    throw threadControlConflict(
                        'ThreadHasActiveOperation',
                        'Thread already has a running or paused operation.'
                    )
                if (thread.runControl && !['running', 'input_wait'].includes(thread.runControl.state))
                    throw threadControlConflict('RunNotActive', 'This run is no longer active.')
                // A committed start already published its local writer. A reservation has no
                // local slot yet and must still initialize the graph and encrypted context.
                if (
                    binding &&
                    thread.runControl?.state === 'running' &&
                    this.captureWriter(threadId, executionId) === writer
                )
                    return undefined
                const inputResume = thread.runControl?.state === 'input_wait'
                const previous = thread.runControl
                const record = await this.controls.root(manager, thread, executionId)
                if (record.desired !== 'running' && !(inputResume && record.desired === 'paused'))
                    throw threadControlConflict('RunNotActive', 'This run is no longer active.')
                const desired = inputResume && record.desired === 'paused' ? 'paused' : 'running'
                await this.controls.intent(manager, executionId, desired, true, inputResume)
                clearThreadDisplayPause(thread)
                thread.runControl = {
                    ...(inputResume ? previous : {}),
                    executionId,
                    state: desired === 'paused' ? 'pausing' : 'running'
                }
                thread.status = 'busy'
                if (inputResume) thread.operation = null
                transition.claim(thread, writer)
                thread.encryptedRunContext = encryptSecret(
                    JSON.stringify(context ?? {}),
                    environment.secretsEncryptionKey
                )
                await manager.save(thread)
                return writer
            },
            beforeLock
        )
    }

    async ensureExecution(threadId: string, executionId: string): Promise<RunWriter> {
        const context = currentRunWriter()
        // Only admission may capture a slot. A late producer must never adopt the latest same-ID claim.
        const prior = context?.binding.executionId === executionId ? context : undefined
        if (prior && prior.threadId !== threadId)
            throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
        const writer = prior ?? (await this.prepareWriter(threadId, executionId))
        await writer.reconfirm()
        await this.locked(threadId, async (thread, manager, transition) => {
            if (!thread.runControl) {
                if (prior || hasRunBinding(thread.metadata))
                    throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
                await requireProcessOwner(manager, writer)
                const record = await this.controls.root(manager, thread, executionId)
                if (record.desired !== 'running')
                    throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
                await this.controls.intent(manager, executionId, 'running')
                thread.runControl = { executionId, state: 'running' }
                thread.status = 'busy'
                transition.claim(thread, writer)
                await manager.save(thread)
            } else {
                await this.checkWriter(manager, thread, executionId, writer)
            }
            if (
                thread.runControl.executionId !== executionId ||
                !['running', 'pausing'].includes(thread.runControl.state)
            )
                throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
            const record = await this.controls.root(manager, thread, executionId)
            if (thread.runControl.state === 'running' && record.desired !== 'running')
                throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
            await this.controls.intent(
                manager,
                executionId,
                thread.runControl.state === 'pausing' ? 'paused' : 'running'
            )
        })
        return writer
    }

    async getResumeContext(
        threadId: string,
        executionId: string,
        pauseId: string
    ): Promise<Record<string, unknown> | undefined> {
        const thread = await this.threads.findOne({
            where: { threadId },
            select: { status: true, runControl: true, encryptedRunContext: true }
        })
        if (
            thread?.status !== 'paused' ||
            thread.runControl?.state !== 'paused' ||
            thread.runControl.executionId !== executionId ||
            thread.runControl.pauseId !== pauseId
        ) {
            throw threadControlConflict('ThreadNotPaused', 'This pause is no longer available to resume.')
        }
        try {
            const context = z
                .record(z.unknown())
                .parse(JSON.parse(decryptSecret(thread.encryptedRunContext, environment.secretsEncryptionKey)))
            return Object.keys(context).length ? context : undefined
        } catch {
            throw threadControlConflict('PausedContextUnavailable', 'The saved runtime context is unavailable.')
        }
    }

    async recordGraph(
        threadId: string,
        executionId: string,
        graphRevision: string,
        legacyRevision?: string,
        writer?: RunWriter
    ): Promise<string> {
        return this.locked(threadId, async (thread, manager) => {
            if (thread.runControl?.executionId !== executionId) return graphRevision
            await this.checkWriter(manager, thread, executionId, writer)
            const forkRevision = thread.metadata?.forkGraphRevision
            if (forkRevision && !threadGraphRevisionMatches(forkRevision, graphRevision, legacyRevision)) {
                throw recoveryConflict('conversation_graph_changed', thread.error, thread.parentThreadId)
            }
            if (
                thread.runControl.graphRevision &&
                !threadGraphRevisionMatches(thread.runControl.graphRevision, graphRevision, legacyRevision)
            ) {
                throw threadControlConflict('PausedGraphChanged', 'The workflow has changed since this run started.')
            }
            // A resumed execution and its recovery writer must keep the same persisted revision format.
            const selected = thread.runControl.graphRevision ?? forkRevision ?? graphRevision
            if (forkRevision && selected !== forkRevision) {
                throw recoveryConflict('conversation_graph_changed', thread.error, thread.parentThreadId)
            }
            thread.runControl.graphRevision = selected
            await manager.save(thread)
            return selected
        })
    }

    async requiresInputAdmission(threadId: string, executionId: string): Promise<boolean> {
        const thread = await this.threads.findOne({ where: { threadId }, select: { metadata: true, runControl: true } })
        return thread?.runControl?.executionId === executionId && thread.metadata?.editAdmission?.state === 'pending'
    }

    /** Node identities come from the saved graph checkpoint, never from a client or tool result. */
    async stageInput(threadId: string, executionId: string, nodes: string[], writer?: RunWriter) {
        await this.locked(threadId, async (thread, manager) => {
            if (
                thread.runControl?.executionId !== executionId ||
                !['running', 'pausing'].includes(thread.runControl.state)
            )
                throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
            await this.checkWriter(manager, thread, executionId, writer)
            thread.runControl.inputNodes = [...new Set(nodes)]
            await manager.save(thread)
        })
    }

    async shouldPause(threadId: string, executionId: string, nodeKey?: string, writer?: RunWriter): Promise<boolean> {
        const proof = writer ?? currentRunWriter()
        if (!proof || proof.threadId !== threadId)
            throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
        const rootId = proof.binding.executionId
        const attached = executionId !== rootId
        const task = attached ? null : await this.controls.tasks.execution(executionId)
        const desired = task ? await this.controls.tasks.desired(task.id) : 'running'
        if (desired === 'terminated' || (task && task.currentExecutionId !== executionId))
            throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
        await proof.reconfirm()
        const thread = await this.dataSource.transaction(async (manager) => {
            const current = await manager.findOneOrFail(ChatConversationThread, {
                where: { threadId },
                select: { threadId: true, tenantId: true, organizationId: true, runControl: true, metadata: true },
                lock: { mode: 'pessimistic_read' }
            })
            await this.checkWriter(manager, current, executionId, proof, rootId)
            if (
                current.runControl?.executionId !== rootId ||
                !['running', 'pausing'].includes(current.runControl.state)
            )
                throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
            if (attached) await this.controls.assertAttachedThread(manager, current, executionId, rootId)
            return current
        })
        // Only the root graph may consume its saved input nodes or transition the Thread.
        if (attached) return thread.runControl.state === 'pausing'
        if (desired === 'paused' && !task.drainOnPause && thread.runControl.state === 'running') {
            await this.requestPause(threadId, executionId, true, proof)
            return true
        }
        if (nodeKey && thread.runControl.state === 'pausing' && thread.runControl.inputNodes?.includes(nodeKey)) {
            return this.locked(threadId, async (current, manager) => {
                const control = current.runControl
                if (control?.executionId !== executionId || control.state !== 'pausing')
                    throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
                await this.checkWriter(manager, current, executionId, proof)
                if (!control.inputNodes?.includes(nodeKey)) return true
                control.inputNodes = control.inputNodes.filter((key) => key !== nodeKey)
                await manager.save(current)
                return false
            })
        }
        return thread?.runControl?.executionId === executionId && thread.runControl.state === 'pausing'
    }

    async requestPause(
        threadId: string,
        executionId: string,
        inherited = false,
        writer?: RunWriter
    ): Promise<TChatThreadRunControl> {
        return this.locked(threadId, async (thread, manager) => {
            const control = thread.runControl
            if (!control || control.executionId !== executionId) {
                throw threadControlConflict('RunNotActive', 'This run is no longer active.')
            }
            if (
                control.state === 'paused' ||
                control.state === 'pausing' ||
                (control.state === 'input_wait' && control.pauseId)
            )
                return { ...control }
            if (inherited) await this.checkWriter(manager, thread, executionId, writer)
            const inputWaiting = control.state === 'input_wait'
            if ((!inputWaiting && thread.status !== 'busy') || ['terminating', 'settling'].includes(control.state))
                throw threadControlConflict('RunNotActive', 'This run is no longer active.')
            await this.controls.intent(manager, executionId, 'paused', !inherited)
            control.state = inputWaiting ? 'input_wait' : 'pausing'
            control.pauseId = randomUUID()
            delete control.checkpoint
            thread.status = inputWaiting ? 'interrupted' : 'pausing'
            // UI metadata is unrelated to the execution checkpoint and never gates control.
            clearThreadDisplayPause(thread)
            await manager.save(thread)
            return { ...control }
        })
    }

    async stageCheckpoint(
        threadId: string,
        executionId: string,
        checkpoint: TChatCheckpointReference,
        writer?: RunWriter
    ): Promise<void> {
        await this.locked(threadId, async (thread, manager) => {
            if (thread.runControl?.executionId !== executionId || thread.runControl.state !== 'pausing') return
            await this.checkWriter(manager, thread, executionId, writer)
            thread.runControl.checkpoint = checkpoint
            await manager.save(thread)
        })
    }

    async claimResume(
        threadId: string,
        executionId: string,
        pauseId: string,
        graphRevision: string,
        legacyRevision?: string,
        claimId?: string
    ): Promise<TChatCheckpointReference> {
        const writer = await this.prepareWriter(threadId, executionId)
        const resumed = await this.locked(
            threadId,
            async (thread, manager, transition) => {
                await requireControlSchema(manager, threadControlSchema)
                const control = thread.runControl
                if (
                    thread.status !== 'paused' ||
                    hasRunBinding(thread.metadata) ||
                    control?.state !== 'paused' ||
                    control.executionId !== executionId ||
                    control.pauseId !== pauseId ||
                    !control.checkpoint
                ) {
                    throw threadControlConflict('ThreadNotPaused', 'This pause is no longer available to resume.')
                }
                if (!threadGraphRevisionMatches(control.graphRevision, graphRevision, legacyRevision)) {
                    throw threadControlConflict(
                        'PausedGraphChanged',
                        'The workflow has changed since this run started.'
                    )
                }
                const checkpoint = await manager.getRepository(CopilotCheckpoint).findOne({
                    select: { checkpoint_id: true },
                    where: {
                        thread_id: threadId,
                        checkpoint_ns: control.checkpoint.checkpointNs,
                        checkpoint_id: control.checkpoint.checkpointId,
                        tenantId: thread.tenantId,
                        organizationId: thread.organizationId
                    }
                })
                if (!checkpoint)
                    throw threadControlConflict('CheckpointUnavailable', 'The saved checkpoint is unavailable.')
                const target = await this.controls.tasks.execution(executionId, manager)
                if (target) await this.controls.tasks.assertAncestorsRunning(target.id, manager)
                await this.controls.intent(manager, executionId, 'running')
                thread.status = 'busy'
                control.state = 'running'
                control.resumeClaimed = true
                control.resumeClaimId = claimId
                await requireProcessOwner(manager, writer)
                transition.claim(thread, writer)
                await manager.save(thread)
                return control.checkpoint
            },
            assertAppPlatformRunCapacity
        )
        return resumed
    }

    async releaseResume(threadId: string, executionId: string, pauseId: string, claimId?: string): Promise<void> {
        await this.locked(threadId, async (thread, manager, transition) => {
            if (
                !thread.runControl ||
                thread.runControl.pauseId !== pauseId ||
                thread.runControl.state !== 'running' ||
                thread.runControl.resumeClaimId !== claimId
            )
                return
            const resumedExecutionId = thread.runControl.executionId
            await this.checkWriter(
                manager,
                thread,
                resumedExecutionId,
                this.captureWriter(threadId, resumedExecutionId)
            )
            await this.controls.intent(
                manager,
                resumedExecutionId,
                resumedExecutionId === executionId ? 'paused' : 'terminated',
                resumedExecutionId === executionId
            )
            if (resumedExecutionId !== executionId)
                await this.controls.tasks.restoreAttempt(resumedExecutionId, executionId, manager)
            thread.runControl.executionId = executionId
            thread.runControl.state = 'paused'
            delete thread.runControl.resumeClaimed
            delete thread.runControl.resumeClaimId
            thread.status = 'paused'
            transition.release(thread)
            await manager.save(thread)
        })
    }

    async bindResumedExecution(
        threadId: string,
        pauseId: string,
        executionId: string,
        claimId?: string
    ): Promise<RunWriter> {
        const writer = await this.prepareWriter(threadId, executionId)
        await this.locked(threadId, async (thread, manager, transition) => {
            if (
                thread.runControl?.pauseId !== pauseId ||
                thread.runControl.state !== 'running' ||
                !thread.runControl.resumeClaimed ||
                thread.runControl.resumeClaimId !== claimId
            ) {
                throw threadControlConflict('ThreadNotPaused', 'This pause is no longer available to resume.')
            }
            await this.checkWriter(
                manager,
                thread,
                thread.runControl.executionId,
                this.captureWriter(threadId, thread.runControl.executionId)
            )
            await requireProcessOwner(manager, writer)
            if (thread.runControl.executionId !== executionId) {
                await this.controls.intent(manager, thread.runControl.executionId, 'paused', false)
                await this.controls.tasks.bind(thread.runControl.executionId, executionId, manager)
                await this.controls.end(manager, thread.runControl.executionId)
            }
            await this.controls.root(manager, thread, executionId)
            thread.runControl.executionId = executionId
            delete thread.runControl.resumeClaimed
            clearThreadDisplayPause(thread)
            transition.claim(thread, writer)
            await manager.save(thread)
        })
        return writer
    }

    async releaseDisplayPause(threadId: string, pauseId: string): Promise<void> {
        await this.locked(threadId, async (thread, manager) => {
            const displayPause = readThreadDisplayPause(thread)
            const hasActiveRun = ['busy', 'pausing', 'paused'].includes(thread.status)
            if (!displayPause || displayPause.pauseId !== pauseId || hasActiveRun) {
                throw threadControlConflict('DisplayPauseNotReleasable', 'This display pause cannot be released yet.')
            }
            clearThreadDisplayPause(thread)
            await manager.save(thread)
        })
    }

    async cancel(threadId: string, executionIds: string[]): Promise<boolean> {
        return this.locked(threadId, async (thread, manager) => {
            const control = thread.runControl
            if (!control || !executionIds.includes(control.executionId)) return false
            // Persist the scheduling barrier and tombstone before any best-effort notification.
            if (control.state !== 'terminating' && !(await this.controls.tasks.execution(control.executionId, manager)))
                await this.controls.root(manager, thread, control.executionId)
            await this.controls.intent(manager, control.executionId, 'terminated')
            const wasPaused = control.state === 'paused'
            if (control.state !== 'terminating' || !thread.runtimeContinuationBlockedAt)
                thread.runtimeContinuationBlockedAt = new Date()
            control.state = 'terminating'
            delete control.resumeClaimed
            if (wasPaused) await this.controls.end(manager, control.executionId)
            clearThreadDisplayPause(thread)
            thread.encryptedRunContext = null
            thread.status = 'busy'
            thread.operation = null
            await manager.save(thread)
            return true
        })
    }

    async finish(
        threadId: string,
        executionId: string,
        status: TChatConversationStatus,
        error?: string | null,
        operation?: TSensitiveOperation | null,
        writer: RunWriter | undefined = currentRunWriter()
    ): Promise<TChatConversationStatus> {
        const complete = () => this.finalize(threadId, executionId, status, error, operation, writer)
        // A foreign callback must never enqueue a retry or release another producer's writer.
        return writer && writer.threadId === threadId && writer.binding.executionId === executionId
            ? this.reconciliation.finish(writer, complete)
            : complete()
    }

    /** Retry the complete admission settlement, including the status write and reads.
     * Never retry the model invocation. The locked finalizer rejects a replaced claim. */
    finishAdmission(writer: RunWriter, failure?: string) {
        return this.reconciliation.finish(writer, () =>
            this.finalize(writer.threadId, writer.binding.executionId, 'error', failure, undefined, writer, undefined, {
                failure
            })
        )
    }

    private async finalize(
        threadId: string,
        executionId: string,
        status: TChatConversationStatus,
        error?: string | null,
        operation?: TSensitiveOperation | null,
        writer?: RunWriter,
        draining?: ChatConversationThread,
        admission?: { failure?: string }
    ): Promise<TChatConversationStatus> {
        return this.locked(threadId, async (thread, manager, transition) => {
            const control = thread.runControl
            if (
                control &&
                (control.executionId !== executionId ||
                    ['paused', 'input_wait'].includes(control.state) ||
                    control.resumeClaimed)
            )
                return thread.status
            if (
                draining &&
                (control?.state !== draining.runControl.state || control?.pauseId !== draining.runControl.pauseId)
            )
                return thread.status
            if (!control && (await this.controls.has(executionId))) return thread.status
            if (!control && ['interrupted', 'error'].includes(thread.status) && thread.error) return thread.status

            const binding = readRunOwner(thread.metadata)
            if (invalidRunBinding(thread.metadata)) return thread.status
            if (binding) {
                if (binding.executionId !== executionId || (writer && writer.threadId !== threadId))
                    return thread.status
                if (draining) {
                    if (!sameOwner(binding, readRunOwner(draining.metadata))) return thread.status
                    const state = await ownerState(manager, binding.ownerId, true)
                    if (!state || (control.state !== 'settling' && state === 'revoked')) return thread.status
                } else if (!(await acceptsRunWriter(manager, thread.metadata, executionId, writer, true)))
                    return thread.status
            } else if (
                writer ||
                (draining && readRunOwner(draining.metadata)) ||
                control?.state === 'running' ||
                control?.state === 'pausing'
            )
                return thread.status
            if (admission) {
                if (!control || !binding) return thread.status
                const scope = { tenantId: thread.tenantId, organizationId: thread.organizationId ?? IsNull() }
                const target = { ...scope, id: executionId, threadId }
                // Preserve outcomes already committed by the handler, including interrupted input.
                if (admission.failure !== undefined)
                    await manager.update(
                        XpertAgentExecution,
                        { ...target, status: XpertAgentExecutionStatusEnum.RUNNING },
                        {
                            status: XpertAgentExecutionStatusEnum.ERROR,
                            error: admission.failure,
                            completedAt: new Date()
                        }
                    )
                const execution = await manager.findOne(XpertAgentExecution, {
                    where: target,
                    select: { status: true, error: true }
                })
                const conversation = await manager.findOne(ChatConversation, {
                    where: { ...scope, id: thread.conversationId },
                    select: { operation: true }
                })
                operation = conversation?.operation
                error = execution?.error ?? admission.failure
                status =
                    operation || execution?.status === XpertAgentExecutionStatusEnum.INTERRUPTED
                        ? 'interrupted'
                        : execution?.status === XpertAgentExecutionStatusEnum.SUCCESS
                          ? 'idle'
                          : 'error'
            }
            if (control?.state === 'settling' && control.pendingFinish) {
                status = control.pendingFinish.status
                error = control.pendingFinish.error
                operation = control.pendingFinish.operation
            }
            const drained = await this.controls.end(manager, executionId)
            const task = await this.controls.tasks.execution(executionId, manager)
            if (task && control && (await this.controls.tasks.desired(task.id, manager)) === 'terminated') {
                control.state = 'terminating'
                thread.status = 'busy'
                thread.runtimeContinuationBlockedAt ??= new Date()
                await manager.save(thread)
            }
            const familyDrained =
                !task || (await this.controls.tasks.settled(task.id, control?.state === 'pausing', manager))
            // An input checkpoint is resumable, but does not attest that its remote work exited.
            // Preserve the task identity and drop the producer claim while waiting for input.
            if (control && ['running', 'pausing'].includes(control.state) && status === 'interrupted' && operation) {
                control.state = 'input_wait'
                thread.status = 'interrupted'
                thread.operation = operation
                thread.error = error ?? null
                transition.release(thread)
                if (task) await this.controls.tasks.receipt(task.id, 'paused', undefined, manager)
                await manager.save(thread)
                await manager.update<ConversationControlUpdate>(
                    ChatConversation,
                    {
                        id: thread.conversationId,
                        threadId,
                        tenantId: thread.tenantId,
                        organizationId: thread.organizationId ?? IsNull()
                    },
                    { status: 'interrupted', operation, error: error ?? null }
                )
                return thread.status
            }
            if (control && ['running', 'settling'].includes(control.state) && (!drained || !familyDrained)) {
                control.state = 'settling'
                control.pendingFinish = { status, error, operation }
                thread.status = 'busy'
                await manager.save(thread)
                return thread.status
            }
            if (control?.state === 'terminating') {
                if (!drained || !familyDrained) return thread.status
                status = 'interrupted'
                error = 'Canceled by user'
                operation = null
            } else if (control?.state === 'pausing' && (!drained || !familyDrained)) {
                return thread.status
            }
            if (control?.state === 'terminating') await finalizeInterruptedToolMessages(manager, thread, executionId)
            if (control?.state === 'pausing' && control.checkpoint && status === 'interrupted') {
                control.state = 'paused'
                status = 'paused'
            } else {
                thread.runControl = null
                thread.encryptedRunContext = null
            }
            clearThreadDisplayPause(thread)
            transition.release(thread)
            thread.status = status
            thread.error = error ?? null
            thread.operation = operation ?? null
            if (task)
                await this.controls.tasks.receipt(
                    task.id,
                    status === 'paused' ? 'paused' : 'completed',
                    undefined,
                    manager
                )
            // Preserve fork compatibility across failed attempts; release it only after a successful continuation.
            if (status === 'idle' && thread.metadata?.forkGraphRevision) {
                const { forkGraphRevision: _revision, ...metadata } = thread.metadata
                thread.metadata = metadata
            }
            await manager.save(thread)
            await manager.update<ConversationControlUpdate>(
                ChatConversation,
                {
                    id: thread.conversationId,
                    threadId,
                    tenantId: thread.tenantId,
                    organizationId: thread.organizationId ?? IsNull()
                },
                { status, error: error ?? null, operation: operation ?? null }
            )
            return status
        })
    }
}
