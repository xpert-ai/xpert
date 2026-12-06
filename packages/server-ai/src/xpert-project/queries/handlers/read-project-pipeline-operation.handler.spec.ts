jest.mock('../../pipeline/persistence/pipeline.entity', () => ({
    ProjectPipelineInstanceEntity: class {},
    ProjectPipelineRunEntity: class {},
    ProjectPipelineRoundEntity: class {},
    ProjectPipelineNodeEntity: class {},
    ProjectPipelineOperationEntity: class {}
}))
jest.mock('../../services/project-access-runtime.service', () => ({ ProjectAccessRuntimeService: class {} }))
import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { CqrsModule, QueryBus } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import {
    ProjectPipelineInstanceEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineOperationEntity
} from '../../pipeline/persistence/pipeline.entity'
import { ReadProjectPipelineOperationHandler } from './read-project-pipeline-operation.handler'
import { ReadProjectPipelineOperationQuery } from '../read-project-pipeline-operation.query'

async function fixture() {
    const context = {
        actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
        projectId: randomUUID()
    }
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(context.actor.userId)
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(context.actor.tenantId)
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(context.actor.organizationId)
    const work = {
        instanceId: randomUUID(),
        runId: randomUUID(),
        roundId: randomUUID(),
        nodeInstanceId: randomUUID(),
        operationId: randomUUID(),
        generation: 1,
        inputDigest: 'a'.repeat(64)
    }
    const scope = {
        tenantId: context.actor.tenantId,
        organizationId: context.actor.organizationId,
        projectId: context.projectId
    }
    const instance = { ...scope, id: work.instanceId, currentRunId: work.runId, currentRoundId: work.roundId }
    const run = { ...scope, id: work.runId, instanceId: work.instanceId, state: 'active' }
    const round = { ...scope, id: work.roundId, runId: work.runId, generation: 1, inputDigest: work.inputDigest }
    const node = {
        ...scope,
        id: work.nodeInstanceId,
        roundId: work.roundId,
        nodeKey: 'produce',
        projection: { state: { freshness: 'current', lifecycle: 'running' } }
    }
    const executor = {
        userId: context.actor.userId,
        xpertId: randomUUID(),
        workspaceId: randomUUID(),
        publishedVersion: '1',
        executionId: work.operationId,
        conversationId: randomUUID()
    }
    const operation = {
        ...scope,
        id: work.operationId,
        ...work,
        state: 'pending',
        context: {
            ...context,
            work,
            context: { requirementsFile: 'brief.md' },
            parameters: {},
            subjects: [],
            inputs: {},
            idempotencyKey: work.operationId
        },
        assistantIntent: { ...executor, input: { prompt: 'Work', context: { projectTaskId: randomUUID() } } },
        receipt: { status: 'pending', receiptKey: work.operationId }
    }
    const match = (row: object, where: object) =>
        Object.entries(where).every(([key, value]) => Reflect.get(row, key) === value)
    const manager = {
        findOneBy: jest.fn(async (entity, where) => {
            const row =
                entity === ProjectPipelineInstanceEntity
                    ? instance
                    : entity === ProjectPipelineRunEntity
                      ? run
                      : entity === ProjectPipelineRoundEntity
                        ? round
                        : entity === ProjectPipelineNodeEntity
                          ? node
                          : null
            return row && match(row, where) ? row : null
        })
    }
    const query = {
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => (match(operation, query.where.mock.calls.at(-1)[0]) ? operation : null))
    }
    const access = { assertEdit: jest.fn(), listReadable: jest.fn(async () => [{ projectId: context.projectId }]) }
    const module = await Test.createTestingModule({
        imports: [CqrsModule.forRoot()],
        providers: [
            ReadProjectPipelineOperationHandler,
            {
                provide: getRepositoryToken(ProjectPipelineOperationEntity),
                useValue: { manager, createQueryBuilder: () => query }
            },
            { provide: ProjectAccessRuntimeService, useValue: access }
        ]
    }).compile()
    await module.init()
    return {
        context,
        work,
        instance,
        run,
        round,
        node,
        operation,
        executor,
        manager,
        query,
        access,
        module,
        read: (c = context, mode: 'read' | 'edit' = 'read') =>
            module.get(QueryBus).execute(new ReadProjectPipelineOperationQuery(c, work.operationId, mode))
    }
}

describe('persisted Pipeline operation reads', () => {
    let f: Awaited<ReturnType<typeof fixture>>
    beforeEach(async () => {
        f = await fixture()
    })
    afterEach(async () => {
        await f?.module.close()
        jest.restoreAllMocks()
    })
    it('returns existing context and executor without exposing the prepared prompt', async () => {
        const result = await f.read()
        expect(result).toMatchObject({
            id: f.work.operationId,
            nodeKey: 'produce',
            context: f.operation.context,
            executor: f.executor,
            active: true
        })
        expect(result.executor).not.toHaveProperty('input')
        expect(f.query.addSelect).toHaveBeenCalledWith('operation.assistantIntent')
    })
    it('allows preparation before the Assistant intent is persisted', async () => {
        f.operation.assistantIntent = null
        expect(await f.read(f.context, 'edit')).toMatchObject({ executor: null, active: true })
        expect(f.access.assertEdit).toHaveBeenCalledWith(f.context)
    })
    it('reads an earlier run without treating it as an active operation', async () => {
        f.instance.currentRunId = randomUUID()
        f.instance.currentRoundId = randomUUID()
        f.run.state = 'completed'
        expect(await f.read()).toMatchObject({ context: f.operation.context, active: false })
    })
    it.each(['tenantId', 'organizationId', 'userId'] as const)(
        'rejects mismatched %s before accessing records',
        async (key) => {
            await expect(f.read({ ...f.context, actor: { ...f.context.actor, [key]: randomUUID() } })).rejects.toThrow()
            expect(f.query.getOne).not.toHaveBeenCalled()
        }
    )
    it('scopes operation reads to the project and rechecks current access', async () => {
        await expect(f.read({ ...f.context, projectId: randomUUID() })).rejects.toThrow('PIPELINE_OPERATION_NOT_FOUND')
        f.access.listReadable.mockResolvedValue([])
        await expect(f.read()).rejects.toThrow()
    })
    it.each(['round', 'node', 'operation'] as const)(
        'does not mark a stale or finished %s as active',
        async (change) => {
            if (change === 'round') f.round.generation++
            if (change === 'node') f.node.projection.state.freshness = 'stale'
            if (change === 'operation') f.operation.state = 'cancelled'
            expect((await f.read()).active).toBe(false)
        }
    )
})
