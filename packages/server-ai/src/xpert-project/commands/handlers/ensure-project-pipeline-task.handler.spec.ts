jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import { DataSource, EntitySchema } from 'typeorm'
import { projectTaskDecisionSchema } from '@xpert-ai/contracts'
import type { ProjectPipelineAssistantContext } from '@xpert-ai/plugin-sdk'
import { XpertProjectTask } from '../../entities/project-task.entity'
import { ReadProjectPipelineOperationQuery, type ProjectPipelineOperationRecord } from '../../queries/index'
import { EnsureProjectPipelineTaskCommand } from '../index'
import { EnsureProjectPipelineTaskHandler } from './ensure-project-pipeline-task.handler'

const taskSchema = new EntitySchema<XpertProjectTask>({
    name: 'XpertProjectTask',
    target: XpertProjectTask,
    columns: {
        id: { type: 'varchar', primary: true },
        tenantId: { type: 'varchar' },
        organizationId: { type: 'varchar', nullable: true },
        projectId: { type: 'varchar' },
        createdById: { type: 'varchar' },
        name: { type: 'varchar' },
        title: { type: 'varchar' },
        description: { type: 'text', nullable: true },
        requirements: { type: 'simple-json' },
        fileDelivery: { type: 'simple-json', nullable: true },
        kind: { type: 'varchar' },
        status: { type: 'varchar' },
        controlKind: { type: 'varchar' },
        assigneeXpertId: { type: 'varchar' },
        revision: { type: 'int', default: 1 },
        decisions: { type: 'simple-json', default: '[]' }
    }
})

async function fixture() {
    const db = await new DataSource({ type: 'sqljs', entities: [taskSchema], synchronize: true }).initialize()
    const c: ProjectPipelineAssistantContext = {
        actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
        projectId: randomUUID(),
        work: {
            instanceId: randomUUID(),
            runId: randomUUID(),
            roundId: randomUUID(),
            nodeInstanceId: randomUUID(),
            operationId: randomUUID(),
            generation: 1,
            inputDigest: 'a'.repeat(64)
        },
        idempotencyKey: 'stage',
        context: { brief: 'brief.md' },
        parameters: {},
        inputs: {},
        subjects: [],
        executor: {
            xpertId: randomUUID(),
            workspaceId: randomUUID(),
            publishedVersion: '1',
            executionId: randomUUID(),
            conversationId: randomUUID()
        }
    }
    const { executor, ...context } = c
    const operation: ProjectPipelineOperationRecord = {
        id: c.work.operationId,
        nodeKey: 'produce',
        context: { ...context, actor: { ...context.actor }, work: { ...context.work } },
        executor: null,
        receipt: null,
        active: true
    }
    const queries = { execute: jest.fn(async () => operation) }
    const tasks = db.getRepository(XpertProjectTask)
    const module = await Test.createTestingModule({
        providers: [
            EnsureProjectPipelineTaskHandler,
            { provide: QueryBus, useValue: queries },
            { provide: getRepositoryToken(XpertProjectTask), useValue: tasks }
        ]
    }).compile()
    const handler = module.get(EnsureProjectPipelineTaskHandler)
    return {
        db,
        module,
        c,
        operation,
        executor,
        queries,
        tasks,
        handler,
        ensure: (context = c) =>
            handler.execute(new EnsureProjectPipelineTaskCommand(context, 'Produce', ['Deliver output files']))
    }
}

