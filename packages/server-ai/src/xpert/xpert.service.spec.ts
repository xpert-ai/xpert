jest.mock('../xpert-workspace', () => ({
    MyXpertWorkspaceQuery: class MyXpertWorkspaceQuery {},
    XpertWorkspaceAccessService: class XpertWorkspaceAccessService {},
    XpertWorkspaceBaseService: class XpertWorkspaceBaseService {
        constructor(
            protected readonly repository: {
                create: (entity: unknown) => unknown
                findOne: (id: unknown) => unknown
                findAll: (filter?: unknown) => Promise<{ items: unknown[]; total: number }>
                save: (entity: unknown) => unknown
            },
            protected readonly workspaceAccessService?: {
                buildAccess: (workspace: unknown) => Promise<unknown>
            }
        ) {}

        async create(entity: unknown) {
            return await this.repository.save(this.repository.create(entity))
        }

        async findOne(id: unknown) {
            return await this.repository.findOne(id)
        }

        async findOneForRuntime(id: unknown) {
            return await this.repository.findOne(id)
        }

        async findAll(filter?: unknown) {
            return await this.repository.findAll(filter)
        }

        async save(entity: unknown) {
            return await this.repository.save(entity)
        }
    }
}))

jest.mock('./shared/types', () => ({
    EventNameXpertValidate: 'xpert.validate',
    XpertDraftValidateEvent: class XpertDraftValidateEvent {
        constructor(readonly draft: unknown) {}
    }
}))

import {
    DEFAULT_XPERT_WORKSPACE_DATA_SCOPE,
    type IApiPrincipal,
    SecretTokenBindingType,
    TagCategoryEnum,
    UserType
} from '@xpert-ai/contracts'
import { RequestContext as RuntimeRequestContext } from '@xpert-ai/plugin-sdk'
import { ResolveAssistantPrincipalCommand } from './assistant-principal/resolve-assistant-principal.command'
import { GetAccessiblePublishedXpertQuery } from './published-agent/get-accessible-published-xpert.query'
import { RequestContext } from '@xpert-ai/server-core'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { In, IsNull } from 'typeorm'
import { XpertPublishCommand } from './commands'
import { XpertService } from './xpert.service'
import { Xpert } from './xpert.entity'

