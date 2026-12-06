import { CqrsModule, QueryBus } from '@nestjs/cqrs'
import { Test, type TestingModule } from '@nestjs/testing'
import { DataSource, SelectQueryBuilder } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { RequestContext, type ProjectPipelineOperationContext } from '@xpert-ai/plugin-sdk'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import {
    ProjectPipelineOperationEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineNodeEntity
} from '../../pipeline/persistence/pipeline.entity'
import { lockManagedProject } from '../../pipeline/runtime/pipeline-transaction'
import { ResolveProjectDeliveryAssistantQuery, ResolveProjectDeliveryWorkQuery } from '../index'
import { ResolveProjectDeliveryAssistantHandler } from './resolve-project-delivery-assistant.handler'
import { ResolveProjectDeliveryWorkHandler } from './resolve-project-delivery-work.handler'
jest.mock('../../pipeline/runtime/pipeline-transaction', () => ({ lockManagedProject: jest.fn() }))
jest.mock('../../services/project-access-runtime.service', () => ({ ProjectAccessRuntimeService: class {} }))

const context: ProjectPipelineOperationContext = {
    context: {},
    actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
    projectId: randomUUID(),
    work: {
        operationId: randomUUID(),
        instanceId: randomUUID(),
        runId: randomUUID(),
        roundId: randomUUID(),
        nodeInstanceId: randomUUID(),
        generation: 1,
        inputDigest: 'a'.repeat(64)
    },
    subjects: [],
    inputs: {},
    parameters: {},
    idempotencyKey: randomUUID()
}
const invocation = {
    ...context.actor,
    projectId: context.projectId,
    xpertId: randomUUID(),
    conversationId: randomUUID()
}

