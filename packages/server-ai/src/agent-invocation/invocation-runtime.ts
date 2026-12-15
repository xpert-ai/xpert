// Invariants: reserve before dispatch; ambiguous launch is never automatically retried.
// Provider provenance and target revision stay pinned through checkpoint recovery.
// A bounded persisted startup fence keeps inspection from invalidating intermediate launch receipts.
import {
    hasPendingInvocationDelivery,
    recoverInvocationDelivery,
    recoverInvocationDeliveryWithProvider
} from './invocation-delivery-recovery'
import {
    checkedControlObservation,
    invocationCanRelease,
    isBuiltinInlineGraph,
    nativeGraphCancellation,
    notStartedEvidence
} from './invocation-control-evidence'
import type { TaskControlPolicy } from '@xpert-ai/plugin-sdk'
import { TaskControlRejected } from '@xpert-ai/server-core'
import { ExecutionCancelledError } from '../execution-control/execution-cancelled.error'
import { createHash, randomUUID } from 'crypto'
import { executionRuntimeTargetsEqual } from '@xpert-ai/contracts'
import { agentRuntimeProgressSchema } from '@xpert-ai/contracts'
import {
    AgentInvocation,
    AgentExecutionRunnerCapability,
    agentDeliveryRecoverySchema,
    AgentDeliveryRecovery,
    projectPipelineInvocationScopeSchema,
    agentOutputDeliverySchema,
    agentInvocationDispatchContextSchema,
    AgentInvocationApi,
    AgentInvocationRequest,
    AgentInvocationResult,
    AgentInvocationScope,
    AgentJson,
    AgentRuntimeContext,
    AgentRuntimeObservation,
    AgentRuntimeRegistry,
    AgentTarget,
    IAgentRuntimeStrategy,
    isAgentInvocationTerminal,
    RuntimeCapabilityRegistry
} from '@xpert-ai/plugin-sdk'
import type { AgentActivityRecorder } from '@xpert-ai/plugin-sdk'
import { AgentInvocationStore, StoredAgentInvocation } from './invocation-store'
import { TaskControlStore, withTaskControl } from '@xpert-ai/server-core'
import { invocationStartupHeartbeat } from './invocation-startup-heartbeat'
import {
    AgentInvocationError,
    AgentInvocationErrorCode,
    AgentInvocationNotStartedError,
    authorizeAgentInvocation
} from './invocation-errors'

export interface AgentInvocationAccess {
    /** Trusted host adapter identity; not accepted from invocation request input. */
    controlAdapter?: 'native-assistant-task' | 'native-graph'
    controlPolicy?: TaskControlPolicy | ((target: AgentTarget) => TaskControlPolicy)
    scope: AgentInvocationScope
    capabilities: RuntimeCapabilityRegistry
    signal?: AbortSignal
    authorize(target: Readonly<AgentTarget>, control?: 'inspect' | 'cancel'): Promise<void>
    /** Only the host-native adapter can recognize/rethrow graph checkpoint interrupts. */
    isSuspension?(error: unknown): boolean
}

/**
 * Host lifecycle coordinator for native and external Agent invocations.
 * Owns scoped authorization, idempotent admission, durable state and completion reconciliation.
 * Strategies own execution protocols and resources; callers own business acceptance decisions.
 */
export class AgentInvocationRuntime {
    private readonly hostId = randomUUID()
    private readonly owned = new Map<
        string,
        { access: AgentInvocationAccess; target: NonNullable<AgentInvocation['executionTarget']> }
    >()
    private scanningOwned = false

    /**
     * Reconcile executions owned by this host boot using persisted control intent.
     * Restore the actor for ordinary reads; authorized stop delivery survives access revocation.
     */
    async reconcileOwned(
        withActor: (scope: AgentInvocationScope, work: () => Promise<AgentInvocation>) => Promise<AgentInvocation> = (
            _scope,
            work
        ) => work()
    ) {
        if (this.scanningOwned) return
        this.scanningOwned = true
        try {
            for (const [id, owner] of this.owned) {
                try {
                    const row = await this.store.read(id, owner.access.scope)
                    if (
                        !row ||
                        !executionRuntimeTargetsEqual(row.invocation.executionTarget, owner.target) ||
                        invocationCanRelease(row.invocation)
                    ) {
                        this.owned.delete(id)
                        continue
                    }
                    const inspect = () =>
                        this.control(id, owner.access, 'inspect', undefined, Boolean(row.invocation.control))
                    if (row.invocation.control) await inspect()
                    else await withActor(owner.access.scope, inspect)
                } catch {
                    /* Retain the original target. An outage never permits a replacement launch. */
                }
            }
        } finally {
            this.scanningOwned = false
        }
    }

