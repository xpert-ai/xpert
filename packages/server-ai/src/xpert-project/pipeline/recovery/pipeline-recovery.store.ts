// Recovery is an explicit human command. Immutable request/completion events preserve the
// original failure; a short lease fences slow validators and survives a lost HTTP response.
import { Injectable } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { DataSource, type EntityManager } from 'typeorm'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import type {
    ProjectPipelineCompletionReceipt,
    ProjectPipelineOperationAction,
    ProjectPipelineOperationReceipt
} from '@xpert-ai/contracts'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineAttentionEntity,
    ProjectPipelineDefinitionEntity,
    ProjectPipelineEventEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineOperationEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity
} from '../persistence/pipeline.entity'
import { pipelineIdentity } from '../persistence/pipeline-identity'
import { pipelineProjectionConflict } from '../projection/pipeline-projection.errors'
import { lockManagedProject, managedAudit } from '../runtime/pipeline-transaction'
import { ProjectPipelineCoordinatorService } from '../runtime/pipeline-coordinator.service'
import { ProjectPipelineOperationObserverService } from '../runtime/pipeline-operation-observer.service'
import { assertPipelineDispatchEnabled } from '../runtime/pipeline-dispatch-policy'
import { pipelineRunTimedOut } from '../runtime/pipeline-run-timeout'
import {
    recoveryEventId,
    recoveryRecordSchema,
    recoveryVersion,
    type PipelineRecoveryRecord
} from './pipeline-recovery-record'
import { pipelineRecoveryAccess } from '../runtime/pipeline-owner-loss'
import { capturePipelineHumanWaitSnapshot } from '../persistence/pipeline-human-wait-snapshot'

@Injectable()
export class ProjectPipelineRecoveryStore {
    constructor(
        private readonly db: DataSource,
        private readonly coordinator: ProjectPipelineCoordinatorService,
        private readonly observer: ProjectPipelineOperationObserverService
    ) {}

    async operation(c: ProjectPipelineContext, id: string, manager = this.db.manager) {
        return manager
            .getRepository(ProjectPipelineOperationEntity)
            .createQueryBuilder('operation')
            .addSelect('operation.assistantIntent')
            .where({ ...projectionScope(c), id })
            .getOneOrFail()
    }

    /** An accepted operation may have finished normally. Only a matching recovery event proves reconciliation. */
    async recoveredInterruption(c: ProjectPipelineContext, row: ProjectPipelineOperationEntity) {
        const requestId = recoveryEventId(c, row.id, 'reconcile-result')
        const event = await this.db.manager.findOneBy(ProjectPipelineEventEntity, {
            ...projectionScope(c),
            instanceId: row.instanceId,
            id: pipelineIdentity(c, 'recovery-completed', requestId),
            type: 'operation.recovered'
        })
        if (!event || event.payload.roundId !== row.roundId || event.payload.operationId !== row.id) return false
        const parsed = recoveryRecordSchema.safeParse(event.payload.recovery)
        if (!parsed.success) return false
        const { previousReceipt, mode, attempt, bindingDigest } = parsed.data
        return (
            mode === 'reconcile-result' &&
            attempt === row.attempt &&
            bindingDigest === recoveryVersion(row) &&
            previousReceipt.status === 'failed' &&
            ['ASSISTANT_OWNER_LOST', 'ASSISTANT_OWNER_LOST_UNCONFIRMED'].includes(previousReceipt.code)
        )
    }

