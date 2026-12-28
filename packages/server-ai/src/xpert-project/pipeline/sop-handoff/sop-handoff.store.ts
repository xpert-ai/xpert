import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import { Repository } from 'typeorm'
import {
    canTransitionSopHandoffStatus,
    sopHandoffEnvelopeSchema,
    sopHandoffEventSchema,
    sopHandoffExecutionReceiptSchema,
    transitionSopHandoffStatus,
    type SopHandoffEnvelope,
    type SopHandoffEvent,
    type SopHandoffExecutionReceipt,
    type SopHandoffStatus
} from '@xpert-ai/contracts'
import type {
    ProjectPipelineContext,
    ProjectPipelineHandoffPersistencePort,
    ProjectPipelineOperationContext
} from '@xpert-ai/plugin-sdk'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import { pipelineProjectionConflict } from '../projection/pipeline-projection.errors'
import { ProjectPipelineSopHandoffEntity } from '../persistence/pipeline.entity'

/**
 * Invariants: this store owns the platform envelope and receipt only. Plugin business facts remain behind the
 * provider boundary. Idempotency is scoped to the Pipeline work item and every lifecycle change is append-only.
 */
@Injectable()
export class ProjectPipelineSopHandoffStore implements ProjectPipelineHandoffPersistencePort {
    constructor(
        @InjectRepository(ProjectPipelineSopHandoffEntity)
        private readonly handoffs: Repository<ProjectPipelineSopHandoffEntity>
    ) {}

    async create(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope) {
        const parsed = sopHandoffEnvelopeSchema.parse(envelope)
        this.assertContext(context, parsed)
        return this.handoffs.manager.transaction(async (manager) => {
            const scope = projectionScope(context)
            const existing = await manager.findOne(ProjectPipelineSopHandoffEntity, {
                where: { ...scope, idempotencyKey: parsed.idempotencyKey }
            })
            if (existing) {
                const saved = this.parse(existing)
                if (digest(saved.envelope) !== digest(parsed))
                    throw pipelineProjectionConflict('HANDOFF_INPUT_CONFLICT')
                return { envelope: saved.envelope, created: false }
            }
            const row = manager.create(ProjectPipelineSopHandoffEntity, {
                id: parsed.handoffId,
                projectId: context.projectId,
                tenantId: context.actor.tenantId,
                organizationId: context.actor.organizationId ?? null,
                createdById: context.actor.userId,
                instanceId: context.work.instanceId,
                runId: context.work.runId,
                roundId: context.work.roundId,
                nodeInstanceId: context.work.nodeInstanceId,
                idempotencyKey: parsed.idempotencyKey,
                status: parsed.status,
                sequence: 0,
                envelope: parsed,
                receipt: null,
                events: []
            })
            await manager.save(row)
            return { envelope: parsed, created: true }
        })
    }

    async read(context: ProjectPipelineOperationContext, handoffId: string) {
        const row = await this.handoffs.findOne({ where: { ...projectionScope(context), id: handoffId } })
        return row ? this.parse(row) : null
    }

    /** Reads the newest handoff owned by a visible Pipeline node for the UI. */
    async readForNode(
        context: ProjectPipelineContext,
        input: { instanceId: string; roundId: string; nodeInstanceId: string }
    ) {
        const row = await this.handoffs.findOne({
            where: {
                ...projectionScope(context),
                instanceId: input.instanceId,
                roundId: input.roundId,
                nodeInstanceId: input.nodeInstanceId
            },
            order: { createdAt: 'DESC' }
        })
        return row ? this.parse(row) : null
    }