    /** Bind host persistence and strategy lookup, with optional activity and task-control integration. */
    constructor(
        private readonly store: AgentInvocationStore,
        private readonly registry: AgentRuntimeRegistry,
        private readonly activity?: (invocation: AgentInvocation) => AgentActivityRecorder,
        private readonly tasks?: TaskControlStore
    ) {}

    /** Check background/recovery support without launching work or granting access to the target. */
    assertBackgroundTarget(target: AgentTarget, organizationId: string): void {
        const strategy = this.registry
            .listRegistrations(organizationId)
            .find((item) => item.type === target.provider)?.strategy
        if (!strategy) throw invocationError('ProviderUnavailable')
        if (!strategy.capabilities.background || strategy.capabilities.recovery === 'checkpoint')
            throw invocationError('Unsupported')
    }

    /** Read declared output support after the caller has authorized the target. */
    deliveryCapabilities(target: AgentTarget, organizationId: string) {
        const strategy = this.registry.get(target.provider, organizationId)
        return strategy?.capabilities.delivery ? structuredClone(strategy.capabilities.delivery) : undefined
    }

    /** Capture a trusted caller scope; every returned operation still enforces its current authorization. */
    scoped(access: AgentInvocationAccess): AgentInvocationApi {
        const scope = structuredClone(access.scope)
        if (
            !scope.tenantId ||
            !scope.organizationId ||
            !scope.userId ||
            !scope.parentExecutionId ||
            !scope.callerAgentKey
        ) {
            throw invocationError('InvalidScope')
        }
        if (
            (scope.callerType === 'project_pipeline' || scope.pipelineOrigin) &&
            !projectPipelineInvocationScopeSchema.safeParse(scope).success
        )
            throw invocationError('InvalidScope')
        const context = { ...access, scope }
        return {
            start: (request) => this.start(request, context),
            inspect: (id) => this.control(id, context, 'inspect'),
            recoverDelivery: (id, input) => this.recoverDelivery(id, context, input),
            cancel: (id) => this.control(id, context, 'cancel'),
            respond: (id, interactionId, response) => this.control(id, context, 'respond', { interactionId, response })
        }
    }

    /** Recollect requested output from a finished invocation, reauthorizing after I/O without rerunning work. */
    private async recoverDelivery(id: string, access: AgentInvocationAccess, input: AgentDeliveryRecovery) {
        const parsed = agentDeliveryRecoverySchema.safeParse(input)
        if (!parsed.success) throw invocationError('InvalidRequest')
        access = await this.stableAccess(access)
        const record = await this.store.read(id, access.scope)
        if (!record) throw invocationError('NotFound')
        this.assertScope(record, access.scope)
        await authorizeAgentInvocation(() => access.authorize(record.invocation.request.target))
        const strategy = this.pinned(record)
        if (
            !invocationCanRelease(record.invocation) ||
            record.invocation.status !== 'succeeded' ||
            !record.invocation.result
        )
            throw invocationError('InvalidRequest')
        if (record.invocation.revision !== parsed.data.expectedRevision) throw invocationError('ConcurrentUpdate')
        if (!hasPendingInvocationDelivery(record.invocation)) return record.invocation
        const handle = record.invocation.handle
        let result: AgentInvocationResult
        const capabilities = strategy.capabilities.delivery
        if (capabilities?.recovery && strategy.recoverDelivery && handle) {
            result = await recoverInvocationDeliveryWithProvider(
                record.invocation,
                capabilities,
                async (request) => {
                    try {
                        return await strategy.recoverDelivery(handle, request, {
                            invocationId: record.invocation.id,
                            scope: access.scope,
                            capabilities: access.capabilities,
                            signal: access.signal
                        })
                    } catch (error) {
                        access.signal?.throwIfAborted()
                        throw error
                    }
                },
                parsed.data
            )
        } else {
            const runner = access.capabilities.get(AgentExecutionRunnerCapability)
            if (!handle?.runner || !runner) throw invocationError('DeliveryRecoveryUnavailable')
            result = await recoverInvocationDelivery(record.invocation, runner, parsed.data)
        }
        // Revalidate current access after I/O and commit against the inspected revision.
        await authorizeAgentInvocation(() => access.authorize(record.invocation.request.target))
        const next = {
            ...record,
            invocation: {
                ...record.invocation,
                result,
                revision: record.invocation.revision + 1,
                updatedAt: new Date().toISOString()
            }
        }
        if (!(await this.store.replace(next, record.invocation.revision))) throw invocationError('ConcurrentUpdate')
        return next.invocation
    }