    async current(c: ProjectPipelineContext, row: ProjectPipelineOperationEntity, manager = this.db.manager) {
        const scope = projectionScope(c)
        const instance = await manager.findOneByOrFail(ProjectPipelineInstanceEntity, { ...scope, id: row.instanceId })
        const run = await manager.findOneByOrFail(ProjectPipelineRunEntity, { ...scope, id: row.runId })
        const round = await manager.findOneByOrFail(ProjectPipelineRoundEntity, { ...scope, id: row.roundId })
        const node = await manager.findOneByOrFail(ProjectPipelineNodeEntity, { ...scope, id: row.nodeInstanceId })
        const latest = await manager.findOne(ProjectPipelineOperationEntity, {
            where: { ...scope, nodeInstanceId: node.id },
            order: { attempt: 'DESC' }
        })
        if (
            instance.authority !== 'platform' ||
            instance.currentRunId !== row.runId ||
            instance.currentRoundId !== row.roundId ||
            !['active', 'waiting'].includes(run.state) ||
            round.state !== 'active' ||
            node.disposition !== 'active' ||
            round.generation !== row.context.work.generation ||
            round.inputDigest !== row.context.work.inputDigest ||
            latest?.id !== row.id ||
            row.kind !== 'operation' ||
            row.state !== 'failed' ||
            row.receipt?.status !== 'failed' ||
            !row.terminalObservedAt ||
            row.cancelRequestedAt ||
            node.projection.state.lifecycle !== 'failed' ||
            node.projection.state.freshness !== 'current'
        )
            throw pipelineProjectionConflict('RECOVERY_STATE_CONFLICT')
        if (row.receipt.control && row.receipt.control.state !== 'settled')
            throw pipelineProjectionConflict('RECOVERY_EXECUTION_NOT_SETTLED')
        if (
            !run.bindingSnapshot?.limits ||
            pipelineRunTimedOut(run.createdAt, new Date(), run.bindingSnapshot.limits.runTimeoutMinutes)
        )
            throw pipelineProjectionConflict('RUN_TIME_LIMIT_EXCEEDED')
        const access = await pipelineRecoveryAccess(manager, c, row)
        if (access === 'unavailable') throw pipelineProjectionConflict('RECOVERY_EXECUTION_NOT_SETTLED')
        const definition = await manager.findOneByOrFail(ProjectPipelineDefinitionEntity, {
            ...scope,
            id: run.definitionId
        })
        if (definition.definition.executionAuthority !== 'platform')
            throw pipelineProjectionConflict('PLATFORM_AUTHORITY_REQUIRED')
        const spec = definition.definition.nodes.find((item) => item.key === node.nodeKey)
        if (spec?.kind !== 'work' || spec.operationRef !== row.handlerRef || spec.completionRef !== row.completionRef)
            throw pipelineProjectionConflict('RECOVERY_STATE_CONFLICT')
        return {
            instance,
            run,
            round,
            node,
            spec,
            canReplay: access === 'ready',
            canReviewIsolation: access === 'review_isolated'
        }
    }

    async request(
        c: ProjectPipelineContext,
        input: ProjectPipelineOperationAction,
        mode: PipelineRecoveryRecord['mode'],
        authorize: () => Promise<void>,
        authorizeAssistant: (row: ProjectPipelineOperationEntity) => Promise<void>,
        checkedClaim?: ProjectPipelineOperationEntity
    ) {
        return this.db.transaction(async (manager) => {
            await lockManagedProject(manager, c)
            await authorize()
            const row = await this.operation(c, input.operationId, manager)
            if (input.version !== recoveryVersion(row)) throw pipelineProjectionConflict('RECOVERY_STATE_CONFLICT')
            if (input.key !== mode) throw pipelineProjectionConflict('RECOVERY_STATE_CONFLICT')
            const id = recoveryEventId(c, row.id, mode)
            const completedId = pipelineIdentity(c, 'recovery-completed', id)
            if (await manager.existsBy(ProjectPipelineEventEntity, { ...projectionScope(c), id: completedId }))
                return null
            assertPipelineDispatchEnabled()
            const current = await this.current(c, row, manager)
            const assistant =
                current.run.bindingSnapshot?.executorBindings?.[current.spec.executorSlot]?.kind === 'assistant'
            if (mode === 'retry-isolated-once' && (!assistant || !current.canReviewIsolation || row.attempt >= 20))
                throw pipelineProjectionConflict('OPERATION_RETRY_UNSAFE')
            if (assistant) await authorizeAssistant(row)
            if (mode === 'retry-once' && !current.canReplay) throw pipelineProjectionConflict('OPERATION_RETRY_UNSAFE')
            const now = ((await manager.query('SELECT clock_timestamp() AS now')) as Array<{ now: Date }>)[0].now
            if (checkedClaim) {
                // Repeat all live checks under the project lock. Never write a retry grant
                // before the adapter has confirmed absence of accepted output under this lease.
                if (
                    mode !== 'retry-isolated-once' ||
                    !row.leaseOwner ||
                    row.id !== checkedClaim.id ||
                    row.leaseOwner !== checkedClaim.leaseOwner ||
                    row.leaseFence !== checkedClaim.leaseFence ||
                    !row.leaseExpiresAt ||
                    row.leaseExpiresAt <= now ||
                    recoveryVersion(checkedClaim) !== input.version
                )
                    throw pipelineProjectionConflict('OPERATION_LEASE_EXPIRED')
                row.leaseOwner = null
                row.leaseExpiresAt = null
                row.leaseFence += 1
                await manager.save(row)
            } else {
                if (row.leaseExpiresAt && row.leaseExpiresAt > now)
                    throw pipelineProjectionConflict('RECOVERY_IN_PROGRESS')
                if (mode === 'retry-isolated-once') return this.claim(manager, row, now)
            }
            const record = recoveryRecordSchema.parse({
                mode,
                actorId: c.actor.userId,
                bindingDigest: input.version,
                attempt: mode === 'reconcile-result' ? row.attempt : row.attempt + 1,
                previousReceipt: row.receipt,
                previousCompletion: row.completion,
                requestedAt: now.toISOString()
            })
            if (!(await manager.existsBy(ProjectPipelineEventEntity, { ...projectionScope(c), id })))
                await this.event(manager, c, row, id, 'operation.recovery_requested', record)
            if (mode !== 'reconcile-result') {
                current.node.projection = {
                    ...current.node.projection,
                    state: {
                        ...current.node.projection.state,
                        lifecycle: 'pending',
                        readiness: 'ready',
                        runtime: 'none'
                    }
                }
                await manager.save(current.node)
                await this.resolveAttention(manager, c, row)
                await this.coordinator.advanceWithinTransaction(manager, c, row.instanceId)
                await this.event(manager, c, row, completedId, 'operation.recovered', record)
                return null
            }
            return this.claim(manager, row, now)
        })
    }

