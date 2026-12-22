import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { ConflictException } from '@nestjs/common'
import { DataSource, EntitySchema } from 'typeorm'
import { AppPlatformDelivery } from '../../../plugin-resource/app-platform/app-platform-delivery.entity'
import { XpertProject } from '../../entities/project.entity'
import { XpertProjectActivity } from '../../entities/project-activity.entity'
import { XpertProjectPlan } from '../../entities/project-plan.entity'
import { XpertProjectMilestone } from '../../entities/project-milestone.entity'
import { XpertProjectContentService } from '../../services/project-content.service'
import { ProjectPipelineCatalogService } from '../configuration/pipeline-catalog.service'
import { pipelineDigest } from '../persistence/pipeline-identity'
import { ProjectSetupPreviewService } from './setup-preview.service'
import { ProjectPipelineSetupService } from './project-setup.service'
import { setupId } from './setup-selection'

const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
jest.mock('@xpert-ai/plugin-sdk', () => ({
    RequestContext: {
        currentTenantId: () => actor.tenantId,
        currentUserId: () => actor.userId,
        getOrganizationId: () => actor.organizationId,
        currentUser: () => ({ tenantId: actor.tenantId, id: actor.userId })
    }
}))
jest.mock('../../services/project-installation', () => ({ lockProjectInstallation: jest.fn() }))
jest.mock('../../services/project-external-assistants', () => ({ requiredProjectText: (value: string) => value }))
jest.mock('./setup-preview.service', () => ({ ProjectSetupPreviewService: class {}, setupActor: () => actor }))
jest.mock('../../services/project-content.service', () => ({ XpertProjectContentService: class {} }))
jest.mock('../configuration/pipeline-catalog.service', () => ({ ProjectPipelineCatalogService: class {} }))
jest.mock('../../entities/project.entity', () => ({ XpertProject: class XpertProject {} }))
jest.mock('../../entities/project-plan.entity', () => ({ XpertProjectPlan: class XpertProjectPlan {} }))
jest.mock('../../entities/project-milestone.entity', () => ({ XpertProjectMilestone: class XpertProjectMilestone {} }))
jest.mock('../../entities/project-activity.entity', () => ({ XpertProjectActivity: class XpertProjectActivity {} }))
jest.mock('../../../plugin-resource/app-platform/app-platform-delivery.entity', () => ({
    AppPlatformDelivery: class AppPlatformDelivery {}
}))

// Project storage and locks are real. Discovery, filesystem and catalog are independent failure boundaries.
const url = process.env.XPERT_EXECUTION_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const uuid = { type: 'uuid' as const }
const id = { ...uuid, primary: true }
const child = {
    id: { ...id, generated: 'uuid' as const },
    projectId: uuid,
    tenantId: uuid,
    organizationId: uuid,
    createdById: uuid
}
const entities = [
    new EntitySchema({ name: 'SetupAssistant', columns: { id } }),
    new EntitySchema<XpertProject>({
        name: 'XpertProject',
        target: XpertProject,
        columns: {
            id,
            tenantId: uuid,
            organizationId: uuid,
            createdById: uuid,
            ownerId: uuid,
            name: { type: String },
            description: { type: String, nullable: true },
            settings: { type: 'jsonb', nullable: true },
            applicationInstallationId: uuid
        },
        relations: { xperts: { type: 'many-to-many', target: 'SetupAssistant', joinTable: { name: 'setup_members' } } }
    }),
    new EntitySchema({
        name: 'XpertProjectPlan',
        target: XpertProjectPlan,
        columns: { ...child, name: { type: String } }
    }),
    new EntitySchema({
        name: 'XpertProjectMilestone',
        target: XpertProjectMilestone,
        columns: { ...child, planId: uuid, name: { type: String } }
    }),
    new EntitySchema({
        name: 'XpertProjectActivity',
        target: XpertProjectActivity,
        columns: { ...child, type: { type: String } }
    }),
    new EntitySchema({
        name: 'AppPlatformDelivery',
        target: AppPlatformDelivery,
        columns: { id, tenantId: uuid, userId: uuid, configuration: { type: 'jsonb' } }
    }),
    new EntitySchema({
        name: 'PurgeBarrier',
        tableName: 'xpert_project_purge',
        columns: {
            projectId: id,
            tenantId: uuid,
            organizationId: uuid,
            xpertId: uuid,
            ownerId: uuid,
            completedAt: { type: 'timestamptz', nullable: true }
        }
    })
]