    /** Reserve an idempotent call and its execution target before dispatch; ambiguous launches stay recoverable. */
    private async start(request: AgentInvocationRequest, access: AgentInvocationAccess): Promise<AgentInvocation> {
        const originalAccess = access
        const requestedExecutionId = access.scope.parentExecutionId
        access = await this.stableAccess(access)
        request = structuredClone(request)
        validateRequest(request)
        await authorizeAgentInvocation(() => access.authorize(request.target))
        access.signal?.throwIfAborted()
        const id = agentInvocationId(access.scope, request.callId)
        let record = await this.store.read(id, access.scope)
        let strategy: IAgentRuntimeStrategy
        if (record) {
            this.assertScope(record, access.scope)
            if (canonical(record.invocation.request) !== canonical(request)) throw invocationError('CallConflict')
            strategy = this.pinned(record)
            if (isAgentInvocationTerminal(record.invocation.status)) return record.invocation
            if (
                record.invocation.status !== 'queued' &&
                (record.invocation.status !== 'waiting' || strategy.capabilities.recovery !== 'checkpoint')
            ) {
                return record.invocation
            }
        } else {
            strategy = this.registry.get(request.target.provider, access.scope.organizationId)
            if (!strategy) throw invocationError('ProviderUnavailable')
            const now = new Date().toISOString()
            record = {
                invocation: {
                    id,
                    revision: 0,
                    scope: access.scope,
                    controlAdapter: access.controlAdapter,
                    completionEvidence: strategy.capabilities.completionEvidence,
                    request,
                    ...(strategy.capabilities.activity
                        ? { activity: structuredClone(strategy.capabilities.activity) }
                        : {}),
                    status: 'queued',
                    createdAt: now,
                    updatedAt: now
                },
                providerSource: this.registry.getSource(strategy)
            }
            if (!(await this.store.insert(record))) return this.start(request, originalAccess)
        }
        const parent = await this.tasks?.execution(access.scope.parentExecutionId)
        if (parent && parent.currentExecutionId !== requestedExecutionId) throw invocationError('CallConflict')
        const task = parent
            ? await this.tasks.register({
                  ...access.scope,
                  kind: 'invocation',
                  resourceId: id,
                  parent: { version: 2, targetId: parent.id },
                  drainOnPause: true,
                  policy:
                      typeof access.controlPolicy === 'function'
                          ? access.controlPolicy(request.target)
                          : access.controlPolicy
              })
            : null
        let taskClaim: string | undefined
        if (task) {
            try {
                taskClaim = await this.tasks.claim(task.id)
            } catch (error) {
                if (!(error instanceof TaskControlRejected) || error.reason !== 'claimed') throw error
                return (await this.store.read(id, access.scope)).invocation
            }
        }
        if (strategy.capabilities.hostAffinity || strategy.capabilities.completionEvidence === 2) {
            record = {
                ...record,
                invocation: {
                    ...record.invocation,
                    executionTarget: strategy.capabilities.hostAffinity
                        ? { version: 1, kind: 'host', hostId: this.hostId, generation: randomUUID() }
                        : { version: 1, kind: 'provider', generation: randomUUID() }
                }
            }
        }
        // Only the CAS winner can launch. A claimed task is never relaunched after an ambiguous crash.
        const claimed = await this.save(
            record,
            { status: 'running', interaction: undefined, error: undefined },
            false,
            'begin'
        )
        if (!claimed) {
            const latest = await this.store.read(id, access.scope)
            if (!latest) throw invocationError('NotFound')
            if (task) await this.tasks.receipt(task.id, 'completed', taskClaim)
            return latest.invocation
        }
        record = claimed
        if (record.invocation.executionTarget?.kind === 'host')
            this.owned.set(id, { access: { ...access, signal: undefined }, target: record.invocation.executionTarget })
        const heartbeat = invocationStartupHeartbeat(async (leaseMs) => {
            const latest = await this.store.read(id, access.scope)
            if (
                !latest ||
                latest.invocation.startPendingId !== claimed.invocation.startPendingId ||
                latest.invocation.status !== 'running' ||
                latest.invocation.control ||
                !(Date.parse(latest.invocation.startPendingUntil ?? '') > Date.now())
            )
                return false
            // A revision conflict leaves the existing fence intact; the next heartbeat retries it.
            await this.store.replace(
                {
                    ...latest,
                    invocation: {
                        ...latest.invocation,
                        startPendingUntil: new Date(Date.now() + leaseMs).toISOString(),
                        revision: latest.invocation.revision + 1,
                        updatedAt: new Date().toISOString()
                    }
                },
                latest.invocation.revision
            )
            return true
        }, 120_000)
        try {
            const launch = () =>
                strategy.start(
                    {
                        target: record.invocation.request.target,
                        input: request.input,
                        operationId: id,
                        previous: record.invocation.handle
                    },
                    this.context(record, access)
                )
            const observation = task ? await withTaskControl({ version: 2, targetId: task.id }, launch) : await launch()
            // A strategy may persist newer events before start returns its receipt.
            const latest = await this.store.read(id, access.scope)
            const saved =
                !isAgentInvocationTerminal(observation.status) &&
                latest &&
                latest.invocation.revision > record.invocation.revision &&
                (isAgentInvocationTerminal(latest.invocation.status) || latest.invocation.status !== observation.status)
                    ? (
                          await this.updateLatest(
                              id,
                              access,
                              { ...observation, status: latest.invocation.status },
                              record.invocation,
                              true
                          )
                      ).invocation
                    : (await this.updateLatest(id, access, observation, record.invocation, true)).invocation
            if (task && invocationCanRelease(saved)) await this.tasks.receipt(task.id, 'completed', taskClaim)
            return saved.control ? this.control(id, access, 'inspect') : saved
        } catch (error) {
            const latest = await this.store.read(id, access.scope)
            if (
                error instanceof ExecutionCancelledError &&
                access.controlAdapter === 'native-graph' &&
                latest &&
                isBuiltinInlineGraph(latest, error.executionId) &&
                !strategy.capabilities.background
            ) {
                const saved = await this.updateLatest(
                    id,
                    access,
                    nativeGraphCancellation(id, error.executionId, error.message),
                    record.invocation,
                    true,
                    true
                )
                if (task && invocationCanRelease(saved.invocation))
                    await this.tasks.receipt(task.id, 'completed', taskClaim)
                return saved.invocation
            }
            if (error instanceof AgentInvocationNotStartedError && !latest?.invocation.handle) {
                if (task) await this.tasks.receipt(task.id, 'completed', taskClaim)
                return (
                    await this.updateLatest(
                        id,
                        access,
                        { status: 'failed', error: error.message, controlEvidence: notStartedEvidence(id, 'failed') },
                        record.invocation,
                        true,
                        true
                    )
                ).invocation
            }
            const suspended = access.isSuspension?.(error) ?? false
            await this.updateLatest(
                id,
                access,
                {
                    status: suspended ? 'waiting' : 'unknown',
                    // Prefer the adapter's persisted public diagnostic over a generic transport failure.
                    ...(suspended
                        ? {}
                        : { error: latest?.invocation.error ?? invocationError('DispatchUnknown').message })
                },
                record.invocation,
                true
            )
            if (task && suspended) await this.tasks.receipt(task.id, 'paused', taskClaim)
            else if (task && access.controlAdapter === 'native-graph')
                await this.tasks.receipt(task.id, 'completed', taskClaim)
            throw error
        } finally {
            await heartbeat.stop()
        }
    }

