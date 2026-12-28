import type { SopHandoffExecutionReceipt } from '@xpert-ai/contracts'
import type { ProjectPipelineOperationContext } from '@xpert-ai/plugin-sdk'
import { ProjectPipelineSopHandoffStore } from './sop-handoff.store'
import {
    ProjectPipelineSopHandoffCreateAdapter,
    ProjectPipelineSopHandoffDispatchAdapter,
    ProjectPipelineSopHandoffOperationAdapter,
    ProjectPipelineSopHandoffReceiptAdapter
} from './sop-handoff.adapters'
import { SopHandoffProviderRegistry } from '@xpert-ai/plugin-sdk'

const envelope = {
    schemaVersion: 1 as const,
    handoffId: '99999999-9999-4999-8999-999999999999',
    correlationId: '44444444-4444-4444-8444-444444444444',
    idempotencyKey: '88888888-8888-4888-8888-888888888888',
    scope: {
        tenantId: '11111111-1111-4111-8111-111111111111',
        organizationId: '22222222-2222-4222-8222-222222222222',
        projectId: '33333333-3333-4333-8333-333333333333'
    },
    templateRef: 'erp.approval@1',
    stepKey: 'approve',
    source: {
        appKey: 'procurement',
        roleKey: 'buyer',
        reference: { type: 'quote_comparison', id: 'quote-1', revision: 1 },
        revision: 1
    },
    target: { appKey: 'finance', roleKey: 'controller', capabilityRef: 'finance.posting@1' },
    input: { schemaRef: 'erp.posting-input@1', references: [], evidence: [] },
    status: 'requested' as const,
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z'
}

const completed: SopHandoffExecutionReceipt = {
    schemaVersion: 1,
    handoffId: envelope.handoffId,
    receiptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    attempt: 1,
    occurredAt: '2026-12-27T00:01:00.000Z',
    status: 'completed',
    outputs: [],
    evidence: [],
    digest: 'receipt-digest'
}

function context(): ProjectPipelineOperationContext {
    return {
        projectId: envelope.scope.projectId,
        actor: { tenantId: envelope.scope.tenantId, organizationId: envelope.scope.organizationId, userId: 'user-1' },
        work: {
            instanceId: envelope.correlationId,
            runId: '55555555-5555-4555-8555-555555555555',
            roundId: '66666666-6666-4666-8666-666666666666',
            nodeInstanceId: '77777777-7777-4777-8777-777777777777',
            operationId: envelope.idempotencyKey,
            inputDigest: 'a'.repeat(64),
            generation: 1
        },
        idempotencyKey: envelope.idempotencyKey,
        inputs: {},
        context: {},
        parameters: { handoff: envelope },
        subjects: []
    }
}