describe('host conversation delivery authorization through QueryBus', () => {
    const manager = new DataSource({ type: 'postgres' }).manager,
        assertEdit = jest.fn()
    let module: TestingModule, bus: QueryBus, builder: SelectQueryBuilder<ProjectPipelineOperationEntity>
    let operation: ProjectPipelineOperationEntity,
        instance: ProjectPipelineInstanceEntity,
        run: ProjectPipelineRunEntity,
        round: ProjectPipelineRoundEntity,
        node: ProjectPipelineNodeEntity
    const resolve = (scope = invocation, target = context) =>
        bus.execute(new ResolveProjectDeliveryAssistantQuery(target, scope, manager))
    beforeEach(async () => {
        jest.resetAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(context.actor.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(context.actor.organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(context.actor.userId)
        operation = Object.assign(new ProjectPipelineOperationEntity(), {
            ...context.work,
            id: context.work.operationId,
            projectId: context.projectId,
            kind: 'operation',
            context: structuredClone(context),
            state: 'pending',
            cancelRequestedAt: null,
            handlerRef: 'fixture.assistant@1',
            assistantIntent: {
                userId: context.actor.userId,
                xpertId: invocation.xpertId,
                workspaceId: randomUUID(),
                publishedVersion: '1',
                executionId: randomUUID(),
                conversationId: invocation.conversationId,
                input: { prompt: 'Prepare a candidate' }
            }
        })
        instance = Object.assign(new ProjectPipelineInstanceEntity(), {
            id: context.work.instanceId,
            currentRunId: context.work.runId,
            currentRoundId: context.work.roundId
        })
        run = Object.assign(new ProjectPipelineRunEntity(), {
            id: context.work.runId,
            instanceId: instance.id,
            state: 'active'
        })
        round = Object.assign(new ProjectPipelineRoundEntity(), {
            id: context.work.roundId,
            runId: run.id,
            state: 'active',
            generation: 1,
            inputDigest: context.work.inputDigest
        })
        node = Object.assign(new ProjectPipelineNodeEntity(), {
            id: context.work.nodeInstanceId,
            roundId: round.id,
            disposition: 'active',
            projection: { state: { freshness: 'current' } }
        })
        jest.spyOn(manager, 'findOneBy').mockImplementation(async (entity) =>
            entity === ProjectPipelineOperationEntity
                ? operation
                : entity === ProjectPipelineInstanceEntity
                  ? instance
                  : entity === ProjectPipelineRunEntity
                    ? run
                    : entity === ProjectPipelineRoundEntity
                      ? round
                      : node
        )
        builder = new SelectQueryBuilder<ProjectPipelineOperationEntity>(manager.connection)
        for (const method of ['addSelect', 'where', 'andWhere', 'take'] as const)
            jest.spyOn(builder, method).mockReturnThis()
        jest.spyOn(builder, 'getMany').mockImplementation(async () => [operation])
        jest.spyOn(manager.getRepository(ProjectPipelineOperationEntity), 'createQueryBuilder').mockReturnValue(builder)
        module = await Test.createTestingModule({
            imports: [CqrsModule],
            providers: [
                ResolveProjectDeliveryAssistantHandler,
                ResolveProjectDeliveryWorkHandler,
                { provide: ProjectAccessRuntimeService, useValue: { assertEdit } }
            ]
        }).compile()
        await module.init()
        bus = module.get(QueryBus)
    })
    afterEach(async () => {
        await module?.close()
        jest.restoreAllMocks()
    })
    it('returns only active work after project authorization and reloading under the cancellation lock', async () => {
        expect(await resolve()).toEqual({ handlerRef: operation.handlerRef, context: operation.context })
        expect(assertEdit).toHaveBeenCalledWith(context)
        expect(lockManagedProject).toHaveBeenCalledWith(manager, context)
        expect(builder.getMany).toHaveBeenCalledTimes(2)
        const lockOrder = jest.mocked(lockManagedProject).mock.invocationCallOrder[0]
        expect(jest.mocked(builder.getMany).mock.invocationCallOrder[0]).toBeLessThan(lockOrder)
        expect(jest.mocked(builder.getMany).mock.invocationCallOrder[1]).toBeGreaterThan(lockOrder)
        expect(builder.where).toHaveBeenCalledWith({
            tenantId: context.actor.tenantId,
            organizationId: context.actor.organizationId
        })
    })
    it.each(['queued', 'succeeded', 'failed', 'accepted', 'rejected', 'cancelled', 'superseded'] as const)(
        'rejects %s tasks',
        async (state) => {
            operation.state = state
            await expect(resolve()).rejects.toMatchObject({ response: { code: 'project_delivery_work_inactive' } })
        }
    )
    it.each([
        'cancel',
        'generation',
        'digest',
        'round',
        'run',
        'node',
        'owner',
        'work',
        'relations',
        'ambiguous',
        'disappeared',
        'replaced'
    ])('rejects %s changes', async (change) => {
        if (change === 'cancel')
            jest.mocked(lockManagedProject).mockImplementation(async () => {
                operation.cancelRequestedAt = new Date()
            })
        if (change === 'generation') round.generation++
        if (change === 'digest') round.inputDigest = 'b'.repeat(64)
        if (change === 'round') instance.currentRoundId = randomUUID()
        if (change === 'run') run.state = 'cancelled'
        if (change === 'node') node.disposition = 'superseded'
        if (change === 'owner') operation.context.actor.userId = randomUUID()
        if (change === 'work') operation.context.work.operationId = randomUUID()
        if (change === 'relations') node.roundId = randomUUID()
        if (change === 'ambiguous') jest.mocked(builder.getMany).mockResolvedValue([operation, operation])
        if (change === 'disappeared')
            jest.mocked(builder.getMany).mockResolvedValueOnce([operation]).mockResolvedValueOnce([])
        if (change === 'replaced')
            jest.mocked(builder.getMany)
                .mockResolvedValueOnce([operation])
                .mockResolvedValueOnce([
                    Object.assign(new ProjectPipelineOperationEntity(), operation, { id: randomUUID() })
                ])
        await expect(resolve()).rejects.toMatchObject({ response: { code: 'project_delivery_work_inactive' } })
    })
    it('rejects mismatched actors, Assistants and Projects without falling back to ordinary chat', async () => {
        for (const key of ['tenantId', 'organizationId', 'userId', 'projectId', 'xpertId'] as const)
            await expect(resolve({ ...invocation, [key]: randomUUID() })).rejects.toMatchObject({
                response: { code: 'project_delivery_work_inactive' }
            })
        await expect(resolve(invocation, { ...context, projectId: randomUUID() })).rejects.toThrow()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(randomUUID())
        await expect(resolve()).rejects.toThrow()
    })
    it('preserves ordinary conversation access and propagates revoked project access', async () => {
        jest.mocked(builder.getMany).mockResolvedValueOnce([])
        expect(await resolve()).toBeNull()
        expect(lockManagedProject).not.toHaveBeenCalled()
        assertEdit.mockRejectedValue(new Error('revoked'))
        await expect(resolve()).rejects.toThrow('revoked')
        expect(lockManagedProject).not.toHaveBeenCalled()
    })
    it('fences platform work through QueryBus and returns its persisted context rather than caller-supplied subjects', async () => {
        const altered = {
            ...context,
            subjects: [{ resolverRef: 'untrusted@1', objectKey: 'other', version: '1', digest: 'b'.repeat(64) }]
        }
        const result = await bus.execute(new ResolveProjectDeliveryWorkQuery(altered, manager))
        expect(result.context).toBe(operation.context)
        expect(result.context.subjects).toEqual([])
        expect(lockManagedProject).toHaveBeenCalledWith(manager, altered)
        const lockOrder = jest.mocked(lockManagedProject).mock.invocationCallOrder[0]
        expect(jest.mocked(manager.findOneBy).mock.invocationCallOrder[0]).toBeGreaterThan(lockOrder)
        expect(manager.findOneBy).toHaveBeenCalledWith(ProjectPipelineOperationEntity, {
            tenantId: context.actor.tenantId,
            organizationId: context.actor.organizationId,
            projectId: context.projectId,
            id: context.work.operationId
        })
    })
    it.each(['cancelled', 'superseded', 'generation', 'digest', 'actor', 'missing'])(
        'rejects platform %s work',
        async (scenario) => {
            if (scenario === 'cancelled' || scenario === 'superseded') operation.state = scenario
            if (scenario === 'generation') round.generation++
            if (scenario === 'digest') operation.context.work.inputDigest = 'b'.repeat(64)
            if (scenario === 'actor') jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(randomUUID())
            if (scenario === 'missing') jest.mocked(manager.findOneBy).mockResolvedValueOnce(null)
            await expect(bus.execute(new ResolveProjectDeliveryWorkQuery(context, manager))).rejects.toMatchObject({
                response: { code: 'project_delivery_work_inactive' }
            })
        }
    )
    it('rechecks platform access before locking and catches cancellation observed while waiting for the lock', async () => {
        assertEdit.mockRejectedValueOnce(new Error('revoked'))
        await expect(bus.execute(new ResolveProjectDeliveryWorkQuery(context, manager))).rejects.toThrow('revoked')
        expect(lockManagedProject).not.toHaveBeenCalled()
        jest.mocked(lockManagedProject).mockImplementation(async () => {
            operation.cancelRequestedAt = new Date()
        })
        await expect(bus.execute(new ResolveProjectDeliveryWorkQuery(context, manager))).rejects.toMatchObject({
            response: { code: 'project_delivery_work_inactive' }
        })
    })
})