    /**
     * Read an authorized settled receipt or operate an existing invocation through its pinned strategy.
     * Persist stop/response intent before delivery; observation alone never authorizes a replacement launch.
     */
    private async control(
        id: string,
        access: AgentInvocationAccess,
        operation: 'inspect' | 'cancel' | 'respond',
        input?: { interactionId: string; response: AgentJson },
        ownedTermination = false
    ): Promise<AgentInvocation> {
        access = await this.stableAccess(access)
        let record = await this.store.read(id, access.scope)
        if (!record) throw invocationError('NotFound')
        this.assertScope(record, access.scope)
        const registered = this.owned.get(id)
        const stopOnly =
            ownedTermination &&
            operation === 'inspect' &&
            record.invocation.control &&
            registered &&
            executionRuntimeTargetsEqual(registered.target, record.invocation.executionTarget)
        // A trusted original host may finish an already-authorized termination after membership revocation.
        // This path cannot start, approve, resume, or read another invocation.
        if (!stopOnly)
            await authorizeAgentInvocation(() =>
                access.authorize(record.invocation.request.target, operation === 'respond' ? undefined : operation)
            )
        if (invocationCanRelease(record.invocation)) {
            // Reading an authorized, settled receipt does not call an adapter. A plugin
            // upgrade must not hide historical results; executor operations stay pinned.
            if (operation !== 'inspect') this.pinned(record)
            return record.invocation
        }
        // The original supervisor owns this durable stop; ordinary reads still require authorization above.
        if (record.invocation.runnerTermination) return record.invocation
        if (operation === 'cancel' && !record.invocation.control) {
            const task = await this.tasks?.find(access.scope, 'invocation', id)
            if (task) await this.tasks.change(task.id, 'terminated')
            // CAS against the queued revision: a concurrent launch invalidates "not started" proof.
            const queued = record.invocation.status === 'queued'
            const claimed = await this.save(
                record,
                {
                    status: queued ? 'cancelled' : 'cancelling',
                    ...(queued ? { controlEvidence: notStartedEvidence(id, 'cancelled') } : {}),
                    control: { intent: 'terminated', requestedAt: new Date().toISOString() }
                },
                false
            )
            if (!claimed) return this.control(id, access, operation, input)
            record = claimed
            if (invocationCanRelease(record.invocation)) return record.invocation
        }
        const target = record.invocation.executionTarget
        if (target?.kind === 'host' && target.hostId !== this.hostId) {
            if (operation === 'respond' && !record.invocation.control && input) {
                if (
                    record.invocation.hostResponse ||
                    record.invocation.status !== 'waiting' ||
                    record.invocation.interaction?.id !== input.interactionId
                )
                    throw invocationError('InteractionConflict')
                const task = await this.tasks?.find(access.scope, 'invocation', id)
                const reserve = () => this.saveHostResponse(record, { ...input, claimed: false })
                await (task ? this.tasks.admitContinuation(task.id, reserve) : reserve())
                return (await this.store.read(id, access.scope)).invocation
            }
            // The original host scans the same persisted intent. Never call a different host's adapter.
            // A stale owner is unknown even with a stop pending; absence of an acknowledgement is not progress.
            return Date.now() - Date.parse(record.invocation.updatedAt) < 15_000
                ? record.invocation
                : { ...record.invocation, status: 'unknown' }
        }
        if (target?.kind === 'host' && !this.owned.has(id)) return { ...record.invocation, status: 'unknown' }
        // Only the owning host invokes the pinned adapter; another replica may retain stop intent across upgrades.
        const strategy = this.pinned(record)
        if (
            operation === 'inspect' &&
            record.invocation.status === 'running' &&
            Date.parse(record.invocation.startPendingUntil ?? '') > Date.now()
        )
            return record.invocation
        const { handle } = record.invocation
        if (!handle) {
            const lease = record.invocation.startPendingUntil
            if (
                operation !== 'respond' &&
                strategy.inspectUnstarted &&
                ['unknown', 'running', 'cancelling'].includes(record.invocation.status) &&
                record.invocation.reportedOutcome === undefined &&
                (lease === undefined || Date.parse(lease) <= Date.now())
            ) {
                const observation = await strategy.inspectUnstarted(
                    {
                        target: structuredClone(record.invocation.request.target),
                        operationId: id,
                        cancellationRequested: !!record.invocation.control
                    },
                    {
                        invocationId: id,
                        scope: structuredClone(access.scope),
                        signal: AbortSignal.timeout(10_000),
                        capabilities: { has: (key) => access.capabilities.has(key) }
                    }
                )
                if (observation && observation.status !== 'unknown') {
                    if (
                        !['failed', 'cancelled'].includes(observation.status) ||
                        !observation.handle ||
                        observation.controlEvidence?.source !== 'provider' ||
                        observation.controlEvidence.state !== 'settled'
                    )
                        throw invocationError('InvalidRequest')
                    const checked = checkedControlObservation(
                        record.invocation,
                        {
                            status: observation.status,
                            handle: observation.handle,
                            error: observation.error,
                            controlEvidence: observation.controlEvidence
                        },
                        strategy,
                        record.providerSource.kind === 'builtin'
                    )
                    if (!invocationCanRelease({ ...record.invocation, ...checked }))
                        throw invocationError('InvalidRequest')
                    if (record.invocation.completionEvidence === 2)
                        record.invocation.reportedOutcome = observation.status === 'failed' ? 'failed' : 'cancelled'
                    // An intervening launch/checkpoint invalidates this admission proof; never merge it into a newer revision.
                    const saved = await this.save(record, checked, false, 'finish')
                    return (saved ?? (await this.store.read(id, access.scope))).invocation
                }
            }
            if (
                operation === 'inspect' &&
                record.invocation.status === 'running' &&
                Date.parse(record.invocation.startPendingUntil ?? '') <= Date.now()
            )
                return (
                    await this.updateLatest(
                        id,
                        access,
                        {
                            status: 'unknown',
                            error: invocationError('DispatchUnknown').message
                        },
                        record.invocation,
                        true
                    )
                ).invocation
            return record.invocation
        }
        const context = this.context(record, { ...access, signal: AbortSignal.timeout(10_000) })
        let observation: AgentRuntimeObservation
        if (record.invocation.control) {
            if (!strategy.capabilities.cancellation || !strategy.cancel) throw invocationError('Unsupported')
            const control = record.invocation.control
            if (Date.parse(control.deliveryUntil ?? '') > Date.now()) return record.invocation
            // A saved outcome needs exit reconciliation, not another cancellation of completed work.
            if (
                record.invocation.reportedOutcome ||
                (control.attempted && !strategy.capabilities.idempotentCancellation)
            ) {
                observation = await strategy.inspect(handle, context)
            } else {
                const token = randomUUID()
                const claimed = await this.save(
                    record,
                    {
                        status: 'cancelling',
                        control: {
                            ...control,
                            attempted: true,
                            deliveryToken: token,
                            deliveryUntil: new Date(Date.now() + 30_000).toISOString()
                        }
                    },
                    false
                )
                if (!claimed) return (await this.store.read(id, access.scope)).invocation
                try {
                    observation = await strategy.cancel(handle, context)
                } finally {
                    const latest = await this.store.read(id, access.scope)
                    if (latest?.invocation.control?.deliveryToken === token) {
                        await this.save(
                            latest,
                            {
                                status: latest.invocation.status,
                                control: {
                                    ...latest.invocation.control,
                                    deliveryUntil: undefined,
                                    deliveryToken: undefined
                                }
                            },
                            false
                        )
                    }
                }
            }
        } else if (record.invocation.hostResponse && !record.invocation.hostResponse.claimed) {
            const response = record.invocation.hostResponse
            if (!strategy.respond) throw invocationError('Unsupported')
            const task = await this.tasks?.find(access.scope, 'invocation', id)
            const reserve = () => this.saveHostResponse(record, { ...response, claimed: true })
            const claimed = task ? await this.tasks.admitContinuation(task.id, reserve) : await reserve()
            if (!claimed) return (await this.store.read(id, access.scope)).invocation
            observation = await strategy.respond(handle, response.interactionId, response.response, context)
        } else if (operation === 'respond') {
            if (!strategy.capabilities.interactions || !strategy.respond || !input) throw invocationError('Unsupported')
            if (record.invocation.status !== 'waiting' || record.invocation.interaction?.id !== input.interactionId) {
                throw invocationError('InteractionConflict')
            }
            // Claim the interaction before delivering a possibly side-effecting response.
            const target = await this.tasks?.find(access.scope, 'invocation', id)
            const reserve = () => this.save(record, { status: 'running', interaction: undefined })
            const claimed = target ? await this.tasks.admitContinuation(target.id, reserve) : await reserve()
            if (!claimed) return (await this.store.read(id, access.scope)).invocation
            observation = await strategy.respond(handle, input.interactionId, input.response, context)
        } else observation = await strategy.inspect(handle, context)
        return (await this.updateLatest(id, access, observation, record.invocation)).invocation
    }

