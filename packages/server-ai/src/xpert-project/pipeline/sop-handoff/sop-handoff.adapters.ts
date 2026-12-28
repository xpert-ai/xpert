import { Injectable } from '@nestjs/common'
import {
    sopHandoffEnvelopeSchema,
    sopHandoffExecutionReceiptSchema,
    type SopHandoffEnvelope,
    type SopHandoffExecutionReceipt
} from '@xpert-ai/contracts'
import {
    ProjectPipelineRuntimeAdapterProvider,
    type ProjectPipelineHandoffCreateAdapter,
    type ProjectPipelineHandoffDispatchAdapter,
    type ProjectPipelineHandoffReceiptAdapter,
    type ProjectPipelineOperationContext,
    type ProjectPipelineOperationReceipt,
    SopHandoffProviderRegistry
} from '@xpert-ai/plugin-sdk'
import { ProjectPipelineSopHandoffStore } from './sop-handoff.store'
import { pipelineProjectionConflict } from '../projection/pipeline-projection.errors'

export const PROJECT_PIPELINE_SOP_HANDOFF_CREATE = 'platform.sop-handoff.create@1'
export const PROJECT_PIPELINE_SOP_HANDOFF_DISPATCH = 'platform.sop-handoff.dispatch@1'
export const PROJECT_PIPELINE_SOP_HANDOFF_RECEIPT = 'platform.sop-handoff.receipt@1'
export const PROJECT_PIPELINE_SOP_HANDOFF_OPERATION = 'platform.sop-handoff.operation@1'

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('handoff_create', PROJECT_PIPELINE_SOP_HANDOFF_CREATE)
export class ProjectPipelineSopHandoffCreateAdapter implements ProjectPipelineHandoffCreateAdapter {
    readonly kind = 'handoff_create' as const
    readonly ref = PROJECT_PIPELINE_SOP_HANDOFF_CREATE

    constructor(private readonly store: ProjectPipelineSopHandoffStore) {}

    async create(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope) {
        return (await this.store.create(context, envelope)).envelope
    }
}

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('handoff_dispatch', PROJECT_PIPELINE_SOP_HANDOFF_DISPATCH)
export class ProjectPipelineSopHandoffDispatchAdapter implements ProjectPipelineHandoffDispatchAdapter {
    readonly kind = 'handoff_dispatch' as const
    readonly ref = PROJECT_PIPELINE_SOP_HANDOFF_DISPATCH

    constructor(
        private readonly store: ProjectPipelineSopHandoffStore,
        private readonly providers: SopHandoffProviderRegistry
    ) {}

    async dispatch(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope) {
        const accepted = await this.accept(context, envelope)
        if (accepted.status !== 'accepted') return accepted
        const current = await this.store.read(context, envelope.handoffId)
        if (!current) throw pipelineProjectionConflict('HANDOFF_NOT_FOUND')
        return this.execute(context, current.envelope)
    }

    /** Claims the handoff at the target provider and persists only the acceptance observation. */
    async accept(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope) {
        const saved = await this.store.read(context, envelope.handoffId)
        if (!saved) throw pipelineProjectionConflict('HANDOFF_NOT_FOUND')
        if (saved.receipt && ['accepted', 'completed'].includes(saved.receipt.status)) return saved.receipt
        const provider = this.providers.resolve(saved.envelope.target.capabilityRef, context.actor.organizationId)
        const providerContext = {
            envelope: saved.envelope,
            idempotencyKey: saved.envelope.idempotencyKey,
            actor: context.actor
        }
        const accepted = sopHandoffExecutionReceiptSchema.parse(await provider.accept(providerContext))
        await this.store.record(context, saved.envelope, accepted)
        return accepted
    }

    /** Executes an already accepted handoff and persists the target's terminal or blocking receipt. */
    async execute(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope) {
        const saved = await this.store.read(context, envelope.handoffId)
        if (!saved) throw pipelineProjectionConflict('HANDOFF_NOT_FOUND')
        if (saved.receipt?.status === 'completed') return saved.receipt
        if (saved.envelope.status !== 'accepted') throw pipelineProjectionConflict('HANDOFF_NOT_ACCEPTED')
        const provider = this.providers.resolve(saved.envelope.target.capabilityRef, context.actor.organizationId)
        const receipt = sopHandoffExecutionReceiptSchema.parse(
            await provider.execute({
                envelope: saved.envelope,
                idempotencyKey: saved.envelope.idempotencyKey,
                actor: context.actor
            })
        )
        await this.store.record(context, saved.envelope, receipt)
        return receipt
    }

    async inspect(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope, receiptId?: string) {
        const saved = await this.store.read(context, envelope.handoffId)
        if (!saved) throw pipelineProjectionConflict('HANDOFF_NOT_FOUND')
        const provider = this.providers.resolve(saved.envelope.target.capabilityRef, context.actor.organizationId)
        const receipt = await provider.inspect(
            { envelope: saved.envelope, idempotencyKey: saved.envelope.idempotencyKey, actor: context.actor },
            receiptId ?? saved.receipt?.receiptId
        )
        return receipt ? sopHandoffExecutionReceiptSchema.parse(receipt) : null
    }

