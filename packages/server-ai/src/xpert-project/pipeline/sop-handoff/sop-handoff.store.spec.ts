import 'reflect-metadata'
import { Repository } from 'typeorm'
import type { ProjectPipelineOperationContext } from '@xpert-ai/plugin-sdk'
import { ProjectPipelineSopHandoffEntity } from '../persistence/pipeline.entity'
import { ProjectPipelineSopHandoffStore } from './sop-handoff.store'

const ids = {
    tenant: '11111111-1111-4111-8111-111111111111',
    organization: '22222222-2222-4222-8222-222222222222',
    project: '33333333-3333-4333-8333-333333333333',
    instance: '44444444-4444-4444-8444-444444444444',
    run: '55555555-5555-4555-8555-555555555555',
    round: '66666666-6666-4666-8666-666666666666',
    node: '77777777-7777-4777-8777-777777777777',
    operation: '88888888-8888-4888-8888-888888888888',
    handoff: '99999999-9999-4999-8999-999999999999',
    receipt: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
}

function context(): ProjectPipelineOperationContext {
    return {
        projectId: ids.project,
        actor: { tenantId: ids.tenant, organizationId: ids.organization, userId: ids.operation },
        work: {
            instanceId: ids.instance,
            runId: ids.run,
            roundId: ids.round,
            nodeInstanceId: ids.node,
            operationId: ids.operation,
            inputDigest: 'a'.repeat(64),
            generation: 1
        },
        idempotencyKey: ids.operation,
        inputs: {},
        context: {},
        parameters: {},
        subjects: []
    }
}

function envelope() {
    return {
        schemaVersion: 1 as const,
        handoffId: ids.handoff,
        correlationId: ids.instance,
        idempotencyKey: ids.operation,
        scope: { tenantId: ids.tenant, organizationId: ids.organization, projectId: ids.project },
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
}

function receipt(status: 'accepted' | 'completed' = 'accepted') {
    return status === 'accepted'
        ? {
              schemaVersion: 1 as const,
              handoffId: ids.handoff,
              receiptId: ids.receipt,
              attempt: 1,
              occurredAt: '2026-12-27T00:01:00.000Z',
              status
          }
        : {
              schemaVersion: 1 as const,
              handoffId: ids.handoff,
              receiptId: ids.receipt,
              attempt: 1,
              occurredAt: '2026-12-27T00:01:00.000Z',
              status,
              outputs: [],
              evidence: [],
              digest: 'receipt-digest'
          }
}

describe('ProjectPipelineSopHandoffStore', () => {
    it('reads the newest handoff by visible Pipeline node scope', async () => {
        const repository = {
            findOne: jest.fn().mockResolvedValue(undefined)
        } as unknown as Repository<ProjectPipelineSopHandoffEntity>
        const store = new ProjectPipelineSopHandoffStore(repository)
        await expect(
            store.readForNode(
                {
                    projectId: ids.project,
                    actor: { tenantId: ids.tenant, organizationId: ids.organization, userId: ids.operation }
                },
                { instanceId: ids.instance, roundId: ids.round, nodeInstanceId: ids.node }
            )
        ).resolves.toBeNull()
        expect(repository.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    projectId: ids.project,
                    tenantId: ids.tenant,
                    organizationId: ids.organization,
                    instanceId: ids.instance,
                    roundId: ids.round,
                    nodeInstanceId: ids.node
                }),
                order: { createdAt: 'DESC' }
            })
        )
    })

    it('deduplicates create by the Pipeline idempotency key', async () => {
        const manager = fakeManager()
        const repository = { manager } as unknown as Repository<ProjectPipelineSopHandoffEntity>
        const store = new ProjectPipelineSopHandoffStore(repository)
        const first = await store.create(context(), envelope())
        manager.findOne = jest.fn().mockResolvedValue(manager.row)
        const second = await store.create(context(), envelope())
        expect(first.created).toBe(true)
        expect(second.created).toBe(false)
        expect(manager.save).toHaveBeenCalledTimes(1)
    })

    it('advances requested to accepted through dispatched and makes receipt writes idempotent', async () => {
        const manager = fakeManager()
        const repository = { manager } as unknown as Repository<ProjectPipelineSopHandoffEntity>
        const store = new ProjectPipelineSopHandoffStore(repository)
        await store.create(context(), envelope())
        const saved = await store.record(context(), envelope(), receipt('accepted'))
        expect(saved.envelope.status).toBe('accepted')
        expect(saved.events.filter((event) => event.kind === 'status_changed').map((event) => event.to)).toEqual([
            'dispatched',
            'accepted'
        ])
        const replay = await store.record(context(), saved.envelope, receipt('accepted'))
        expect(replay.events).toHaveLength(2)
        expect(manager.save).toHaveBeenCalledTimes(2)
        const completed = await store.record(context(), saved.envelope, receipt('completed'))
        expect(completed.envelope.status).toBe('completed')
        expect(completed.events).toHaveLength(4)
    })

    it('updates a non-terminal receipt when an async Provider remains accepted', async () => {
        const manager = fakeManager()
        const repository = { manager } as unknown as Repository<ProjectPipelineSopHandoffEntity>
        const store = new ProjectPipelineSopHandoffStore(repository)
        await store.create(context(), envelope())
        const first = await store.record(context(), envelope(), receipt('accepted'))
        const second = await store.record(context(), first.envelope, {
            ...receipt('accepted'),
            receiptId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            occurredAt: '2026-12-27T00:02:00.000Z'
        })
        expect(second.envelope.status).toBe('accepted')
        expect(second.events).toHaveLength(2)
        expect(manager.row?.receipt?.receiptId).toBe('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
    })

    it('rejects a handoff outside the trusted Pipeline scope', async () => {
        const manager = fakeManager()
        const repository = { manager } as unknown as Repository<ProjectPipelineSopHandoffEntity>
        const store = new ProjectPipelineSopHandoffStore(repository)
        await expect(
            store.create(context(), { ...envelope(), scope: { tenantId: 'different-tenant' } })
        ).rejects.toThrow()
        expect(manager.save).not.toHaveBeenCalled()
    })

    it('rejects a receipt against a different envelope revision', async () => {
        const manager = fakeManager()
        const repository = { manager } as unknown as Repository<ProjectPipelineSopHandoffEntity>
        const store = new ProjectPipelineSopHandoffStore(repository)
        await store.create(context(), envelope())
        await expect(
            store.record(
                context(),
                { ...envelope(), source: { ...envelope().source, revision: 2 } },
                receipt('accepted')
            )
        ).rejects.toThrow()
    })
})

function fakeManager() {
    const manager = {
        row: undefined as ProjectPipelineSopHandoffEntity | undefined,
        findOne: jest.fn().mockResolvedValue(undefined),
        findOneOrFail: jest.fn(async () => manager.row),
        create: jest.fn((_entity: typeof ProjectPipelineSopHandoffEntity, input: ProjectPipelineSopHandoffEntity) => {
            manager.row = Object.assign(new ProjectPipelineSopHandoffEntity(), input)
            return manager.row
        }),
        save: jest.fn(async (row: ProjectPipelineSopHandoffEntity) => {
            manager.row = row
            return row
        }),
        transaction: jest.fn(async <T>(callback: (value: typeof manager) => Promise<T>) => callback(manager))
    }
    return manager as typeof manager & { manager?: never }
}