    /** Confirm native graph cancellation at the exact revision proved by its interrupt and completed child. */
    async confirmCheckpointCancellation(record: StoredAgentInvocation): Promise<boolean> {
        const { invocation } = record
        if (!isBuiltinInlineGraph(record) || invocation.status !== 'cancelling' || invocation.control) return false
        const observation = nativeGraphCancellation(invocation.id, invocation.id, invocation.error)
        return Boolean(await this.save(record, observation, false, 'finish'))
    }

    /** Persist a host-routed interaction response with CAS so ambiguous delivery cannot be sent twice. */
    private async saveHostResponse(
        record: StoredAgentInvocation,
        hostResponse: NonNullable<AgentInvocation['hostResponse']>
    ) {
        const next = {
            ...record,
            invocation: {
                ...record.invocation,
                hostResponse,
                revision: record.invocation.revision + 1,
                updatedAt: new Date().toISOString()
            }
        }
        return (await this.store.replace(next, record.invocation.revision)) ? next : undefined
    }

    /** Resolve resumed task attempts to their original call scope without crossing tenant or organization boundaries. */
    async resolveIdentityScope(scope: Readonly<AgentInvocationScope>): Promise<AgentInvocationScope> {
        const task = await this.tasks?.execution(scope.parentExecutionId)
        if (!task) return { ...scope }
        if (task.tenantId !== scope.tenantId || task.organizationId !== (scope.organizationId ?? null))
            throw invocationError('NotFound')
        if (!task.attempts[0]) throw invocationError('InvalidScope')
        return { ...scope, parentExecutionId: task.attempts[0] }
    }

