import { randomUUID } from 'node:crypto'
import { ProjectPipelineCatalogService } from './pipeline/configuration/pipeline-catalog.service'
import { ScheduleTaskStatus } from '@xpert-ai/contracts'
import { RequestContext, ProjectTypeProviderRegistry } from '@xpert-ai/plugin-sdk'
import { PluginApplicationInstallation } from '../plugin-resource/plugin-application-installation.entity'
import { XpertProjectTypeService } from './services/project-type.service'
import { IUser, IXpert } from '@xpert-ai/contracts'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { Brackets, EntityManager, Repository, WhereExpressionBuilder, DataSource, EntitySchema } from 'typeorm'
import { ConnectorService } from '../connector/connector.service'
import { PublishedXpertAccessService } from '../xpert/published-access/index'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'
import { XpertWorkspaceService } from '../xpert-workspace/workspace.service'
import { XpertProject } from './entities/project.entity'
import { XpertProjectService } from './project.service'
import { XpertProjectAccessService } from './services/project-access.service'
import { XpertProjectContentService } from './services/project-content.service'
import { XpertProjectTaskService } from './services'
import { XpertProjectXpertBindingService } from './services/project-xpert-binding.service'
import { GetOwnedStorageFileQuery } from '../file-understanding/queries'

describe('XpertProjectService collaboration access', () => {
    beforeEach(() => {
        jest.restoreAllMocks()
        jest.clearAllMocks()
    })

    it('requires an owner-checked public visibility update to switch workbench-only sharing', async () => {
        const project = Object.assign(new XpertProject(), { id: 'p', isPublic: false, settings: { mode: 'plan' } })
        const update = jest.fn().mockResolvedValue({ affected: 1 })
        const assertCanChangeVisibility = jest.fn().mockResolvedValue({ id: 'p', ownerId: 'owner' })
        const service = createService({ update } as never, { assertCanChangeVisibility } as never)
        jest.spyOn(service, 'findOne').mockResolvedValue(project)
        await expect(service.update('p', { publicWorkbenchOnly: false })).rejects.toThrow()
        expect(update).not.toHaveBeenCalled()
        await service.update('p', {
            isPublic: true,
            publicWorkbenchOnly: true,
            expectedIsPublic: false,
            expectedPublicWorkbenchOnly: false
        })
        expect(assertCanChangeVisibility).toHaveBeenCalledWith('p', true)
        expect(update).toHaveBeenCalledWith(expect.objectContaining({ id: 'p', ownerId: 'owner' }), {
            isPublic: true,
            settings: { mode: 'plan', publicWorkbenchOnly: true }
        })
    })

    it('cannot restore a revoked share when an editor saves a stale description', async () => {
        const identity = { id: 'p', tenantId: 't', organizationId: 'o', ownerId: 'owner', status: 'active' }
        const project = Object.assign(new XpertProject(), identity, { isPublic: true })
        const stale = Object.assign(new XpertProject(), project)
        const update = jest.fn(async (_where, patch) => {
            Object.assign(project, patch)
            return { affected: 1 }
        })
        const assertCanChangeVisibility = jest.fn().mockResolvedValue(identity)
        const service = createService({ update } as never, { assertCanChangeVisibility } as never)
        const find = jest.spyOn(service, 'findOne').mockResolvedValue(project)
        await expect(service.update('p', { isPublic: false })).resolves.toMatchObject({ isPublic: false })
        expect(update).toHaveBeenCalledWith(expect.objectContaining(identity), { isPublic: false })
        find.mockResolvedValueOnce(stale)
        await expect(service.update('p', { description: 'edited' })).resolves.toMatchObject({
            isPublic: false,
            description: 'edited'
        })
        expect(update.mock.calls[1][1]).toEqual({ description: 'edited' })
        expect(assertCanChangeVisibility.mock.calls).toEqual([['p', false]])
    })

    it('rejects unauthorized changes and fails closed if ownership changes before the atomic update', async () => {
        const project = Object.assign(new XpertProject(), { id: 'p', isPublic: false })
        const update = jest.fn().mockResolvedValue({ affected: 0 })
        const assertCanChangeVisibility = jest
            .fn()
            .mockRejectedValueOnce(new Error('owner required'))
            .mockResolvedValue({ id: 'p', ownerId: 'previous' })
        const service = createService({ update } as never, { assertCanChangeVisibility } as never)
        jest.spyOn(service, 'findOne').mockResolvedValue(project)
        await expect(service.update('p', { isPublic: true })).rejects.toThrow('owner required')
        expect(update).not.toHaveBeenCalled()
        await expect(service.update('p', { isPublic: true, description: 'edit' })).rejects.toThrow('Forbidden')
        expect(update).toHaveBeenCalledWith(expect.objectContaining({ ownerId: 'previous' }), {
            isPublic: true,
            description: 'edit'
        })
        expect(project.isPublic).toBe(false)
    })

    const url = process.env.XPERT_EXECUTION_TEST_DATABASE_URL
    const integration = url ? it : it.skip
    integration('persists visibility and ordinary edits independently under PostgreSQL', async () => {
        if (!new URL(url).pathname.startsWith('/xpert_execution_test_')) throw Error('Dedicated test database required')
        const schema = 'project_visibility_' + randomUUID().replace(/-/g, '')
        const entity = new EntitySchema<XpertProject>({
            name: 'VisibilityProject',
            columns: {
                id: { type: String, primary: true },
                ownerId: { type: String },
                tenantId: { type: String },
                organizationId: { type: String },
                status: { type: String },
                isPublic: { type: Boolean, default: false },
                settings: { type: 'json', nullable: true },
                description: { type: String }
            }
        })
        const db = await new DataSource({ type: 'postgres', url, schema, entities: [entity] }).initialize()
        try {
            await db.query(`CREATE SCHEMA ${schema}`)
            await db.synchronize()
            const repository = db.getRepository<XpertProject>('VisibilityProject')
            const identity = {
                id: 'p',
                tenantId: 't',
                organizationId: 'o',
                ownerId: 'owner',
                status: 'active'
            } as const
            await repository.insert({ ...identity, description: 'first' })
            const service = createService(repository, {
                assertCanChangeVisibility: jest.fn().mockResolvedValue(identity)
            } as never)
            const find = jest
                .spyOn(service, 'findOne')
                .mockImplementation(() => repository.findOneByOrFail({ id: 'p' }))
            const stale = await service.update('p', { isPublic: true })
            expect(stale.isPublic).toBe(true)
            await service.update('p', { isPublic: false })
            find.mockResolvedValueOnce(stale)
            await service.update('p', { description: 'edited' })
            expect(await repository.findOneByOrFail({ id: 'p' })).toMatchObject({
                description: 'edited',
                isPublic: false
            })
            const previous = await service.update('p', { settings: { mode: 'plan' } })
            await service.update('p', {
                isPublic: true,
                publicWorkbenchOnly: true,
                expectedIsPublic: false,
                expectedPublicWorkbenchOnly: false
            })
            find.mockResolvedValueOnce(previous)
            await expect(service.update('p', { settings: { mode: '' } })).rejects.toThrow('Forbidden')
            expect((await repository.findOneByOrFail({ id: 'p' })).settings).toMatchObject({
                mode: 'plan',
                publicWorkbenchOnly: true
            })
            // The owner closes sharing after the service has read its original snapshot.
            const beforeClose = await service.findOne('p')
            await service.update('p', { isPublic: false })
            const oldDialog = {
                isPublic: true,
                publicWorkbenchOnly: false,
                expectedIsPublic: true,
                expectedPublicWorkbenchOnly: true
            }
            find.mockResolvedValueOnce(beforeClose)
            await expect(service.update('p', oldDialog)).rejects.toMatchObject({ status: 409 })
            // A second submit starts after the owner has already closed sharing.
            await expect(service.update('p', oldDialog)).rejects.toMatchObject({ status: 409 })
            await expect(
                service.update('p', { ...oldDialog, expectedIsPublic: false, expectedPublicWorkbenchOnly: false })
            ).rejects.toMatchObject({ status: 409 })
            await expect(service.update('p', { isPublic: true, publicWorkbenchOnly: false })).rejects.toMatchObject({
                status: 400
            })
            await expect(
                service.update('p', { ...oldDialog, expectedPublicWorkbenchOnly: undefined })
            ).rejects.toMatchObject({ status: 400 })
            expect(await repository.findOneByOrFail({ id: 'p' })).toMatchObject({
                isPublic: false,
                settings: { mode: 'plan', publicWorkbenchOnly: true }
            })
            const shareHistory = {
                isPublic: true,
                publicWorkbenchOnly: true,
                publicConversationHistory: true,
                expectedIsPublic: false,
                expectedPublicWorkbenchOnly: true,
                expectedPublicConversationHistory: false
            }
            const shared = await service.update('p', shareHistory)
            expect(shared.settings).toMatchObject({ mode: 'plan', publicConversationHistory: true })
            await expect(service.update('p', { ...shareHistory, expectedIsPublic: true })).rejects.toMatchObject({
                status: 409
            })
            await service.update('p', { isPublic: false })
            find.mockResolvedValueOnce(shared)
            await expect(service.update('p', { settings: { mode: '' } })).rejects.toThrow('Forbidden')
            await service.update('p', { isPublic: true })
            expect(await repository.findOneByOrFail({ id: 'p' })).toMatchObject({
                isPublic: true,
                settings: { mode: 'plan', publicWorkbenchOnly: true, publicConversationHistory: false }
            })
            await service.update('p', { isPublic: false })
            await repository.update({ id: 'p' }, { ownerId: 'changed' })
            await expect(service.update('p', { isPublic: true })).rejects.toThrow('Forbidden')
        } finally {
            await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
            await db.destroy()
        }
    })

    it('requires both Project/Xpert binding access and published Xpert run access', async () => {
        const project = { id: 'project-1' } as XpertProject
        const accessService = {
            assertCanUseXpert: jest.fn().mockResolvedValue({ project, role: 'member' })
        }
        const publishedXpertAccess = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({ id: 'xpert-1' })
        }
        const service = createService(
            {} as Repository<XpertProject>,
            accessService as unknown as XpertProjectAccessService,
            publishedXpertAccess as unknown as PublishedXpertAccessService
        )

        await expect(service.assertRuntimeAccess(project.id, 'xpert-1')).resolves.toBe(project)

        expect(accessService.assertCanUseXpert).toHaveBeenCalledWith(project.id, 'xpert-1')
        expect(publishedXpertAccess.getAccessiblePublishedXpert).toHaveBeenCalledWith('xpert-1')
    })

    it('lists Projects only through owner or active membership and returns the database count', async () => {
        const queryBuilder = {
            leftJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            setParameters: jest.fn().mockReturnThis(),
            skip: jest.fn().mockReturnThis(),
            take: jest.fn().mockReturnThis(),
            getManyAndCount: jest.fn().mockResolvedValue([[{ id: 'project-1' }], 7])
        }
        const repository = { createQueryBuilder: jest.fn().mockReturnValue(queryBuilder) }
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: 'user-1', tenantId: 'tenant-1' } as IUser)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        const service = createService(repository as unknown as Repository<XpertProject>)

        await expect(
            service.findAllMy({ take: 10, skip: 0, order: {}, where: {}, withDeleted: false })
        ).resolves.toEqual({
            items: [{ id: 'project-1' }],
            total: 7
        })

        expect(queryBuilder.leftJoin).toHaveBeenCalledWith(
            'project.memberships',
            'membership',
            'membership.userId = :userId AND membership.deletedAt IS NULL AND membership.removedAt IS NULL'
        )
        const accessBoundary = queryBuilder.andWhere.mock.calls[0][0]
        expect(accessBoundary).toBeInstanceOf(Brackets)
        const expression = { where: jest.fn().mockReturnThis(), orWhere: jest.fn().mockReturnThis() }
        accessBoundary.whereFactory(expression as unknown as WhereExpressionBuilder)
        expect(expression.where).toHaveBeenCalledWith('project.ownerId = :userId')
        expect(expression.orWhere).toHaveBeenCalledWith('membership.userId = :userId')
    })

    it('stores the current published Xpert when a historical version is selected', async () => {
        const legacy = {
            id: 'xpert-v1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            workspaceId: 'workspace-1',
            type: 'agent',
            slug: 'demo',
            latest: false
        } as IXpert
        const current = { ...legacy, id: 'xpert-current', latest: true }
        const project = {
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            xperts: []
        } as XpertProject
        const repository = { save: jest.fn(async (entity: XpertProject) => entity) }
        const accessService = { assertCanManage: jest.fn().mockResolvedValue({ project }) }
        const publishedXpertAccess = {
            getAccessiblePublishedXpert: jest.fn(async (id: string) => (id === legacy.id ? legacy : current))
        }
        const bindingService = {
            changeMembers: (
                _id: string,
                change: (row: XpertProject, manager: Partial<EntityManager>) => Promise<XpertProject>
            ) => change(project, { getRepository: jest.fn().mockReturnValue(repository) }),
            resolveCurrent: jest.fn().mockResolvedValue(current),
            normalize: jest.fn(async (entity: XpertProject) => entity),
            contains: jest.fn().mockReturnValue(false)
        }
        const service = createService(
            repository as unknown as Repository<XpertProject>,
            accessService as unknown as XpertProjectAccessService,
            publishedXpertAccess as unknown as PublishedXpertAccessService,
            bindingService as unknown as XpertProjectXpertBindingService
        )
        jest.spyOn(service, 'findOne').mockResolvedValue(project)

        await expect(service.addXpert(project.id, legacy.id)).resolves.toBe(project)

        expect(project.xperts).toEqual([current])
        expect(repository.save).toHaveBeenCalledWith({
            id: project.id,
            xperts: project.xperts,
            updatedAt: expect.any(Date)
        })
    })

    it('rechecks manager authority and catalog visibility before binding an expert through an Assistant view', async () => {
        const project = { id: 'project-1', organizationId: 'org-1', xperts: [] } as XpertProject
        const repository = { save: jest.fn() }
        const access = {
            assertCanManage: jest.fn().mockRejectedValueOnce(Error('manager required')).mockResolvedValue({ project })
        }
        const catalog = {
            getAccessiblePublishedResource: jest
                .fn()
                .mockResolvedValueOnce({ id: 'previous', organizationId: 'org-1' })
                .mockRejectedValueOnce(Error('not accessible'))
        }
        const bindings = { resolveCurrent: jest.fn().mockResolvedValue({ id: 'latest' }) }
        const service = createService(
            repository as unknown as Repository<XpertProject>,
            access as unknown as XpertProjectAccessService,
            catalog as unknown as PublishedXpertAccessService,
            bindings as unknown as XpertProjectXpertBindingService
        )
        jest.spyOn(service, 'findOne').mockResolvedValue(project)
        await expect(service.listProjectExpertCandidates(project.id, 1, '', 'view-parent')).rejects.toThrow(
            'manager required'
        )
        await expect(service.addXpert(project.id, 'previous', 'view-parent')).rejects.toThrow('not accessible')
        expect(catalog.getAccessiblePublishedResource.mock.calls).toEqual([
            ['previous', 'view-parent'],
            ['latest', 'view-parent']
        ])
        expect(repository.save).not.toHaveBeenCalled()
    })

    it('pauses schedules when a Project Xpert is removed', async () => {
        const project = {
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            settings: { mode: 'plan', defaultAssistantId: 'xpert-old' },
            xperts: [{ id: 'xpert-current' }]
        } as XpertProject
        const pauseSchedules = jest.fn()
        const repository = {
            save: jest.fn(async (entity: XpertProject) => entity),
            update: pauseSchedules
        }
        const accessService = { assertCanManage: jest.fn().mockResolvedValue({ project }) }
        const bindingService = {
            changeMembers: (
                _id: string,
                change: (row: XpertProject, manager: Partial<EntityManager>) => Promise<XpertProject>
            ) => change(project, { getRepository: jest.fn().mockReturnValue(repository) }),
            resolveCurrentById: jest.fn().mockResolvedValue({ id: 'xpert-current' }),
            isSameXpert: jest.fn().mockReturnValue(true)
        }
        const eventEmitter = { emitAsync: jest.fn().mockResolvedValue([]) }
        const service = createService(
            repository as unknown as Repository<XpertProject>,
            accessService as unknown as XpertProjectAccessService,
            undefined,
            bindingService as unknown as XpertProjectXpertBindingService,
            undefined,
            undefined,
            eventEmitter as unknown as EventEmitter2
        )
        jest.spyOn(service, 'findOne').mockResolvedValue(project)

        await service.removeXpert(project.id, 'xpert-old')
        expect(project.settings).toEqual({ mode: 'plan' })

        expect(pauseSchedules).toHaveBeenCalledWith(
            expect.objectContaining({ projectId: project.id }),
            expect.objectContaining({ status: ScheduleTaskStatus.PAUSED })
        )
    })

    it('authorizes new Project attachments through the owned StorageFile query', async () => {
        const existing = { id: 'storage-existing' }
        const canonical = { id: 'storage-new', createdById: 'user-1' }
        const project = { id: 'project-1', attachments: [existing] } as XpertProject
        const repository = { save: jest.fn() }
        const queryBus = { execute: jest.fn().mockResolvedValue(canonical) }
        const service = createService(repository as never, undefined, undefined, undefined, queryBus as never)
        jest.spyOn(service, 'findOne').mockResolvedValue(project)

        await service.addAttachments(project.id, [existing.id, canonical.id])

        expect(queryBus.execute).toHaveBeenCalledWith(expect.any(GetOwnedStorageFileQuery))
        expect((queryBus.execute.mock.calls[0][0] as GetOwnedStorageFileQuery).storageFileId).toBe(canonical.id)
        expect(project.attachments).toEqual([existing, canonical])
        expect(repository.save).toHaveBeenCalledWith(project)
    })

    it('cleans Project Connector bindings before deleting the Project', async () => {
        const projectRepository = {
            delete: jest.fn().mockResolvedValue({ affected: 1, raw: [] })
        }
        const manager = {
            getRepository: jest.fn().mockReturnValue(projectRepository)
        }
        const repository = {
            manager: {
                transaction: jest.fn(async (callback: (entityManager: EntityManager) => Promise<unknown>) =>
                    callback(manager as unknown as EntityManager)
                )
            }
        }
        const connectorService = {
            deleteProjectBindings: jest.fn().mockResolvedValue(undefined)
        }
        const service = createService(
            repository as unknown as Repository<XpertProject>,
            undefined,
            undefined,
            undefined,
            undefined,
            connectorService as unknown as ConnectorService
        )
        jest.spyOn(service, 'findOne').mockResolvedValue({ id: 'project-1', tenantId: 'tenant-1' } as XpertProject)

        await service.deleteProject('project-1')

        expect(connectorService.deleteProjectBindings).toHaveBeenCalledWith(
            { projectId: 'project-1', tenantId: 'tenant-1' },
            manager
        )
        expect(projectRepository.delete).toHaveBeenCalledWith({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: expect.anything()
        })
        expect(connectorService.deleteProjectBindings.mock.invocationCallOrder[0]).toBeLessThan(
            projectRepository.delete.mock.invocationCallOrder[0]
        )
    })

    it('cleans Project Connector bindings before soft-deleting the Project', async () => {
        const project = { id: 'project-1', tenantId: 'tenant-1' } as XpertProject
        const projectRepository = {
            softRemove: jest.fn().mockResolvedValue(project)
        }
        const manager = {
            getRepository: jest.fn().mockReturnValue(projectRepository)
        }
        const repository = {
            manager: {
                transaction: jest.fn(async (callback: (entityManager: EntityManager) => Promise<unknown>) =>
                    callback(manager as unknown as EntityManager)
                )
            }
        }
        const connectorService = {
            deleteProjectBindings: jest.fn().mockResolvedValue(undefined)
        }
        const service = createService(
            repository as unknown as Repository<XpertProject>,
            undefined,
            undefined,
            undefined,
            undefined,
            connectorService as unknown as ConnectorService
        )
        jest.spyOn(service, 'findOne').mockResolvedValue(project)

        await service.softRemoveProject(project.id)

        expect(connectorService.deleteProjectBindings).toHaveBeenCalledWith(
            { projectId: project.id, tenantId: project.tenantId },
            manager
        )
        expect(projectRepository.softRemove).toHaveBeenCalledWith(project)
        expect(connectorService.deleteProjectBindings.mock.invocationCallOrder[0]).toBeLessThan(
            projectRepository.softRemove.mock.invocationCallOrder[0]
        )
    })
})