describe('Project Pipeline SOP Handoff adapters', () => {
    it('keeps create, dispatch and receipt as separate calls', async () => {
        const store = {
            create: jest.fn().mockResolvedValue({ envelope, created: true }),
            read: jest
                .fn()
                .mockResolvedValueOnce({ envelope, receipt: null, events: [] })
                .mockResolvedValue({ envelope: { ...envelope, status: 'accepted' }, receipt: null, events: [] }),
            record: jest.fn().mockResolvedValue({ envelope, events: [] })
        } as unknown as ProjectPipelineSopHandoffStore
        const provider = {
            accept: jest.fn().mockResolvedValue({
                schemaVersion: 1,
                handoffId: envelope.handoffId,
                receiptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                attempt: 1,
                occurredAt: '2026-12-27T00:01:00.000Z',
                status: 'accepted'
            }),
            execute: jest.fn().mockResolvedValue({
                schemaVersion: 1,
                handoffId: envelope.handoffId,
                receiptId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                attempt: 1,
                occurredAt: '2026-12-27T00:02:00.000Z',
                status: 'completed',
                outputs: [],
                evidence: [],
                digest: 'receipt-digest'
            }),
            inspect: jest.fn().mockResolvedValue(null)
        }
        const providers = { resolve: jest.fn().mockReturnValue(provider) } as unknown as SopHandoffProviderRegistry
        const create = new ProjectPipelineSopHandoffCreateAdapter(store)
        const dispatch = new ProjectPipelineSopHandoffDispatchAdapter(store, providers)
        const receipt = new ProjectPipelineSopHandoffReceiptAdapter(store)
        const c = context()

        await create.create(c, envelope)
        const completed = await dispatch.dispatch(c, envelope)
        await receipt.record(c, envelope, completed)
        expect(store.create).toHaveBeenCalledTimes(1)
        expect(provider.accept).toHaveBeenCalledTimes(1)
        expect(provider.execute).toHaveBeenCalledTimes(1)
        expect(store.record).toHaveBeenCalledTimes(3)
        expect(provider.accept.mock.calls[0][0].idempotencyKey).toBe(c.idempotencyKey)
    })

    it('exposes explicit accept and execute stages for interactive lifecycle controls', async () => {
        const accepted = {
            schemaVersion: 1 as const,
            handoffId: envelope.handoffId,
            receiptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            attempt: 1,
            occurredAt: '2026-12-27T00:01:00.000Z',
            status: 'accepted' as const
        }
        const store = {
            read: jest
                .fn()
                .mockResolvedValueOnce({ envelope, receipt: null, events: [] })
                .mockResolvedValue({ envelope: { ...envelope, status: 'accepted' }, receipt: accepted, events: [] }),
            record: jest.fn().mockResolvedValue({ envelope: { ...envelope, status: 'accepted' }, events: [] })
        } as unknown as ProjectPipelineSopHandoffStore
        const provider = {
            accept: jest.fn().mockResolvedValue(accepted),
            execute: jest.fn().mockResolvedValue(completed),
            inspect: jest.fn().mockResolvedValue(null)
        }
        const providers = { resolve: jest.fn().mockReturnValue(provider) } as unknown as SopHandoffProviderRegistry
        const dispatch = new ProjectPipelineSopHandoffDispatchAdapter(store, providers)
        const c = context()

        await expect(dispatch.accept(c, envelope)).resolves.toEqual(accepted)
        expect(provider.accept).toHaveBeenCalledTimes(1)
        expect(provider.execute).not.toHaveBeenCalled()
        ;(store.read as jest.Mock).mockResolvedValueOnce({
            envelope: { ...envelope, status: 'accepted' },
            receipt: accepted,
            events: []
        })
        ;(store.record as jest.Mock).mockResolvedValueOnce({
            envelope: { ...envelope, status: 'completed' },
            events: []
        })
        await expect(dispatch.execute(c, { ...envelope, status: 'accepted' })).resolves.toEqual(completed)
        expect(provider.execute).toHaveBeenCalledTimes(1)
    })

    it('maps a completed target receipt to a successful Pipeline operation', async () => {
        const store = {
            create: jest.fn().mockResolvedValue({ envelope, created: true }),
            read: jest.fn().mockResolvedValue({ envelope, receipt: null, events: [] }),
            record: jest.fn().mockResolvedValue({ envelope, events: [] })
        } as unknown as ProjectPipelineSopHandoffStore
        const create = {
            create: jest.fn().mockResolvedValue(envelope)
        } as unknown as ProjectPipelineSopHandoffCreateAdapter
        const dispatch = {
            dispatch: jest.fn().mockResolvedValue(completed),
            inspect: jest.fn()
        } as unknown as ProjectPipelineSopHandoffDispatchAdapter
        const receipt = { record: jest.fn() } as unknown as ProjectPipelineSopHandoffReceiptAdapter
        const operation = new ProjectPipelineSopHandoffOperationAdapter(create, dispatch, receipt, store)
        const result = await operation.execute(context())
        expect(result).toEqual({ status: 'succeeded', receiptKey: envelope.handoffId, outputs: {} })
        expect(receipt.record).toHaveBeenCalledWith(context(), envelope, completed)
        expect(create.create).toHaveBeenCalledWith(
            context(),
            expect.objectContaining({
                handoffId: context().work.operationId,
                correlationId: context().work.instanceId,
                causationId: context().work.operationId,
                idempotencyKey: context().idempotencyKey,
                scope: expect.objectContaining({ projectId: context().projectId })
            })
        )
    })

    it('replays a persisted receipt without dispatching the Provider again', async () => {
        const completedEnvelope = { ...envelope, status: 'completed' as const }
        const store = {
            create: jest.fn().mockResolvedValue({ envelope, created: false }),
            read: jest.fn().mockResolvedValue({ envelope: completedEnvelope, receipt: completed, events: [] }),
            record: jest.fn()
        } as unknown as ProjectPipelineSopHandoffStore
        const create = {
            create: jest.fn().mockResolvedValue(envelope)
        } as unknown as ProjectPipelineSopHandoffCreateAdapter
        const dispatch = {
            dispatch: jest.fn(),
            inspect: jest.fn()
        } as unknown as ProjectPipelineSopHandoffDispatchAdapter
        const receipt = { record: jest.fn() } as unknown as ProjectPipelineSopHandoffReceiptAdapter
        const operation = new ProjectPipelineSopHandoffOperationAdapter(create, dispatch, receipt, store)

        await expect(operation.execute(context())).resolves.toEqual({
            status: 'succeeded',
            receiptKey: envelope.handoffId,
            outputs: {}
        })
        expect(dispatch.dispatch).not.toHaveBeenCalled()
        expect(receipt.record).not.toHaveBeenCalled()
    })
})