    private async claim(manager: EntityManager, row: ProjectPipelineOperationEntity, now: Date) {
        row.leaseOwner = randomUUID()
        row.leaseFence += 1
        row.leaseExpiresAt = new Date(now.getTime() + 120_000)
        await manager.save(row)
        return row
    }

    async complete(
        c: ProjectPipelineContext,
        claim: ProjectPipelineOperationEntity,
        receipt: ProjectPipelineOperationReceipt,
        completion: ProjectPipelineCompletionReceipt,
        authorize: () => Promise<void>
    ) {
        return this.db.transaction(async (manager) => {
            await lockManagedProject(manager, c)
            await authorize()
            assertPipelineDispatchEnabled()
            const row = await this.operation(c, claim.id, manager)
            await this.current(c, row, manager)
            const now = ((await manager.query('SELECT clock_timestamp() AS now')) as Array<{ now: Date }>)[0].now
            if (
                row.leaseOwner !== claim.leaseOwner ||
                row.leaseFence !== claim.leaseFence ||
                !row.leaseExpiresAt ||
                row.leaseExpiresAt <= now ||
                recoveryVersion(row) !== recoveryVersion(claim)
            )
                throw pipelineProjectionConflict('OPERATION_LEASE_EXPIRED')
            const id = recoveryEventId(c, row.id, 'reconcile-result')
            const request = await manager.findOneByOrFail(ProjectPipelineEventEntity, { ...projectionScope(c), id })
            const record = recoveryRecordSchema.parse(request.payload.recovery)
            if (
                record.bindingDigest !== recoveryVersion(row) ||
                receipt.status !== 'succeeded' ||
                completion.status !== 'accepted'
            )
                throw pipelineProjectionConflict('RECOVERY_RESULT_INVALID')
            row.state = 'accepted'
            row.receipt = receipt
            row.completion = completion
            row.leaseOwner = null
            row.leaseExpiresAt = null
            row.leaseFence += 1
            await manager.save(row)
            await this.resolveAttention(manager, c, row)
            await this.event(
                manager,
                c,
                row,
                pipelineIdentity(c, 'recovery-completed', id),
                'operation.recovered',
                record
            )
            // Native execution and its terminal time remain unchanged. Only domain completion is reconciled.
            await this.observer.apply(manager, c, row)
        })
    }

    async release(c: ProjectPipelineContext, claim: ProjectPipelineOperationEntity) {
        await this.db.manager.update(
            ProjectPipelineOperationEntity,
            {
                ...projectionScope(c),
                id: claim.id,
                state: 'failed',
                leaseOwner: claim.leaseOwner,
                leaseFence: claim.leaseFence
            },
            { leaseOwner: null, leaseExpiresAt: null }
        )
    }
    private resolveAttention(manager: EntityManager, c: ProjectPipelineContext, row: ProjectPipelineOperationEntity) {
        return manager.update(
            ProjectPipelineAttentionEntity,
            { ...projectionScope(c), nodeInstanceId: row.nodeInstanceId, state: 'open' },
            { state: 'resolved' }
        )
    }
    private async event(
        manager: EntityManager,
        c: ProjectPipelineContext,
        row: ProjectPipelineOperationEntity,
        id: string,
        type: 'operation.recovery_requested' | 'operation.recovered',
        recovery: PipelineRecoveryRecord
    ) {
        const instance = await manager.findOneByOrFail(ProjectPipelineInstanceEntity, {
            ...projectionScope(c),
            id: row.instanceId
        })
        instance.revision += 1
        await manager.save(instance)
        await manager.insert(ProjectPipelineEventEntity, {
            ...managedAudit(c),
            id,
            instanceId: instance.id,
            revision: instance.revision,
            type,
            payload: {
                roundId: row.roundId,
                operationId: row.id,
                recovery,
                humanWaitSnapshot: await capturePipelineHumanWaitSnapshot(manager, c, instance.id)
            }
        })
    }
}