    async cancel(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope) {
        const saved = await this.store.read(context, envelope.handoffId)
        if (!saved) throw pipelineProjectionConflict('HANDOFF_NOT_FOUND')
        const provider = this.providers.resolve(saved.envelope.target.capabilityRef, context.actor.organizationId)
        if (!provider.cancel) throw pipelineProjectionConflict('HANDOFF_CANCEL_UNSUPPORTED')
        return sopHandoffExecutionReceiptSchema.parse(
            await provider.cancel({
                envelope: saved.envelope,
                idempotencyKey: saved.envelope.idempotencyKey,
                actor: context.actor
            })
        )
    }
}

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('handoff_receipt', PROJECT_PIPELINE_SOP_HANDOFF_RECEIPT)
export class ProjectPipelineSopHandoffReceiptAdapter implements ProjectPipelineHandoffReceiptAdapter {
    readonly kind = 'handoff_receipt' as const
    readonly ref = PROJECT_PIPELINE_SOP_HANDOFF_RECEIPT

    constructor(private readonly store: ProjectPipelineSopHandoffStore) {}

    async record(
        context: ProjectPipelineOperationContext,
        envelope: SopHandoffEnvelope,
        receipt: SopHandoffExecutionReceipt
    ) {
        return (await this.store.record(context, envelope, receipt)).envelope
    }
}

/** Minimal operation bridge. Pipeline remains the scheduler while the handoff store owns receipt truth. */
@Injectable()
@ProjectPipelineRuntimeAdapterProvider('operation', PROJECT_PIPELINE_SOP_HANDOFF_OPERATION)
export class ProjectPipelineSopHandoffOperationAdapter {
    readonly kind = 'operation' as const
    readonly ref = PROJECT_PIPELINE_SOP_HANDOFF_OPERATION

    constructor(
        private readonly createAdapter: ProjectPipelineSopHandoffCreateAdapter,
        private readonly dispatchAdapter: ProjectPipelineSopHandoffDispatchAdapter,
        private readonly receiptAdapter: ProjectPipelineSopHandoffReceiptAdapter,
        private readonly store: ProjectPipelineSopHandoffStore
    ) {}

    async execute(context: ProjectPipelineOperationContext): Promise<ProjectPipelineOperationReceipt> {
        const envelope = this.input(context)
        const created = await this.createAdapter.create(context, envelope)
        const existing = await this.store.read(context, created.handoffId)
        if (!existing) throw pipelineProjectionConflict('HANDOFF_NOT_FOUND')
        if (existing.receipt) return operationReceipt(existing.receipt, created.handoffId)
        const receipt = await this.dispatchAdapter.dispatch(context, created)
        const saved = await this.store.read(context, created.handoffId)
        if (!saved) throw pipelineProjectionConflict('HANDOFF_NOT_FOUND')
        await this.receiptAdapter.record(context, saved.envelope, receipt)
        return operationReceipt(receipt, created.handoffId)
    }

    async inspect(
        context: ProjectPipelineOperationContext,
        receiptKey?: string
    ): Promise<ProjectPipelineOperationReceipt> {
        const envelope = this.input(context)
        const saved = await this.store.read(context, envelope.handoffId)
        if (!saved) throw pipelineProjectionConflict('HANDOFF_NOT_FOUND')
        const receipt = await this.dispatchAdapter.inspect(context, saved.envelope, receiptKey)
        if (!receipt) return { status: 'pending', receiptKey: envelope.handoffId, code: 'SOP_HANDOFF_PENDING' }
        await this.receiptAdapter.record(context, saved.envelope, receipt)
        return operationReceipt(receipt, envelope.handoffId)
    }

    async cancel(
        context: ProjectPipelineOperationContext,
        receiptKey: string
    ): Promise<ProjectPipelineOperationReceipt> {
        const envelope = this.input(context)
        const saved = await this.store.read(context, envelope.handoffId)
        if (!saved) throw pipelineProjectionConflict('HANDOFF_NOT_FOUND')
        const receipt = await this.dispatchAdapter.cancel(context, saved.envelope)
        await this.receiptAdapter.record(context, saved.envelope, receipt)
        return operationReceipt(receipt, receiptKey)
    }

    private input(context: ProjectPipelineOperationContext) {
        const parsed = sopHandoffEnvelopeSchema.parse(context.parameters.handoff)
        if (
            parsed.scope.tenantId !== context.actor.tenantId ||
            (parsed.scope.organizationId !== undefined &&
                parsed.scope.organizationId !== (context.actor.organizationId ?? undefined)) ||
            (parsed.scope.projectId !== undefined && parsed.scope.projectId !== context.projectId)
        )
            throw pipelineProjectionConflict('HANDOFF_SCOPE_CONFLICT')
        return sopHandoffEnvelopeSchema.parse({
            ...parsed,
            handoffId: context.work.operationId,
            correlationId: context.work.instanceId,
            causationId: context.work.operationId,
            idempotencyKey: context.idempotencyKey,
            scope: {
                ...parsed.scope,
                tenantId: context.actor.tenantId,
                ...(context.actor.organizationId ? { organizationId: context.actor.organizationId } : {}),
                projectId: context.projectId
            }
        })
    }
}

function operationReceipt(receipt: SopHandoffExecutionReceipt, receiptKey: string): ProjectPipelineOperationReceipt {
    if (receipt.status === 'completed') return { status: 'succeeded', receiptKey, outputs: {} }
    if (receipt.status === 'accepted') return { status: 'pending', receiptKey, code: 'SOP_HANDOFF_ACCEPTED' }
    if (receipt.status === 'cancelled') return { status: 'cancelled', receiptKey }
    if (['blocked', 'retrying'].includes(receipt.status)) return { status: 'pending', receiptKey, code: receipt.code }
    return { status: 'failed', receiptKey, code: receipt.code }
}

export const ProjectPipelineSopHandoffAdapters = [
    ProjectPipelineSopHandoffCreateAdapter,
    ProjectPipelineSopHandoffDispatchAdapter,
    ProjectPipelineSopHandoffReceiptAdapter,
    ProjectPipelineSopHandoffOperationAdapter
]