    /** Normalize call identity across task resumes while retaining the caller's authorization and capabilities. */
    private async stableAccess(access: AgentInvocationAccess): Promise<AgentInvocationAccess> {
        return { ...access, scope: await this.resolveIdentityScope(access.scope) }
    }

    /**
     * Give a strategy its trusted execution scope, saved outcome and generation-bound checkpoint callback.
     * Checkpoints capture the current revision at submission; polling uses the snapshot taken before adapter I/O.
     */
    private context(record: StoredAgentInvocation, access: AgentInvocationAccess): AgentRuntimeContext {
        return {
            invocationId: record.invocation.id,
            executionTarget: record.invocation.executionTarget,
            settlement: record.invocation.reportedOutcome
                ? {
                      status: record.invocation.reportedOutcome,
                      result: record.invocation.result,
                      error: record.invocation.error
                  }
                : undefined,
            scope: access.scope,
            // Keep task semantics available to adapters without exposing reply routing or sharing mutable state.
            ...(record.invocation.request.dispatch?.projectTask
                ? { projectTask: structuredClone(record.invocation.request.dispatch.projectTask) }
                : {}),
            signal: access.signal,
            capabilities: access.capabilities,
            ...(record.invocation.activity && this.activity ? { activity: this.activity(record.invocation) } : {}),
            checkpoint: async (observation) => {
                const current = await this.store.read(record.invocation.id, access.scope)
                if (!current) throw invocationError('NotFound')
                if (
                    !executionRuntimeTargetsEqual(current.invocation.executionTarget, record.invocation.executionTarget)
                )
                    throw invocationError('CallConflict')
                await this.updateLatest(record.invocation.id, access, observation, current.invocation)
            }
        }
    }

