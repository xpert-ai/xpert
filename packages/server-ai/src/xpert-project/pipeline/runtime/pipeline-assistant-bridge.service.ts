import { isProjectPipelineOutputRejection } from '@xpert-ai/plugin-sdk'
import { CommandBus } from '@nestjs/cqrs'
import { UserType, type ProjectPipelineConfiguration } from '@xpert-ai/contracts'
import { ProjectPipelineAppointmentsService, type AppointmentCatalogRead } from './pipeline-appointments.service'
import { runWithExecutionIdentity } from '@xpert-ai/server-core'
import { ResolveAssistantPrincipalCommand } from '../../../xpert/assistant-principal/resolve-assistant-principal.command'
import { Inject, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { z } from 'zod/v3'
import { projectPipelineAssistantInputSchema, type ProjectPipelineOperationReceipt } from '@xpert-ai/contracts'
import {
    AssistantTaskRuntimeCapability,
    RequestContext,
    XPERT_RUNTIME_CAPABILITIES_TOKEN,
    ProjectPipelineRuntimeAdapterRegistry,
    type RuntimeCapabilityRegistry,
    type ProjectPipelineContext,
    type AgentMiddlewareAssistantTaskResult
} from '@xpert-ai/plugin-sdk'
import { PublishedXpertAccessService } from '../../../xpert/published-access/index'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import { ProjectPipelineOperationEntity } from '../persistence/pipeline.entity'
import { pipelineDigest, pipelineIdentity } from '../persistence/pipeline-identity'
import { pipelineProjectionConflict } from '../projection/pipeline-projection.errors'
import { ProjectPipelineOperationStore, type PipelineOperationClaim } from './pipeline-operation.store'
import { lockManagedProject } from './pipeline-transaction'
import { pipelineAssistantIntentSchema } from './pipeline-assistant-intent.schema'
import { readPipelineModelBudgetDenial } from '../budget/pipeline-model-budget-denial'
import { inspectPipelineInterruption } from './pipeline-owner-loss'
import { assistantControl } from './pipeline-assistant-control'

/** Native Assistant Task owns execution and Invocation persistence. Pipeline owns only the governed intent and acceptance. */
@Injectable()
export class ProjectPipelineAssistantBridgeService {
    constructor(
        @InjectRepository(ProjectPipelineOperationEntity)
        private readonly operations: Repository<ProjectPipelineOperationEntity>,
        private readonly access: XpertProjectAccessService,
        private readonly published: PublishedXpertAccessService,
        private readonly store: ProjectPipelineOperationStore,
        private readonly adapters: ProjectPipelineRuntimeAdapterRegistry,
        @Inject(XPERT_RUNTIME_CAPABILITIES_TOKEN) private readonly capabilities: RuntimeCapabilityRegistry,
        private readonly commands: CommandBus,
        private readonly appointments: ProjectPipelineAppointmentsService
    ) {}

    eligible(context: ProjectPipelineContext, config: ProjectPipelineConfiguration, read?: AppointmentCatalogRead) {
        return this.appointments.eligible(context, config, read)
    }

    async checkConfiguration(context: ProjectPipelineContext, config: ProjectPipelineConfiguration) {
        await this.appointments.assertCurrent(context, config)
        const seen = new Set<string>()
        for (const executor of Object.values(config.binding.executorBindings ?? {})) {
            if (executor.kind !== 'assistant') continue
            if (!executor.selectionKey) throw pipelineProjectionConflict('ASSISTANT_APPOINTMENT_UNAVAILABLE')
            if (!seen.has(executor.selectionKey)) await this.resolve(context, executor.selectionKey)
            seen.add(executor.selectionKey)
        }
    }

    checkOperation(context: ProjectPipelineContext, operation: ProjectPipelineOperationEntity, xpertId?: string) {
        return this.appointments.assertOperation(context, operation, xpertId)
    }

    checkRetry(context: ProjectPipelineContext, operation: ProjectPipelineOperationEntity) {
        return this.appointments.assertOperation(context, operation, undefined, true)
    }

    async resolve(context: ProjectPipelineContext, selectionKey: string) {
        const { target } = await this.resolveAuthorizedAssistant(context, selectionKey)
        return target
    }

    async candidate(context: ProjectPipelineContext, selectionKey: string) {
        // Project the name and version from the same authorized publication, even during a concurrent publish.
        const { target, name } = await this.resolveAuthorizedAssistant(context, selectionKey)
        return { id: target.xpertId, name, publishedVersion: target.publishedVersion }
    }

    private async resolveAuthorizedAssistant(context: ProjectPipelineContext, selectionKey: string) {
        // Queue processing restores this actor. An explicit capability actor cannot override a different credential audience.
        if (
            RequestContext.currentUserId() !== context.actor.userId ||
            RequestContext.currentTenantId() !== context.actor.tenantId ||
            (RequestContext.getOrganizationId() ?? null) !== (context.actor.organizationId ?? null)
        )
            throw pipelineProjectionConflict('EXECUTOR_ACTOR_CONTEXT_MISMATCH')
        const xpertId = z.string().uuid().parse(selectionKey)
        await this.access.assertCanUseXpert(context.projectId, xpertId, {
            tenantId: context.actor.tenantId,
            organizationId: context.actor.organizationId,
            userId: context.actor.userId
        })
        const assistant = await this.published.getPublishedXpertInTenant(xpertId)
        if (
            assistant.tenantId !== context.actor.tenantId ||
            assistant.organizationId !== context.actor.organizationId ||
            !assistant.workspaceId
        )
            throw pipelineProjectionConflict('EXECUTOR_SCOPE_MISMATCH')
        return {
            target: {
                userId:
                    RequestContext.currentUser()?.type === UserType.COMMUNICATION
                        ? assistant.userId
                        : context.actor.userId,
                xpertId: assistant.id,
                workspaceId: assistant.workspaceId,
                publishedVersion: assistant.version || assistant.id
            },
            name: assistant.title || assistant.name || assistant.id
        }
    }

    async observe(
        context: ProjectPipelineContext,
        claim: PipelineOperationClaim,
        workerId: string,
        selectionKey: string | null
    ): Promise<ProjectPipelineOperationReceipt> {
        const operation = claim.operation,
            scope = projectionScope(context)
        const row = await this.operations
            .createQueryBuilder('operation')
            .addSelect('operation.assistantIntent')
            .where({ ...scope, id: operation.id })
            .getOneOrFail()
        let intent = row.assistantIntent ? pipelineAssistantIntentSchema.parse(row.assistantIntent) : null
        // Older workers left preparation failures unknown. No launch can precede this durable marker.
        // Settle the original attempt before allowing the normal, separately authorized technical retry.
        if (claim.mode === 'inspect' && !row.dispatchStartedAt)
            return { status: 'failed', receiptKey: operation.id, code: 'ASSISTANT_PREPARATION_INCOMPLETE' }
        if (!selectionKey) throw pipelineProjectionConflict('ASSISTANT_APPOINTMENT_UNAVAILABLE')
        if (claim.mode === 'execute') await this.checkOperation(context, operation, selectionKey)
        const target = await this.resolve(context, selectionKey)
        const adapter = this.adapters.resolve('assistant_operation', operation.handlerRef, context.actor)
        if (claim.mode === 'execute') {
            if (!intent) {
                const executor = {
                    ...target,
                    executionId: operation.id,
                    conversationId: pipelineIdentity(context, 'assistant-conversation', operation.id)
                }
                const input = projectPipelineAssistantInputSchema.parse(
                    await adapter.prepare({ ...operation.context, executor })
                )
                const proposed = pipelineAssistantIntentSchema.parse({ ...executor, input })
                intent = await this.operations.manager.transaction(async (manager) => {
                    await lockManagedProject(manager, context)
                    const current = await manager
                        .getRepository(ProjectPipelineOperationEntity)
                        .createQueryBuilder('operation')
                        .addSelect('operation.assistantIntent')
                        .where({ ...scope, id: operation.id })
                        .getOneOrFail()
                    // A slow read-only adapter cannot write intent after its dispatch lease expires.
                    const now = ((await manager.query('SELECT clock_timestamp() AS now')) as Array<{ now: Date }>)[0]
                        .now
                    if (
                        current.leaseOwner !== workerId ||
                        current.leaseFence !== claim.fence ||
                        current.state !== 'dispatching' ||
                        !current.leaseExpiresAt ||
                        current.leaseExpiresAt <= now
                    )
                        throw pipelineProjectionConflict('OPERATION_LEASE_EXPIRED')
                    if (current.assistantIntent && pipelineDigest(current.assistantIntent) !== pipelineDigest(proposed))
                        throw pipelineProjectionConflict('OPERATION_INPUT_IMMUTABLE')
                    current.assistantIntent = proposed
                    await manager.save(current)
                    return proposed
                })
            }
        }
        if (!intent) return { status: 'unknown', receiptKey: operation.id }
        if (
            claim.mode === 'execute' &&
            (intent.xpertId !== target.xpertId ||
                intent.workspaceId !== target.workspaceId ||
                (intent.userId && intent.userId !== target.userId) ||
                intent.publishedVersion !== target.publishedVersion)
        )
            throw pipelineProjectionConflict('EXECUTOR_VERSION_CHANGED')
        const api = this.capabilities.require(AssistantTaskRuntimeCapability)
        if (!api.getTaskStatus) throw pipelineProjectionConflict('EXECUTOR_INSPECTION_UNAVAILABLE')
        let native: AgentMiddlewareAssistantTaskResult | null
        if (claim.mode === 'execute') {
            await this.checkOperation(context, operation, intent.xpertId)
            if (!(await this.store.beginDispatch(context, operation.id, workerId, claim.fence)))
                return { status: 'unknown', receiptKey: operation.id }
            native = await this.withExecutor(context, intent, () =>
                api.startTask({
                    ...intent.input,
                    prompt: intent.input.prompt,
                    xpertId: intent.xpertId,
                    projectId: context.projectId,
                    executionId: intent.executionId,
                    conversationId: intent.conversationId,
                    clientMessageId: operation.id,
                    expectedPublishedVersion: intent.publishedVersion
                })
            )
        } else
            native = await this.withExecutor(context, intent, () =>
                api.getTaskStatus({
                    xpertId: intent.xpertId,
                    executionId: intent.executionId,
                    conversationId: intent.conversationId,
                    clientMessageId: operation.id
                })
            )
        if (!native) return { status: 'unknown', receiptKey: operation.id }
        const control = assistantControl(native, intent.executionId)
        if (
            (native.executionId && native.executionId !== intent.executionId && control.source !== 'platform') ||
            (native.conversationId && native.conversationId !== intent.conversationId) ||
            (native.executorXpertId && native.executorXpertId !== intent.xpertId) ||
            (native.executorPublishedVersion && native.executorPublishedVersion !== intent.publishedVersion)
        )
            throw pipelineProjectionConflict('EXECUTOR_RECEIPT_IDENTITY_CHANGED')
        const execution = {
            kind: 'assistant_task' as const,
            executionId: intent.executionId,
            conversationId: intent.conversationId,
            xpertId: intent.xpertId,
            publishedVersion: intent.publishedVersion,
            status: native.status === 'interrupted' ? ('waiting' as const) : native.status
        }
        if (control.state !== 'settled')
            return {
                status:
                    native.status === 'unknown' ||
                    (control.state === 'unknown' && ['succeeded', 'failed'].includes(native.status))
                        ? 'unknown'
                        : 'pending',
                receiptKey: operation.id,
                control,
                execution: { ...execution, status: native.status === 'interrupted' ? 'waiting' : 'running' }
            }
        if (
            control.source === 'platform' &&
            control.desired === 'terminated' &&
            !['succeeded', 'failed'].includes(native.status)
        ) {
            if (native.status === 'interrupted' && !operation.cancelRequestedAt) {
                const interruption = await inspectPipelineInterruption(
                    this.operations.manager,
                    context,
                    control,
                    intent.conversationId
                )
                if (interruption === 'observing')
                    return {
                        status: 'pending',
                        code: 'ASSISTANT_OWNER_LOST_PENDING',
                        receiptKey: operation.id,
                        control,
                        execution
                    }
                if (interruption !== 'stopped')
                    return {
                        status: 'failed',
                        code: interruption === 'failed' ? 'ASSISTANT_OWNER_LOST' : 'ASSISTANT_OWNER_LOST_UNCONFIRMED',
                        receiptKey: operation.id,
                        control,
                        execution: { ...execution, status: 'failed' }
                    }
            }
            return {
                status: 'cancelled',
                receiptKey: operation.id,
                control,
                execution: { ...execution, status: 'cancelled' }
            }
        }
        if (native.status === 'failed')
            return {
                control,
                status: 'failed',
                receiptKey: operation.id,
                code:
                    (await readPipelineModelBudgetDenial(this.operations.manager, context, operation.id)) ??
                    'ASSISTANT_EXECUTION_FAILED',
                execution
            }
        if (native.status === 'unknown') return { status: 'unknown', receiptKey: operation.id, execution }
        if (native.status !== 'succeeded') return { status: 'pending', receiptKey: operation.id, execution }
        try {
            await this.checkOperation(context, operation, intent.xpertId)
            // Output access uses the persisted executor, as status reads do; the run owner can be another principal.
            const outputs = await this.withExecutor(context, intent, () =>
                adapter.collect({
                    ...operation.context,
                    actor: { ...operation.context.actor, userId: RequestContext.currentUserId() },
                    executor: {
                        userId: intent.userId,
                        xpertId: intent.xpertId,
                        workspaceId: intent.workspaceId,
                        publishedVersion: intent.publishedVersion,
                        executionId: intent.executionId,
                        conversationId: intent.conversationId
                    }
                })
            )
            if (outputs === null)
                return {
                    status: 'failed',
                    code: 'ASSISTANT_OUTPUT_NOT_SUBMITTED',
                    receiptKey: operation.id,
                    control,
                    execution
                }
            return { status: 'succeeded', receiptKey: operation.id, control, execution, outputs }
        } catch (error) {
            if (isProjectPipelineOutputRejection(error))
                return { status: 'failed', code: error.code, receiptKey: operation.id, control, execution }
            return {
                status: 'unknown',
                code: 'ASSISTANT_OUTPUT_COLLECTION_UNAVAILABLE',
                receiptKey: operation.id,
                control,
                execution
            }
        }
    }

    async cancel(
        context: ProjectPipelineContext,
        claim: PipelineOperationClaim,
        workerId: string,
        selectionKey: string | null
    ): Promise<ProjectPipelineOperationReceipt> {
        if (!selectionKey) throw pipelineProjectionConflict('ASSISTANT_APPOINTMENT_UNAVAILABLE')
        await this.resolve(context, selectionKey)
        const row = await this.operations
            .createQueryBuilder('operation')
            .addSelect('operation.assistantIntent')
            .where({ ...projectionScope(context), id: claim.operation.id })
            .getOneOrFail()
        if (!row.assistantIntent) return { status: 'unknown', receiptKey: row.id }
        const intent = pipelineAssistantIntentSchema.parse(row.assistantIntent)
        const api = this.capabilities.require(AssistantTaskRuntimeCapability)
        if (!(await this.store.beginCancel(context, row.id, workerId, claim.fence)))
            return { status: 'unknown', receiptKey: row.id }
        if (!api.cancelTask) return this.observe(context, { ...claim, mode: 'inspect' }, workerId, selectionKey)
        await this.withExecutor(context, intent, () =>
            api.cancelTask({
                xpertId: intent.xpertId,
                executionId: intent.executionId,
                conversationId: intent.conversationId,
                clientMessageId: row.id
            })
        )
        // Request acknowledgement is not completion. Inspect the original task without dispatching again.
        return this.observe(context, { ...claim, mode: 'inspect' }, workerId, selectionKey)
    }
    private async withExecutor<T>(
        context: ProjectPipelineContext,
        intent: { userId?: string; xpertId?: string },
        work: () => Promise<T>
    ): Promise<T> {
        if (!intent.userId || RequestContext.currentUser()?.type !== UserType.COMMUNICATION) return work()
        if (!intent.xpertId) throw pipelineProjectionConflict('EXECUTOR_SCOPE_MISMATCH')
        const identity = await this.commands.execute(
            new ResolveAssistantPrincipalCommand({
                ...context.actor,
                userId: intent.userId,
                assistantId: intent.xpertId,
                projectId: context.projectId
            })
        )
        if (!identity) throw pipelineProjectionConflict('EXECUTOR_SCOPE_MISMATCH')
        return runWithExecutionIdentity(identity, work)
    }
}