describe('XpertService command facade', () => {
    it('blocks new runtime work for an archived expert while keeping authoring reads available', async () => {
        const f = createService()
        f.repository.findOne.mockResolvedValue({ id: 'archived', active: false })
        await expect(f.service.findOne('archived')).resolves.toMatchObject({ id: 'archived' })
        await expect(f.service.findOneForRuntime('archived')).rejects.toMatchObject({ status: 403 })
    })

    it('includes availability even when runtime callers request partial records', async () => {
        const f = createService()
        const read = jest.spyOn(Object.getPrototypeOf(XpertService.prototype), 'findOneForRuntime')
        f.repository.findOne.mockResolvedValue({ id: 'archived', active: false })
        await expect(f.service.findOneForRuntime('archived', { select: { id: true } })).rejects.toMatchObject({
            status: 403
        })
        expect(read).toHaveBeenLastCalledWith('archived', { select: { id: true, active: true } })
        await expect(f.service.findOneForRuntime({ where: { id: 'archived' }, select: ['id'] })).rejects.toMatchObject({
            status: 403
        })
        expect(read).toHaveBeenLastCalledWith({ where: { id: 'archived' }, select: ['id', 'active'] }, {})
    })
    afterEach(() => {
        jest.restoreAllMocks()
    })

    function createService() {
        const tagRepository = {
            find: jest.fn().mockResolvedValue([]),
            findOne: jest.fn().mockResolvedValue({ id: 'tag-1' })
        }
        const repository = {
            manager: { getRepository: jest.fn(() => tagRepository) },
            create: jest.fn((entity) => entity),
            findOne: jest.fn(),
            findAll: jest.fn().mockResolvedValue({ items: [], total: 0 }),
            findAndCount: jest.fn().mockResolvedValue([[], 0]),
            save: jest.fn(),
            find: jest.fn(),
            findOneBy: jest.fn(),
            count: jest.fn(),
            createQueryBuilder: jest.fn().mockReturnValue({
                innerJoin: jest.fn().mockReturnThis(),
                where: jest.fn().mockReturnThis(),
                andWhere: jest.fn().mockReturnThis(),
                getRawMany: jest.fn().mockResolvedValue([]),
                select: jest.fn().mockReturnThis(),
                getMany: jest.fn().mockResolvedValue([]),
                leftJoinAndSelect: jest.fn().mockReturnThis(),
                addOrderBy: jest.fn().mockReturnThis(),
                take: jest.fn().mockReturnThis()
            })
        }
        const storeService = {
            findAll: jest.fn()
        }
        const workspaceAccessService = {
            findAccessibleWorkspaces: jest.fn().mockResolvedValue([]),
            assertCanAuthor: jest.fn(),
            buildAccess: jest.fn(async (workspace: { id: string; organizationId?: string | null }) => ({
                workspace,
                capabilities: {
                    canRead: true,
                    canRun: true,
                    canWrite: workspace.organizationId === 'org-1',
                    canManage: false
                },
                isTenantShared: !workspace.organizationId
            }))
        }
        const commandBus = { execute: jest.fn().mockResolvedValue(undefined) }
        const queryBus = { execute: jest.fn() }
        const eventEmitter = { emitAsync: jest.fn().mockResolvedValue([]) }
        const triggerRegistry = { get: jest.fn(), list: jest.fn().mockReturnValue([]) }
        const sandboxService = { listProviders: jest.fn().mockReturnValue([]) }

        const sharing = {
            assertManage: jest.fn(),
            get: jest.fn(),
            setGroups: jest.fn(),
            getGroupAuthorizations: jest.fn(),
            updateGroupAuthorizations: jest.fn()
        }
        const service = new XpertService(
            repository as unknown as ConstructorParameters<typeof XpertService>[0],
            workspaceAccessService as unknown as ConstructorParameters<typeof XpertService>[1],
            commandBus as unknown as ConstructorParameters<typeof XpertService>[2],
            queryBus as unknown as ConstructorParameters<typeof XpertService>[3],
            eventEmitter as unknown as ConstructorParameters<typeof XpertService>[4],
            triggerRegistry as unknown as ConstructorParameters<typeof XpertService>[5],
            sandboxService as unknown as ConstructorParameters<typeof XpertService>[6],
            sharing as never
        )

        return {
            service,
            commandBus,
            repository,
            eventEmitter,
            triggerRegistry,
            queryBus,
            workspaceAccessService,
            tagRepository,
            sharing
        }
    }

    describe('organization automation runtime', () => {
        beforeEach(() => {
            jest.spyOn(RuntimeRequestContext, 'currentUser').mockReturnValue({
                id: 'automation',
                tenantId: 'tenant-1',
                type: UserType.COMMUNICATION
            })
            jest.spyOn(RuntimeRequestContext, 'currentTenantId').mockReturnValue('tenant-1')
            jest.spyOn(RuntimeRequestContext, 'getOrganizationId').mockReturnValue('org-1')
            jest.spyOn(RuntimeRequestContext, 'currentUserId').mockReturnValue('automation')
        })
        it('loads only the published Assistant authorized by the live grant without workspace authoring', async () => {
            const f = createService()
            f.commandBus.execute.mockResolvedValue(true)
            f.queryBus.execute.mockResolvedValue({ id: 'assistant', publishAt: new Date() })
            expect(await f.service.findOneForRuntime('assistant', { relations: ['agent'] })).toMatchObject({
                id: 'assistant'
            })
            expect(f.commandBus.execute).toHaveBeenCalledWith(
                new ResolveAssistantPrincipalCommand({
                    tenantId: 'tenant-1',
                    organizationId: 'org-1',
                    userId: 'automation'
                })
            )
            expect(f.queryBus.execute).toHaveBeenCalledWith(
                new GetAccessiblePublishedXpertQuery('assistant', ['agent'])
            )
            expect(f.repository.findOne).not.toHaveBeenCalled()
            expect(f.workspaceAccessService.assertCanAuthor).not.toHaveBeenCalled()
        })

        it('also blocks archived Assistants for an authorized automation principal', async () => {
            const f = createService()
            f.commandBus.execute.mockResolvedValue(true)
            f.queryBus.execute.mockResolvedValue({ id: 'assistant', active: false, publishAt: new Date() })
            await expect(f.service.findOneForRuntime('assistant')).rejects.toMatchObject({ status: 403 })
        })
        it('uses the public visitor’s published Assistant grant without requiring workspace membership', async () => {
            const f = createService()
            const principal: IApiPrincipal = {
                id: 'visitor',
                tenantId: 'tenant-1',
                type: UserType.COMMUNICATION,
                principalType: 'client_secret',
                clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
                resourceScope: { kind: 'assistant', xpertId: 'assistant' }
            }
            jest.spyOn(RuntimeRequestContext, 'currentUser').mockReturnValue(principal)
            jest.spyOn(RuntimeRequestContext, 'currentApiPrincipal').mockReturnValue(principal)
            f.queryBus.execute
                .mockResolvedValueOnce({ id: 'assistant' })
                .mockRejectedValueOnce(new ForbiddenException())
            await expect(f.service.findOneForRuntime('assistant')).resolves.toMatchObject({ id: 'assistant' })
            await expect(f.service.findOneForRuntime('other')).rejects.toMatchObject({ status: 403 })
            expect(f.workspaceAccessService.assertCanAuthor).not.toHaveBeenCalled()
        })
        it('does not fall back to workspace access for a revoked grant or an ungranted Assistant', async () => {
            const f = createService()
            f.commandBus.execute.mockRejectedValueOnce(new ForbiddenException())
            await expect(f.service.findOneForRuntime('assistant')).rejects.toMatchObject({ status: 403 })
            expect(f.queryBus.execute).not.toHaveBeenCalled()
            f.commandBus.execute.mockResolvedValue(true)
            f.queryBus.execute.mockRejectedValue(new ForbiddenException())
            await expect(f.service.findOneForRuntime('another-assistant')).rejects.toMatchObject({ status: 403 })
            expect(f.repository.findOne).not.toHaveBeenCalled()
        })
    })

    describe('tag usage names', () => {
        beforeEach(() => {
            jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
            jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        })

        it('returns only names and version status for visible associations, including historical records', async () => {
            const { service, repository, workspaceAccessService, tagRepository } = createService()
            workspaceAccessService.findAccessibleWorkspaces.mockResolvedValue([
                { id: 'allowed', tenantId: 'tenant-1', organizationId: 'org-1' },
                { id: 'other-org', tenantId: 'tenant-1', organizationId: 'org-2' },
                { id: 'other-tenant', tenantId: 'tenant-2', organizationId: 'org-1' }
            ])
            repository.findAndCount.mockResolvedValue([
                [
                    {
                        id: 'v2',
                        name: 'finance-agent',
                        title: ' Finance Assistant ',
                        version: 'v2',
                        latest: true,
                        draft: { secret: 'not for catalog' }
                    },
                    { id: 'v1', name: 'finance-agent', title: '', version: 'v1', latest: false, deletedAt: new Date() }
                ],
                2
            ])
            expect(await service.getTagUsage('tag-1')).toEqual({
                items: [
                    { id: 'v2', name: 'Finance Assistant', version: 'v2', latest: true, deleted: false },
                    { id: 'v1', name: 'finance-agent', version: 'v1', latest: false, deleted: true }
                ],
                total: 2
            })
            expect(tagRepository.findOne).toHaveBeenCalledWith({
                where: [
                    { id: 'tag-1', tenantId: 'tenant-1', organizationId: IsNull() },
                    { id: 'tag-1', tenantId: 'tenant-1', organizationId: 'org-1' }
                ],
                select: ['id']
            })
            expect(repository.findAndCount).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: [
                        {
                            tenantId: 'tenant-1',
                            organizationId: 'org-1',
                            tags: { id: 'tag-1' },
                            workspaceId: IsNull(),
                            createdById: 'user-1'
                        },
                        {
                            tenantId: 'tenant-1',
                            organizationId: 'org-1',
                            tags: { id: 'tag-1' },
                            workspaceId: In(['allowed'])
                        }
                    ],
                    withDeleted: true,
                    take: 20,
                    skip: 0
                })
            )
        })

        it('keeps tenant tag lookup tenant-only while using accessible organization workspaces for its associations', async () => {
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(undefined)
            const { service, repository, workspaceAccessService, tagRepository } = createService()
            workspaceAccessService.findAccessibleWorkspaces.mockResolvedValue([
                { id: 'member-workspace', tenantId: 'tenant-1', organizationId: 'org-1' }
            ])
            await service.getTagUsage('shared', 20)
            expect(tagRepository.findOne).toHaveBeenCalledWith({
                where: { id: 'shared', tenantId: 'tenant-1', organizationId: IsNull() },
                select: ['id']
            })
            expect(workspaceAccessService.findAccessibleWorkspaces).toHaveBeenCalledWith(undefined, {
                includeOrganizationWorkspacesInTenantScope: true
            })
            expect(repository.findAndCount).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: [
                        { tenantId: 'tenant-1', tags: { id: 'shared' }, workspaceId: IsNull(), createdById: 'user-1' },
                        { tenantId: 'tenant-1', tags: { id: 'shared' }, workspaceId: In(['member-workspace']) }
                    ],
                    skip: 20,
                    take: 20
                })
            )
        })

        it('does not fall back to all experts when no workspace is readable', async () => {
            const { service, repository } = createService()
            await service.getTagUsage('tag-1')
            expect(repository.findAndCount.mock.calls[0][0].where).toEqual([
                {
                    tenantId: 'tenant-1',
                    organizationId: 'org-1',
                    tags: { id: 'tag-1' },
                    workspaceId: IsNull(),
                    createdById: 'user-1'
                }
            ])
        })

        it('rejects unavailable tags before loading any expert names', async () => {
            const { service, repository, tagRepository, workspaceAccessService } = createService()
            tagRepository.findOne.mockResolvedValue(null)
            await expect(service.getTagUsage('other-scope')).rejects.toBeInstanceOf(NotFoundException)
            expect(workspaceAccessService.findAccessibleWorkspaces).not.toHaveBeenCalled()
            expect(repository.findAndCount).not.toHaveBeenCalled()
        })

        it('requires a signed-in tenant context', async () => {
            const { service, repository } = createService()
            jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(undefined)
            await expect(service.getTagUsage('tag-1')).rejects.toBeInstanceOf(ForbiddenException)
            expect(repository.findAndCount).not.toHaveBeenCalled()
        })

        it.each([-1, 0.5, NaN, Infinity])('rejects invalid page offset %s', async (skip) => {
            const { service, repository } = createService()
            await expect(service.getTagUsage('tag-1', skip)).rejects.toBeInstanceOf(BadRequestException)
            expect(repository.findAndCount).not.toHaveBeenCalled()
        })
    })

    it('rejects adding a stopped tag when saving an existing expert', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        const { service, repository, tagRepository } = createService()
        repository.findOne.mockResolvedValue({ id: 'xpert-1', tags: [] })
        tagRepository.find.mockResolvedValue([
            {
                id: '11111111-1111-4111-8111-111111111111',
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                category: 'xpert',
                isActive: false
            }
        ])

        await expect(
            service.updateXpert('xpert-1', {
                tags: [{ id: '11111111-1111-4111-8111-111111111111', isActive: true }]
            })
        ).rejects.toBeInstanceOf(BadRequestException)
        expect(repository.save).not.toHaveBeenCalled()
    })

    it.each(['create', 'save'] as const)('validates new tag IDs through %s too', async (method) => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        const { service, repository } = createService()
        const entity = { tags: [{ id: '11111111-1111-4111-8111-111111111111' }] } as Xpert
        await expect(service[method](entity)).rejects.toBeInstanceOf(BadRequestException)
        expect(repository.save).not.toHaveBeenCalled()
    })

    it('preserves stored retired tags on update and version backup but rejects them on a new expert', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        const { service, repository, tagRepository } = createService()
        const tags = [{ id: '11111111-1111-4111-8111-111111111111', isActive: false, category: TagCategoryEnum.XPERT }]
        repository.findOne.mockResolvedValue({ id: 'xpert-1', tags })
        repository.createQueryBuilder().getRawMany.mockResolvedValue(tags)
        repository.save.mockImplementation(async (entity: Xpert) => entity)

        await expect(service.updateXpert('xpert-1', { title: 'New title' })).resolves.toMatchObject({ tags })
        await expect(service.createVersionBackup({ tags, version: '1' }, 'xpert-1')).resolves.toMatchObject({ tags })
        expect(tagRepository.find).not.toHaveBeenCalled()
        expect(repository.save).toHaveBeenCalledTimes(2)
        await expect(service.create({ tags })).rejects.toBeInstanceOf(BadRequestException)
        expect(repository.save).toHaveBeenCalledTimes(2)
    })

    it('finds the xpert linked to a principal user in the current tenant', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        const { service, repository } = createService()
        const xpert = {
            id: 'xpert-1',
            name: 'Pipeline',
            title: 'Data Pipeline',
            tenantId: 'tenant-1',
            tenant: { name: 'Xpert AI' },
            organization: { name: 'Research' },
            workspace: { name: 'Automation' },
            userId: 'technical-user'
        }
        repository.findOne.mockResolvedValue(xpert)

        await expect(service.findByPrincipalUserId('technical-user')).resolves.toEqual({
            id: 'xpert-1',
            name: 'Pipeline',
            title: 'Data Pipeline',
            tenantName: 'Xpert AI',
            organizationName: 'Research',
            workspaceName: 'Automation'
        })
        expect(repository.findOne).toHaveBeenCalledWith({
            where: {
                tenantId: 'tenant-1',
                userId: 'technical-user'
            },
            relations: {
                organization: true,
                tenant: true,
                workspace: true
            },
            order: {
                latest: 'DESC',
                createdAt: 'DESC'
            }
        })
    })

    it('requires target workspace authoring access for an xpert draft', async () => {
        jest.spyOn(RuntimeRequestContext, 'currentUser').mockReturnValue({
            id: 'owner-1',
            tenantId: 'tenant-1',
            type: UserType.USER
        })
        jest.spyOn(RuntimeRequestContext, 'hasPermission').mockReturnValue(true)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        const { service, repository, workspaceAccessService } = createService()
        repository.findOne.mockResolvedValue({
            id: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            workspaceId: 'workspace-1',
            createdById: 'owner-1'
        })
        workspaceAccessService.assertCanAuthor.mockRejectedValue(new ForbiddenException('Access denied to workspace'))

        await expect(service.assertCanAuthorById('xpert-1')).rejects.toBeInstanceOf(ForbiddenException)
        expect(repository.findOne).toHaveBeenCalledWith({
            select: ['id', 'organizationId', 'workspaceId', 'createdById', 'businessAreaId'],
            where: {
                id: 'xpert-1',
                tenantId: 'tenant-1'
            }
        })
        expect(workspaceAccessService.assertCanAuthor).toHaveBeenCalledWith('workspace-1')
    })

    it('also requires authoring access when the resolved draft workspace differs from the persisted workspace', async () => {
        jest.spyOn(RuntimeRequestContext, 'currentUser').mockReturnValue({
            id: 'owner-1',
            tenantId: 'tenant-1',
            type: UserType.USER
        })
        jest.spyOn(RuntimeRequestContext, 'hasPermission').mockReturnValue(true)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        const { service, repository, workspaceAccessService } = createService()
        repository.findOne.mockResolvedValue({
            id: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            workspaceId: 'workspace-1',
            createdById: 'owner-1'
        })
        workspaceAccessService.assertCanAuthor
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new ForbiddenException('Access denied to workspace'))

        await expect(service.assertCanAuthorById('xpert-1', 'workspace-2')).rejects.toBeInstanceOf(ForbiddenException)
        expect(workspaceAccessService.assertCanAuthor.mock.calls).toEqual([['workspace-1'], ['workspace-2']])
    })

    it('falls back to legacy creator and organization checks when no workspace is resolved', async () => {
        jest.spyOn(RuntimeRequestContext, 'currentUser').mockReturnValue({
            id: 'owner-1',
            tenantId: 'tenant-1',
            type: UserType.USER
        })
        jest.spyOn(RuntimeRequestContext, 'hasPermission').mockReturnValue(true)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('owner-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        const { service, repository, workspaceAccessService } = createService()
        repository.findOne.mockResolvedValue({
            id: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            workspaceId: null,
            createdById: 'owner-1'
        })

        await expect(service.assertCanAuthorById('xpert-1', null)).resolves.toBeUndefined()
        expect(workspaceAccessService.assertCanAuthor).not.toHaveBeenCalled()
    })

    it('publish forwards to XpertPublishCommand', async () => {
        const { service, commandBus } = createService()

        await service.publish('xpert-1', true, 'env-1', 'release note')

        expect(commandBus.execute).toHaveBeenCalledTimes(1)
        const [command] = commandBus.execute.mock.calls[0]
        expect(command).toBeInstanceOf(XpertPublishCommand)
        expect(command).toEqual(
            expect.objectContaining({
                id: 'xpert-1',
                newVersion: true,
                environmentId: 'env-1',
                notes: 'release note'
            })
        )
    })

    it('publish forwards a null optional environment binding', async () => {
        const { service, commandBus } = createService()

        await service.publish('xpert-1', false, null, 'release note')

        const [command] = commandBus.execute.mock.calls[0]
        expect(command).toEqual(
            expect.objectContaining({
                environmentId: null
            })
        )
    })

    it('getTriggerProviders returns providers meta from trigger registry', async () => {
        const { service, triggerRegistry } = createService()
        triggerRegistry.list.mockReturnValue([
            {
                meta: {
                    name: 'lark'
                }
            },
            {
                meta: {
                    name: 'schedule'
                }
            }
        ])

        const providers = await service.getTriggerProviders()

        expect(providers).toEqual([
            {
                name: 'lark'
            },
            {
                name: 'schedule'
            }
        ])
    })

    it('strips unsupported concurrency from imported assistant and draft configs on create', async () => {
        const { repository, service } = createService()
        repository.save.mockImplementation(async (entity) => entity)

        const agentConfig = { recursionLimit: undefined, maxConcurrency: 4 }
        const created = await service.create({
            name: 'agent-defaults',
            agentConfig,
            draft: { team: { agentConfig }, nodes: [], connections: [] }
        })

        expect(repository.create).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'agent-defaults',
                workspaceDataScope: DEFAULT_XPERT_WORKSPACE_DATA_SCOPE,
                agentConfig: {
                    recursionLimit: 1000
                }
            })
        )
        expect(created).toEqual(
            expect.objectContaining({
                agentConfig: {
                    recursionLimit: 1000
                }
            })
        )
        expect(created.draft.team.agentConfig).toEqual({ recursionLimit: 1000 })
        expect(agentConfig.maxConcurrency).toBe(4)
    })

    it('preserves an explicit user workspace data scope on create', async () => {
        const { repository, service } = createService()
        repository.save.mockImplementation(async (entity) => entity)

        await service.create({
            name: 'private-workspace',
            workspaceDataScope: 'user'
        })

        expect(repository.create).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'private-workspace',
                workspaceDataScope: 'user'
            })
        )
    })

    it('rejects changing workspace data scope after creation', async () => {
        const { repository, service } = createService()
        repository.findOne.mockResolvedValue({
            id: 'xpert-1',
            workspaceDataScope: 'shared'
        })

        await expect(service.updateXpert('xpert-1', { workspaceDataScope: 'user' })).rejects.toThrow(
            BadRequestException
        )
        expect(repository.save).not.toHaveBeenCalled()
    })

    it('keeps the persisted workspace data scope out of ordinary update assignments', async () => {
        const { repository, service } = createService()
        repository.findOne.mockResolvedValue({
            id: 'xpert-1',
            name: 'before',
            workspaceDataScope: 'user'
        })
        repository.save.mockImplementation(async (entity) => entity)

        await service.updateXpert('xpert-1', {
            name: 'after',
            workspaceDataScope: 'user'
        })

        expect(repository.save).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'after',
                workspaceDataScope: 'user'
            })
        )
    })

    it('strips unsupported concurrency and normalizes recursionLimit on save', async () => {
        const { repository, service } = createService()
        jest.spyOn(service, 'assertCanAuthorById').mockResolvedValue(undefined)
        repository.save.mockImplementation(async (entity) => entity)

        await service.save(
            Object.assign(new Xpert(), {
                id: 'xpert-1',
                agentConfig: {
                    recursionLimit: undefined,
                    maxConcurrency: 2
                }
            })
        )

        expect(repository.save).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'xpert-1',
                agentConfig: {
                    recursionLimit: 1000
                }
            })
        )
    })

    it('strips unsupported concurrency from direct assistant and draft updates', async () => {
        const { repository, service } = createService()
        repository.findOne.mockResolvedValue({ id: 'xpert-1' })
        const agentConfig = { recursionLimit: 40, maxConcurrency: 1 }
        await service.updateXpert('xpert-1', {
            agentConfig,
            draft: { team: { agentConfig }, nodes: [], connections: [] }
        })
        expect(repository.save).toHaveBeenCalledWith(
            expect.objectContaining({
                agentConfig: { recursionLimit: 40 },
                draft: expect.objectContaining({ team: { agentConfig: { recursionLimit: 40 } } })
            })
        )
    })

    it.each(['saveDraft', 'updateDraft'] as const)('strips legacy concurrency through %s', async (method) => {
        const { repository, service } = createService()
        const xpert = Object.assign(new Xpert(), { id: 'xpert-1' })
        jest.spyOn(service, 'findOne').mockResolvedValue(xpert)
        jest.spyOn(service, 'validate').mockResolvedValue([])
        const agentConfig = { recursionLimit: 40, maxConcurrency: 1, interruptBefore: ['write'] }
        const result = await service[method]('xpert-1', {
            team: { agentConfig },
            nodes: [],
            connections: []
        })
        expect(result.team.agentConfig).toEqual({ recursionLimit: 40, interruptBefore: ['write'] })
        expect(repository.save).toHaveBeenCalled()
        expect(agentConfig.maxConcurrency).toBe(1)
    })

    it('cleans an old concurrency value without losing stored limits on unrelated draft updates', async () => {
        const { service } = createService()
        const xpert = Object.assign(new Xpert(), {
            id: 'xpert-1',
            draft: {
                team: { agentConfig: { recursionLimit: 40, maxConcurrency: 1, interruptAfter: ['write'] } },
                nodes: [],
                connections: []
            }
        })
        jest.spyOn(service, 'findOne').mockResolvedValue(xpert)
        jest.spyOn(service, 'validate').mockResolvedValue([])
        const result = await service.updateDraft('xpert-1', { team: { title: 'Updated title' } })
        expect(result.team.agentConfig).toEqual({ recursionLimit: 40, interruptAfter: ['write'] })
    })

    it('does not materialize graph fields when a draft patch only updates team', async () => {
        const { repository, service } = createService()
        const currentUserIdSpy = jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        const xpert = {
            id: 'xpert-1',
            graph: {
                nodes: [
                    {
                        key: 'Agent_Primary',
                        type: 'agent',
                        entity: {
                            key: 'Agent_Primary',
                            name: 'Primary'
                        },
                        position: {
                            x: 0,
                            y: 0,
                            width: 100,
                            height: 100
                        }
                    }
                ],
                connections: []
            }
        } as Xpert
        jest.spyOn(service, 'findOne').mockResolvedValue(xpert)
        repository.save.mockImplementation(async (entity) => entity)

        await service.updateDraft('xpert-1', {
            team: {
                name: 'Updated Basic Info'
            }
        })

        expect(repository.save).toHaveBeenCalledWith(
            expect.objectContaining({
                draft: expect.objectContaining({
                    team: expect.objectContaining({
                        name: 'Updated Basic Info',
                        updatedById: 'user-1'
                    })
                })
            })
        )
        expect(xpert.draft).not.toHaveProperty('nodes')
        expect(xpert.draft).not.toHaveProperty('connections')
        currentUserIdSpy.mockRestore()
    })

    it('persists template lineage with the draft in the same save', async () => {
        const { repository, service } = createService()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        const xpert = {
            id: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            createdById: 'user-1',
            options: {
                workbench: {
                    defaultViewKey: 'example'
                }
            }
        } as Xpert
        jest.spyOn(service, 'findOne').mockResolvedValue(xpert)
        repository.save.mockImplementation(async (entity) => entity)
        const templateSource = {
            templateId: '@xpert-ai/plugin-example:assistant',
            templateKey: 'assistant',
            pluginName: '@xpert-ai/plugin-example',
            source: 'plugin' as const,
            lastSyncedAt: '2026-08-16T00:00:00.000Z'
        }

        await service.saveDraft('xpert-1', {
            team: {
                name: 'Example',
                options: { templateSource }
            },
            nodes: [],
            connections: []
        } as any)

        expect(repository.save).toHaveBeenCalledWith(
            expect.objectContaining({
                options: {
                    workbench: { defaultViewKey: 'example' },
                    templateSource
                },
                draft: expect.objectContaining({
                    team: expect.objectContaining({
                        options: { templateSource }
                    })
                })
            })
        )
    })

    it('overwrites forged draft workspace policy when saving a draft', async () => {
        const { repository, service } = createService()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        const xpert = {
            id: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            createdById: 'user-1',
            workspaceDataScope: 'user'
        } as Xpert
        jest.spyOn(service, 'findOne').mockResolvedValue(xpert)
        repository.save.mockImplementation(async (entity) => entity)

        await service.saveDraft('xpert-1', {
            team: {
                name: 'Draft',
                workspaceDataScope: 'shared'
            },
            nodes: [],
            connections: []
        } as any)

        expect(xpert.draft.team.workspaceDataScope).toBe('user')
    })

    it('overwrites forged draft workspace policy when updating a draft', async () => {
        const { repository, service } = createService()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        const xpert = {
            id: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            createdById: 'user-1',
            workspaceDataScope: 'user',
            draft: {
                team: {
                    name: 'Before',
                    workspaceDataScope: 'shared'
                }
            },
            graph: { nodes: [], connections: [] }
        } as Xpert
        jest.spyOn(service, 'findOne').mockResolvedValue(xpert)
        repository.save.mockImplementation(async (entity) => entity)

        await service.updateDraft('xpert-1', {
            team: {
                name: 'After',
                workspaceDataScope: 'shared'
            }
        })

        expect(xpert.draft.team.workspaceDataScope).toBe('user')
    })

    it('hides tenant-scope workspace xperts from organization account lists', async () => {
        const { repository, queryBus, service, workspaceAccessService } = createService()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        queryBus.execute.mockResolvedValue({
            items: [
                {
                    id: 'tenant-shared-workspace',
                    organizationId: null
                },
                {
                    id: 'org-workspace',
                    organizationId: 'org-1'
                }
            ]
        })
        repository.findAll.mockResolvedValue({
            items: [
                {
                    id: 'owned-org-xpert',
                    workspaceId: 'org-workspace'
                }
            ],
            total: 1
        })
        repository.find.mockResolvedValue([
            {
                id: 'workspace-org-xpert',
                workspaceId: 'org-workspace'
            }
        ])

        const params: Parameters<XpertService['getMyAll']>[0] = {
            where: {
                type: 'agent',
                latest: false
            },
            relations: ['workspace'],
            order: {},
            take: 10,
            skip: 0,
            withDeleted: false
        }
        const result = await service.getMyAll(params)

        expect(workspaceAccessService.buildAccess).toHaveBeenCalledTimes(1)
        expect(workspaceAccessService.buildAccess).toHaveBeenCalledWith({
            id: 'org-workspace',
            organizationId: 'org-1'
        })
        expect(repository.findAll).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    createdById: 'user-1',
                    organizationId: 'org-1',
                    type: 'agent',
                    latest: true
                })
            })
        )
        expect(repository.find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    organizationId: 'org-1',
                    type: 'agent',
                    latest: true
                })
            })
        )
        expect(result.items.map((item) => item.id)).toEqual(['owned-org-xpert', 'workspace-org-xpert'])
    })

    it('keeps tenant account lists in tenant scope', async () => {
        const { repository, queryBus, service, workspaceAccessService } = createService()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(null)
        queryBus.execute.mockResolvedValue({
            items: [
                {
                    id: 'tenant-workspace',
                    organizationId: null
                }
            ]
        })
        repository.find.mockResolvedValue([])

        const params: Parameters<XpertService['getMyAll']>[0] = {
            where: {
                type: 'agent',
                latest: true
            },
            order: {},
            take: 10,
            skip: 0,
            withDeleted: false
        }
        await service.getMyAll(params)

        expect(workspaceAccessService.buildAccess).toHaveBeenCalledWith({
            id: 'tenant-workspace',
            organizationId: null
        })
        expect(repository.findAll).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.not.objectContaining({
                    organizationId: 'org-1'
                })
            })
        )
        expect(repository.find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.not.objectContaining({
                    organizationId: 'org-1'
                })
            })
        )
    })

    it('routes legacy user group reads and writes through the sharing capability', async () => {
        const { service, sharing } = createService()
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        sharing.getGroupAuthorizations.mockResolvedValue({ items: [], selectedXpertIds: [] })
        await service.getUserGroupAuthorizations('group-1', 'org-1')
        await service.updateUserGroupAuthorizations('group-1', ['xpert-1'], 'org-1')
        expect(sharing.getGroupAuthorizations).toHaveBeenCalledWith('group-1')
        expect(sharing.updateGroupAuthorizations).toHaveBeenCalledWith('group-1', ['xpert-1'])
        await expect(service.updateUserGroupAuthorizations('group-1', [], 'foreign')).rejects.toBeInstanceOf(
            ForbiddenException
        )
        expect(sharing.updateGroupAuthorizations).toHaveBeenCalledTimes(1)
    })

    it('prevents general Assistant updates from bypassing sharing policy', async () => {
        const { service, repository } = createService()
        repository.findOne.mockResolvedValue({ id: 'xpert-1' })
        await expect(
            service.updateXpert('xpert-1', { userGroups: [{ id: 'group-1', name: 'Group' }] })
        ).rejects.toBeInstanceOf(BadRequestException)
        expect(repository.save).not.toHaveBeenCalled()
    })
})