    async record(
        context: ProjectPipelineOperationContext,
        envelope: SopHandoffEnvelope,
        receipt: SopHandoffExecutionReceipt
    ) {
        const parsedEnvelope = sopHandoffEnvelopeSchema.parse(envelope)
        const parsedReceipt = sopHandoffExecutionReceiptSchema.parse(receipt)
        this.assertContext(context, parsedEnvelope)
        if (parsedReceipt.handoffId !== parsedEnvelope.handoffId)
            throw pipelineProjectionConflict('HANDOFF_RECEIPT_IDENTITY_CHANGED')
        return this.handoffs.manager.transaction(async (manager) => {
            const row = await manager.findOneOrFail(ProjectPipelineSopHandoffEntity, {
                where: { ...projectionScope(context), id: parsedEnvelope.handoffId },
                lock: { mode: 'pessimistic_write' }
            })
            const saved = this.parse(row)
            const target = receiptStatus(parsedReceipt.status)
            if (digest(saved.envelope) !== digest(parsedEnvelope))
                throw pipelineProjectionConflict('HANDOFF_ENVELOPE_VERSION_CONFLICT')
            if (saved.receipt && digest(saved.receipt) === digest(parsedReceipt))
                return { envelope: saved.envelope, events: saved.events }
            if (saved.envelope.status === target) {
                // An accepted/blocked/failed observation may carry a newer receipt while the
                // lifecycle itself has not advanced. Keep the latest authoritative receipt,
                // while terminal states remain immutable below.
                if (['completed', 'rejected', 'cancelled', 'expired'].includes(target))
                    throw pipelineProjectionConflict('HANDOFF_RECEIPT_IMMUTABLE')
                row.receipt = parsedReceipt
                await manager.save(row)
                return { envelope: saved.envelope, events: saved.events }
            }
            if (['completed', 'rejected', 'cancelled', 'expired'].includes(saved.envelope.status))
                throw pipelineProjectionConflict('HANDOFF_RECEIPT_IMMUTABLE')

            const events = [...saved.events]
            let next = saved.envelope
            for (const status of lifecyclePath(next.status, target)) {
                const previous = next
                next = transitionSopHandoffStatus(previous, status, { now: parsedReceipt.occurredAt })
                events.push(this.statusEvent(next, previous, status, parsedReceipt.receiptId, events.length + 1))
            }
            if (next.status !== target) throw pipelineProjectionConflict('HANDOFF_LIFECYCLE_CONFLICT')
            row.status = next.status
            row.sequence = events.length
            row.envelope = next
            row.receipt = parsedReceipt
            row.events = events
            await manager.save(row)
            return { envelope: next, events }
        })
    }

    private parse(row: ProjectPipelineSopHandoffEntity) {
        return {
            envelope: sopHandoffEnvelopeSchema.parse(row.envelope),
            receipt: row.receipt ? sopHandoffExecutionReceiptSchema.parse(row.receipt) : null,
            events: row.events.map((event) => sopHandoffEventSchema.parse(event))
        }
    }

    private assertContext(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope) {
        if (
            envelope.idempotencyKey !== context.idempotencyKey ||
            envelope.scope.tenantId !== context.actor.tenantId ||
            (envelope.scope.organizationId !== undefined &&
                envelope.scope.organizationId !== (context.actor.organizationId ?? undefined)) ||
            (envelope.scope.projectId !== undefined && envelope.scope.projectId !== context.projectId)
        )
            throw pipelineProjectionConflict('HANDOFF_SCOPE_CONFLICT')
    }

    private statusEvent(
        envelope: SopHandoffEnvelope,
        previous: SopHandoffEnvelope,
        to: SopHandoffStatus,
        receiptId: string,
        sequence: number
    ): SopHandoffEvent {
        return sopHandoffEventSchema.parse({
            schemaVersion: 1,
            kind: 'status_changed',
            eventId: randomUUID(),
            handoffId: envelope.handoffId,
            correlationId: envelope.correlationId,
            sequence,
            from: previous.status,
            to,
            occurredAt: envelope.updatedAt,
            receiptId
        })
    }
}

function digest(value: object): string {
    return JSON.stringify(normalize(value))
}

function normalize(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(normalize)
    if (value !== null && typeof value === 'object') {
        const sorted: { [key: string]: unknown } = {}
        for (const [key, entry] of Object.entries(value)) sorted[key] = normalize(entry)
        return Object.fromEntries(Object.entries(sorted).sort(([left], [right]) => left.localeCompare(right)))
    }
    return value
}

function receiptStatus(status: SopHandoffExecutionReceipt['status']): SopHandoffStatus {
    return status === 'accepted' || status === 'completed' ? status : status
}

function lifecyclePath(from: SopHandoffStatus, target: SopHandoffStatus): SopHandoffStatus[] {
    if (from === target) return []
    if (target === 'accepted' && from === 'requested') return ['dispatched', 'accepted']
    if (target === 'completed' && from === 'requested') return ['dispatched', 'accepted', 'in_progress', 'completed']
    if (target === 'completed' && from === 'dispatched') return ['accepted', 'in_progress', 'completed']
    if (target === 'completed' && from === 'accepted') return ['in_progress', 'completed']
    if (target === 'in_progress' && from === 'requested') return ['dispatched', 'accepted', 'in_progress']
    if (['failed', 'blocked', 'rejected', 'cancelled', 'expired'].includes(target) && from === 'requested')
        return ['dispatched', target]
    if (!canTransitionSopHandoffStatus(from, target)) throw pipelineProjectionConflict('HANDOFF_LIFECYCLE_CONFLICT')
    return [target]
}