describe('operation-owned ordinary summary task', () => {
    let f: Awaited<ReturnType<typeof fixture>>
    beforeEach(async () => {
        f = await fixture()
    })
    afterEach(async () => {
        await f?.module.close()
        await f?.db.destroy()
    })

    it('persists operation-owned file requirements and rejects a replay with changed requirements', async () => {
        const delivery = {
            version: 1 as const,
            operationId: f.c.work.operationId,
            files: ['candidate.tgz', 'report.md'],
            requireExecutionReview: true
        }
        const description =
            'Original candidate: workarea/candidate; planned output: .agent-project/runs/run/produce/candidate.tgz'
        const command = new EnsureProjectPipelineTaskCommand(
            f.c,
            'Produce',
            ['Deliver output files'],
            delivery,
            description
        )
        const { taskId } = await f.handler.execute(command)
        expect((await f.tasks.findOneByOrFail({ id: taskId })).fileDelivery).toEqual(delivery)
        expect((await f.tasks.findOneByOrFail({ id: taskId })).description).toBe(description)
        expect(await f.handler.execute(command)).toEqual({ taskId })
        await expect(
            f.handler.execute(
                new EnsureProjectPipelineTaskCommand(f.c, 'Produce', [], { ...delivery, requireExecutionReview: false })
            )
        ).rejects.toThrow()
        await expect(
            f.handler.execute(
                new EnsureProjectPipelineTaskCommand(f.c, 'Produce', [], { ...delivery, operationId: randomUUID() })
            )
        ).rejects.toThrow()
        expect((await f.tasks.findOneByOrFail({ id: taskId })).fileDelivery).toEqual(delivery)
    })

    it('creates the assigned ordinary summary only after an authorized operation read', async () => {
        const { taskId } = await f.ensure()
        expect(f.queries.execute).toHaveBeenCalledWith(
            new ReadProjectPipelineOperationQuery(f.c, f.c.work.operationId, 'edit')
        )
        expect(await f.tasks.findOneByOrFail({ id: taskId })).toMatchObject({
            tenantId: f.c.actor.tenantId,
            organizationId: f.c.actor.organizationId,
            projectId: f.c.projectId,
            createdById: f.c.actor.userId,
            assigneeXpertId: f.c.executor.xpertId,
            kind: 'summary',
            controlKind: 'ordinary',
            status: 'todo',
            title: 'Produce',
            requirements: ['Deliver output files']
        })
    })
    it.each(['in_progress', 'done'] as const)(
        'preserves a %s task and its acceptance history on retry',
        async (status) => {
            const first = await f.ensure()
            const decision = projectTaskDecisionSchema.parse({
                requestId: randomUUID(),
                taskId: first.taskId,
                expectedRevision: 1,
                implementationExecutionId: randomUUID(),
                specificationDigest: `sha256:${'a'.repeat(64)}`,
                evidence: [{ type: 'artifact', artifactId: randomUUID(), versionId: randomUUID() }],
                outcome: 'accept',
                rationale: 'Reviewed',
                checks: [],
                actorId: f.c.actor.userId,
                actorType: 'user',
                decidedAt: new Date().toISOString(),
                taskRevision: 2
            })
            await f.tasks.update(first.taskId, {
                status,
                title: 'Updated by Agent',
                requirements: ['Reconciled requirements'],
                revision: 7,
                decisions: [decision]
            })
            const before = await f.tasks.findOneByOrFail({ id: first.taskId })
            expect(await f.ensure()).toEqual(first)
            expect(await f.tasks.findOneByOrFail({ id: first.taskId })).toEqual(before)
            expect(await f.tasks.count()).toBe(1)
        }
    )
    it('uses the primary key to collapse concurrent preparations into one task', async () => {
        const results = await Promise.all([f.ensure(), f.ensure(), f.ensure()])
        expect(new Set(results.map((result) => result.taskId)).size).toBe(1)
        expect(await f.tasks.count()).toBe(1)
    })
    it('allows preparation before intent exists and validates a persisted executor on replay', async () => {
        const result = await f.ensure()
        f.operation.executor = f.executor
        expect(await f.ensure()).toEqual(result)
        await expect(
            f.ensure({ ...f.c, executor: { ...f.c.executor, conversationId: randomUUID() } })
        ).rejects.toMatchObject({ status: 403 })
        expect(await f.tasks.count()).toBe(1)
    })
    it('does not insert when the operation query denies current access', async () => {
        f.queries.execute.mockRejectedValueOnce(new Error('access revoked'))
        await expect(f.ensure()).rejects.toThrow('access revoked')
        expect(await f.tasks.count()).toBe(0)
    })
    it('rejects an inactive operation before creating a task', async () => {
        f.operation.active = false
        await expect(f.ensure()).rejects.toMatchObject({ status: 403 })
        expect(await f.tasks.count()).toBe(0)
    })
    it('rejects a different operation generation', async () => {
        const changed = { ...f.c, work: { ...f.c.work, generation: f.c.work.generation + 1 } }
        await expect(f.ensure(changed)).rejects.toMatchObject({ status: 403 })
        expect(await f.tasks.count()).toBe(0)
    })
    it.each(['context', 'parameters'] as const)('does not inspect business %s when reusing a task', async (key) => {
        const first = await f.ensure()
        const changed = { ...f.c, [key]: { brief: 'updated.md' } }
        expect(await f.ensure(changed)).toEqual(first)
        expect(await f.tasks.count()).toBe(1)
    })
    it.each(['kind', 'controlKind', 'assigneeXpertId'] as const)(
        'does not take over an incompatible task with a different %s',
        async (key) => {
            const { taskId } = await f.ensure()
            const change =
                key === 'kind'
                    ? { kind: 'task' as const }
                    : key === 'controlKind'
                      ? { controlKind: 'pipeline' as const }
                      : { assigneeXpertId: randomUUID() }
            await f.tasks.update(taskId, change)
            const before = await f.tasks.findOneByOrFail({ id: taskId })
            await expect(f.ensure()).rejects.toMatchObject({ status: 403 })
            expect(await f.tasks.findOneByOrFail({ id: taskId })).toEqual(before)
        }
    )
    it('supports tenant-scoped Projects without an organization', async () => {
        f.c.actor.organizationId = null
        f.operation.context.actor.organizationId = null
        const result = await f.ensure()
        expect(await f.ensure()).toEqual(result)
        expect((await f.tasks.findOneByOrFail({ id: result.taskId })).organizationId).toBeNull()
    })
    it('gives a distinct operation its own task', async () => {
        const first = await f.ensure()
        f.c.work.operationId = randomUUID()
        f.operation.id = f.c.work.operationId
        f.operation.context.work.operationId = f.c.work.operationId
        expect(await f.ensure()).not.toEqual(first)
        expect(await f.tasks.count()).toBe(2)
    })
})