function createService(
    repository: Repository<XpertProject>,
    accessService: XpertProjectAccessService = {} as XpertProjectAccessService,
    publishedXpertAccess: PublishedXpertAccessService = {} as PublishedXpertAccessService,
    xpertBindingService: XpertProjectXpertBindingService = {
        resolveCurrent: async (xpert: IXpert) => xpert,
        normalize: async (project: XpertProject) => project,
        contains: (project: XpertProject, xpert: IXpert) =>
            project.xperts?.some((linkedXpert) => linkedXpert.id === xpert.id) ?? false
    } as unknown as XpertProjectXpertBindingService,
    queryBus: QueryBus = {} as QueryBus,
    connectorService: ConnectorService = {} as ConnectorService,
    eventEmitter: EventEmitter2 = {} as EventEmitter2
) {
    return new XpertProjectService(
        repository,
        {} as CommandBus,
        queryBus,
        {} as XpertProjectTaskService,
        accessService,
        { initialize: jest.fn() } as unknown as XpertProjectContentService,
        publishedXpertAccess,
        connectorService,
        xpertBindingService,
        projectTypeTestService(),
        { configureApplicationDefaults: jest.fn() } as unknown as ProjectPipelineCatalogService,
        {} as never
    )
}

function projectTypeTestService() {
    return new XpertProjectTypeService(
        {} as ProjectTypeProviderRegistry,
        {} as Repository<PluginApplicationInstallation>,
        {} as XpertProjectAccessService,
        {} as PublishedXpertAccessService
    )
}
