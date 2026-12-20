jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { createExecutionIdentity } from '@xpert-ai/server-core'
import { managedPipelineFixture } from '../runtime/testing/pipeline-managed.fixture'
import { ProjectPipelineNodeEntity } from '../persistence/pipeline.entity'
import { currentInspectionRun, pipelineNotificationNodes } from './pipeline-notification-title'
import { ReadPipelineNotificationHandler } from '../../queries/handlers/read-pipeline-notification.handler'
import { UserNotificationEntity } from '../../../user-notification/notification.entities'
import { XpertProjectAccessService } from '../../services/project-access.service'

const integration = process.env.XPERT_PIPELINE_TEST_DATABASE_URL ? describe : describe.skip
integration('scoped pipeline notification subjects', () => {
    const f = managedPipelineFixture()
    async function launch() {
        const { bindingId } = await f.start.configure(f.context, {
            requestId: randomUUID(),
            configuration: f.configuration
        })
        await f.start.start(
            f.context,
            {
                bindingId,
                context: 'document',
                triggerKey: randomUUID(),
                title: 'Delivery · v1'
            },
            { userId: f.context.actor.userId }
        )
        const [op] = await f.operations()
        return op
    }
    it('only displays current inspection runs and labels from the exact scoped round', async () => {
        const op = await launch()
        const node = await f.db.manager.findOneByOrFail(ProjectPipelineNodeEntity, { id: op.nodeInstanceId })
        const manager = f.db.manager
        expect(await currentInspectionRun(manager, op)).toEqual({ title: 'Delivery · v1' })
        expect(await currentInspectionRun(manager, { ...op, roundId: randomUUID() })).toBeUndefined()
        const title = await pipelineNotificationNodes(manager, op, [op, op])
        expect(title(op.projectId, op)).toBe(node.projection.title)
        expect(title(randomUUID(), op)).toBeUndefined()
        const mismatch = await pipelineNotificationNodes(manager, op, [{ ...op, projectId: randomUUID() }])
        expect(mismatch(op.projectId, op)).toBeUndefined()
        expect(title(op.projectId, { ...op, runId: randomUUID() })).toBeUndefined()
        expect(title(op.projectId, { ...op, roundId: randomUUID() })).toBeUndefined()
        for (const scope of [
            { ...op, organizationId: randomUUID() },
            { ...op, tenantId: randomUUID() }
        ]) {
            const other = await pipelineNotificationNodes(manager, scope, [op])
            expect(other(op.projectId, op)).toBeUndefined()
            expect(await currentInspectionRun(manager, scope)).toBeUndefined()
        }
    })
    it('projects an authorized error page with one label query and skips it entirely for denied pages', async () => {
        const op = await launch()
        f.execute.mockResolvedValue({ status: 'failed', receiptKey: 'failure', code: 'REPORT_FAILED' })
        await f.request(() => f.runner.run(f.context, op.id))
        const { tenantId, userId, organizationId } = f.context.actor
        const { source } = await f.db.getRepository(UserNotificationEntity).findOneByOrFail({ userId })
        if (source.type !== 'project_pipeline') throw new Error('expected pipeline notice')
        const node = await f.db.manager.findOneByOrFail(ProjectPipelineNodeEntity, { id: op.nodeInstanceId })
        const readableProjects = jest.fn().mockResolvedValue([{ project: { id: op.projectId } }])
        const module = await Test.createTestingModule({
            providers: [
                ReadPipelineNotificationHandler,
                { provide: DataSource, useValue: f.db },
                {
                    provide: CommandBus,
                    useValue: {
                        execute: async () =>
                            createExecutionIdentity(
                                { id: userId, tenantId, isActive: true },
                                { kind: 'user', ...f.context.actor }
                            )
                    }
                },
                { provide: QueryBus, useValue: {} },
                { provide: XpertProjectAccessService, useValue: { readableProjects } }
            ]
        }).compile()
        const handler = module.get(ReadPipelineNotificationHandler)
        const page = () =>
            f.request(() =>
                handler.read(
                    { tenantId, userId },
                    Array.from({ length: 30 }, () => source),
                    organizationId
                )
            )
        const sql = jest.spyOn(f.db.logger, 'logQuery')
        const labels = () => sql.mock.calls.filter(([query]) => query.includes('xpert_project_pipeline_node'))
        try {
            const results = await page()
            expect(results).toHaveLength(30)
            expect(
                results.every((result) =>
                    result?.presentation.title.startsWith('Delivery · v1 · ' + node.projection.title + ' · ')
                )
            ).toBe(true)
            expect(labels()).toHaveLength(1)
            expect(labels()[0][0]).toContain("->> 'title'")
            sql.mockClear()
            readableProjects.mockResolvedValue([])
            expect((await page()).every((result) => result === null)).toBe(true)
            expect(labels()).toHaveLength(0)
        } finally {
            sql.mockRestore()
            await module.close()
        }
    })
})