    /** Resolve the originally admitted provider source/version without falling back to a different installation. */
    private pinned(record: StoredAgentInvocation): IAgentRuntimeStrategy {
        const strategy = this.registry.getPinned(record.invocation.request.target.provider, record.providerSource)
        if (!strategy) throw invocationError('ProviderChanged')
        return strategy
    }

    /** Hide invocations whose complete captured scope differs from the authorized caller scope. */
    private assertScope(record: StoredAgentInvocation, scope: AgentInvocationScope) {
        if (canonical(record.invocation.scope) !== canonical(scope)) throw invocationError('NotFound')
    }

    /**
     * Validate an observation and merge it with CAS against the host snapshot used to obtain it.
     * Stale observations cannot replace a saved outcome; fresh corrections still require matching completion evidence.
     */
    private async updateLatest(
        id: string,
        access: AgentInvocationAccess,
        observation: AgentRuntimeObservation & Pick<Partial<AgentInvocation>, 'control'>,
        observed: Pick<AgentInvocation, 'executionTarget' | 'revision'>,
        finishStart = false,
        hostEvidence = false
    ) {
        // A successful provider result supersedes an earlier observation error even while exit proof
        // keeps its public status unknown. Previous diagnostics remain in the observation event history.
        if (observation.status === 'succeeded') observation = { ...observation, error: observation.error }
        for (let attempt = 0; attempt < 8; attempt++) {
            const latest = await this.store.read(id, access.scope)
            if (!latest) throw invocationError('NotFound')
            if (!executionRuntimeTargetsEqual(latest.invocation.executionTarget, observed.executionTarget))
                throw invocationError('CallConflict')
            if (invocationCanRelease(latest.invocation)) return latest
            if (latest.invocation.runnerTermination) return latest
            if (
                hostEvidence &&
                observation.controlEvidence?.source === 'native_graph' &&
                !isBuiltinInlineGraph(latest, observation.controlEvidence.executionId)
            )
                throw invocationError('CallConflict')
            const checked = hostEvidence
                ? observation
                : checkedControlObservation(
                      latest.invocation,
                      observation,
                      this.pinned(latest),
                      latest.providerSource.kind === 'builtin'
                  )
            // An older read may confirm the same saved outcome, but cannot correct it or
            // replace its contents. Conflicting outcomes require a fresh host snapshot.
            const staleOutcome =
                latest.invocation.reportedOutcome &&
                !latest.invocation.control &&
                latest.invocation.revision !== observed.revision
            if (
                latest.invocation.reportedOutcome &&
                !latest.invocation.control &&
                (!isAgentInvocationTerminal(observation.status) ||
                    (staleOutcome &&
                        (observation.status !== latest.invocation.reportedOutcome ||
                            !isAgentInvocationTerminal(checked.status))))
            )
                return latest
            // Competing unconfirmed inspections cannot replace a saved terminal result while cleanup
            // is pending. Matching exit evidence may resolve an earlier provisional outcome.
            if (
                latest.invocation.reportedOutcome &&
                isAgentInvocationTerminal(observation.status) &&
                observation.status !== latest.invocation.reportedOutcome &&
                !isAgentInvocationTerminal(checked.status)
            )
                return latest
            // A late progress event cannot undo an accepted cancellation request. An unknown observation
            // must remain visible so callers can report uncertainty without clearing the durable stop intent.
            const next: AgentRuntimeObservation & Pick<Partial<AgentInvocation>, 'control'> = staleOutcome
                ? {
                      status: checked.status,
                      controlEvidence: checked.controlEvidence,
                      result: latest.invocation.result
                  }
                : latest.invocation.control &&
                    checked.status !== 'unknown' &&
                    !isAgentInvocationTerminal(checked.status)
                  ? { ...observation, ...checked, status: 'cancelling' }
                  : { ...observation, ...checked }
            if (latest.invocation.reportedOutcome && !latest.invocation.control && !staleOutcome) {
                // Same-outcome reconciliation keeps durable output; explicit delivery recovery
                // can revise it. Fresh validated metadata/diagnostics remain useful during settlement.
                next.handle = checked.handle ?? latest.invocation.handle
                if (observation.status === latest.invocation.reportedOutcome || checked.result === undefined)
                    next.result = latest.invocation.result ?? checked.result
                if (observation.status !== latest.invocation.reportedOutcome) next.error = checked.error
            }
            if (latest.invocation.control && next.control) next.control = latest.invocation.control
            if (
                ['succeeded', 'failed', 'cancelled'].includes(observation.status) &&
                latest.invocation.completionEvidence === 2
            ) {
                if (
                    observation.status === 'succeeded' ||
                    observation.status === 'failed' ||
                    observation.status === 'cancelled'
                )
                    latest.invocation.reportedOutcome = isAgentInvocationTerminal(checked.status)
                        ? observation.status
                        : (latest.invocation.reportedOutcome ?? observation.status)
            }
            const saved = await this.save(latest, next, false, finishStart ? 'finish' : undefined)
            if (saved) return saved
        }
        throw invocationError('ConcurrentUpdate')
    }