integration('project setup transaction', () => {
    const schema = 'setup_' + randomUUID().replaceAll('-', '')
    let db: DataSource, service: ProjectPipelineSetupService
    const entryXpertId = randomUUID(),
        bindingId = randomUUID(),
        installationId = randomUUID()
    const configuration = { template: { key: 'local' }, binding: { version: 1 } }
    const previewDigest = 'd'.repeat(64),
        settings = { parameters: {} }
    const additions = [{ id: entryXpertId }, { id: randomUUID() }]
    const input = () => ({
        name: 'Example',
        projectType: { applicationKey: 'sample:app', projectTypeKey: 'coding' },
        entryXpertId,
        requestId: randomUUID(),
        choice: { sopKey: 'sample@1', templateRef: 'sample@1.0', contributionKey: 'sample' },
        previewDigest,
        appointmentIds: {},
        initialSettings: settings
    })
    const initialPipeline = {
        expectedConfigurationDigest: pipelineDigest(configuration),
        expectedBindingId: bindingId,
        settings
    }
    const source = {
        installationId,
        additions,
        type: { binding: { kind: 'project' } },
        preview: { previewDigest, appointmentIds: {}, initialPipeline }
    }
    const resolve = jest.fn().mockResolvedValue(source)
    const initialize = jest.fn().mockResolvedValue(undefined)
    const configure = jest.fn().mockResolvedValue({ bindingId, revision: 1, definitionDigest: 'a'.repeat(64) })
    const binding = jest.fn().mockResolvedValue({ id: bindingId, revision: 1, configuration })
    beforeAll(async () => {
        if (!url || !new URL(url).pathname.startsWith('/xpert_execution_test_'))
            throw Error('Dedicated test database required')
        db = await new DataSource({
            type: 'postgres',
            url,
            entities,
            schema,
            extra: { options: '-c search_path=' + schema + ',public' }
        }).initialize()
        await db.query(`CREATE SCHEMA ${schema}`)
        await db.synchronize()
        await db.getRepository('SetupAssistant').insert(additions)
        const module = await Test.createTestingModule({
            providers: [
                ProjectPipelineSetupService,
                {
                    provide: ProjectSetupPreviewService,
                    useValue: { projects: db.getRepository(XpertProject), resolve }
                },
                { provide: XpertProjectContentService, useValue: { initialize } },
                { provide: ProjectPipelineCatalogService, useValue: { configure, binding } }
            ]
        }).compile()
        service = module.get(ProjectPipelineSetupService)
    })
    beforeEach(() => jest.clearAllMocks())
    afterAll(async () => {
        if (db?.isInitialized) {
            await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
            await db.destroy()
        }
    })
    const counts = async (requestId: string) => {
        const projectId = setupId(actor, requestId)
        const project = await db
            .getRepository(XpertProject)
            .findOne({ where: { id: projectId }, relations: ['xperts'] })
        return [
            Number(!!project),
            project?.xperts.length ?? 0,
            await db.getRepository(XpertProjectPlan).countBy({ projectId }),
            await db.getRepository(XpertProjectMilestone).countBy({ projectId }),
            await db.getRepository(XpertProjectActivity).countBy({ projectId })
        ]
    }
    it('persists the directory goal and management mode with a configured project', async () => {
        const result = await service.create({ ...input(), description: 'Project goal', managementMode: 'advanced' })
        expect(await db.getRepository(XpertProject).findOneByOrFail({ id: result.projectId })).toMatchObject({
            description: 'Project goal',
            settings: { managementMode: 'advanced' }
        })
    })
    it('commits one complete project for concurrent confirmations of the same intent', async () => {
        const value = input()
        const results = await Promise.allSettled([service.create(value), service.create(value)])
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
        expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: expect.any(ConflictException) })
        expect(await counts(value.requestId)).toEqual([1, 2, 1, 1, 1])
        expect(initialize).toHaveBeenCalledTimes(1)
        expect(configure).toHaveBeenCalledTimes(1)
    })
    it('rolls back when the membership foreign key no longer exists', async () => {
        const value = input()
        resolve.mockResolvedValueOnce({ ...source, additions: [...additions, { id: randomUUID() }] })
        await expect(service.create(value)).rejects.toMatchObject({ code: '23503' })
        expect(await counts(value.requestId)).toEqual([0, 0, 0, 0, 0])
        expect(initialize).not.toHaveBeenCalled()
    })
    it('rolls back the project, roster, and defaults when activity persistence fails', async () => {
        const value = input()
        await db.query(
            `ALTER TABLE ${schema}.xpert_project_activity ADD CONSTRAINT block_activity CHECK ("projectId" <> '${setupId(actor, value.requestId)}')`
        )
        await expect(service.create(value)).rejects.toMatchObject({ code: '23514' })
        expect(await counts(value.requestId)).toEqual([0, 0, 0, 0, 0])
        expect(initialize).not.toHaveBeenCalled()
    })
    it('retains the project and skips configuration when initialization fails', async () => {
        const value = input()
        initialize.mockRejectedValueOnce(new Error('Storage unavailable'))
        await expect(service.create(value)).resolves.toMatchObject({
            initializationPending: true,
            pipeline: { status: 'not_attempted' }
        })
        expect(configure).not.toHaveBeenCalled()
        expect(await counts(value.requestId)).toEqual([1, 2, 1, 1, 1])
    })
    it.each(['rejected', 'unknown', 'mismatch'])(
        'retains the committed project and never retries after %s',
        async (cause) => {
            const value = input()
            if (cause === 'mismatch')
                binding.mockResolvedValueOnce({
                    id: bindingId,
                    revision: 1,
                    configuration: { ...configuration, binding: { version: 2 } }
                })
            else
                configure.mockRejectedValueOnce(
                    cause === 'rejected' ? new ConflictException() : new Error('Connection closed')
                )
            await expect(service.create(value)).resolves.toMatchObject({
                pipeline: { status: cause === 'rejected' ? 'rejected' : 'unknown' }
            })
            expect(configure).toHaveBeenCalledTimes(1)
            expect(await counts(value.requestId)).toEqual([1, 2, 1, 1, 1])
        }
    )
    it('serializes the last available project under an account limit', async () => {
        const used = await db.getRepository(XpertProject).count()
        await db.getRepository('AppPlatformDelivery').insert({
            id: randomUUID(),
            tenantId: actor.tenantId,
            userId: actor.userId,
            configuration: {
                environment: { plans: { default: { maxProjects: used + 1 } } },
                definition: { entitlements: { defaultPlanRef: 'default' } }
            }
        })
        const results = await Promise.allSettled([service.create(input()), service.create(input())])
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
        expect(await db.getRepository(XpertProject).count()).toBe(used + 1)
        expect(configure).toHaveBeenCalledTimes(1)
    })
})