    /**
     * Persist one revision while retaining host-owned identity/control fields and the first confirmed completion time.
     * A lost CAS returns no record for reconciliation, or rejects when the caller requires exclusive admission.
     */
    private async save(
        record: StoredAgentInvocation,
        observation: AgentRuntimeObservation & Pick<Partial<AgentInvocation>, 'control'>,
        requireClaim = true,
        startup?: 'begin' | 'finish'
    ) {
        if (observation.progress !== undefined) {
            const progress = agentRuntimeProgressSchema.safeParse(observation.progress)
            if (!progress.success) throw invocationError('InvalidRequest')
            observation = { ...observation, progress: progress.data }
        }
        if (observation.status === 'succeeded' && !observation.result) throw invocationError('MissingResult')
        const next: StoredAgentInvocation = {
            ...record,
            invocation: {
                ...record.invocation,
                ...structuredClone(observation),
                completedAt: record.invocation.completedAt,
                executionTarget: record.invocation.executionTarget,
                completionEvidence: record.invocation.completionEvidence,
                reportedOutcome: record.invocation.reportedOutcome,
                runnerTermination: record.invocation.runnerTermination,
                hostResponse:
                    record.invocation.hostResponse?.claimed &&
                    observation.interaction &&
                    observation.interaction.id !== record.invocation.hostResponse.interactionId
                        ? undefined
                        : record.invocation.hostResponse,
                startPendingUntil:
                    startup === 'begin'
                        ? new Date(Date.now() + 120_000).toISOString()
                        : startup === 'finish' || isAgentInvocationTerminal(observation.status)
                          ? undefined
                          : record.invocation.startPendingUntil,
                startPendingId:
                    startup === 'begin'
                        ? randomUUID()
                        : startup === 'finish' || isAgentInvocationTerminal(observation.status)
                          ? undefined
                          : record.invocation.startPendingId,
                revision: record.invocation.revision + 1,
                updatedAt: new Date().toISOString()
            }
        }
        if (!next.invocation.completedAt && invocationCanRelease(next.invocation))
            next.invocation.completedAt = next.invocation.updatedAt
        if (!(await this.store.replace(next, record.invocation.revision))) {
            if (requireClaim) throw invocationError('ConcurrentUpdate')
            return undefined
        }
        return next
    }
}

export function invocationError(code: AgentInvocationErrorCode) {
    return new AgentInvocationError(code)
}

function validateRequest(request: AgentInvocationRequest) {
    if (request.dispatch !== undefined) {
        const dispatch = agentInvocationDispatchContextSchema.safeParse(request.dispatch)
        if (!dispatch.success) throw invocationError('InvalidRequest')
        request.dispatch = dispatch.data
    }
    if (request.input?.delivery !== undefined && !agentOutputDeliverySchema.safeParse(request.input.delivery).success)
        throw invocationError('InvalidRequest')
    if (
        !request.callId?.trim() ||
        request.callId.length > 1024 ||
        !request.target?.bindingId ||
        !request.target.provider ||
        !request.target.reference ||
        !request.target.revision ||
        typeof request.input?.prompt !== 'string'
    )
        throw invocationError('InvalidRequest')
}

export function agentInvocationId(scope: AgentInvocationScope, callId: string) {
    const hash = createHash('sha256').update(canonical({ scope, callId })).digest('hex')
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

/** Compare serialized request data, independent of JSONB key order or driver object prototypes. */
export function sameInvocationData(a: unknown, b: unknown): boolean {
    return canonical(a) === canonical(b)
}

function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
    if (value && typeof value === 'object')
        return `{${Object.entries(value)
            .filter(([, item]) => item !== undefined)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
            .join(',')}}`
    return JSON.stringify(value)
}
