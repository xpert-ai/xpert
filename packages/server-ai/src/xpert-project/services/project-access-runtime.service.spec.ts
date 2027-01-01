import { noAssistantPrincipal } from '../../xpert/assistant-principal/testing/no-assistant-principal.fixture'
import { SecretTokenBindingType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { withProjectViewRead } from './project-view-read-access'
import { ForbiddenException } from '@nestjs/common'
import { ProjectAccessRuntimeService } from './project-access-runtime.service'

afterEach(() => jest.restoreAllMocks())

describe('ProjectAccessRuntimeService', () => {
    const actor = { tenantId: 'tenant-1', organizationId: 'org-1', userId: 'user-1' }

    it.each(['owner', 'manager', 'editor'] as const)('allows %s to edit an active Project', async (role) => {
        const service = new ProjectAccessRuntimeService({} as never, {} as never, noAssistantPrincipal)
        jest.spyOn(service, 'listReadable').mockResolvedValue([
            { projectId: 'project-1', role, canManage: role !== 'editor', archived: false }
        ])

        await expect(service.assertEdit({ actor, projectId: 'project-1' })).resolves.toMatchObject({ role })
    })

    it.each([
        ['member access', { projectId: 'project-1', role: 'member', canManage: false, archived: false }],
        ['an archived Project', { projectId: 'project-1', role: 'owner', canManage: false, archived: true }],
        ['missing access', undefined]
    ])('rejects %s for Project edits', async (_label, access) => {
        const service = new ProjectAccessRuntimeService({} as never, {} as never, noAssistantPrincipal)
        jest.spyOn(service, 'listReadable').mockResolvedValue(access ? [access as never] : [])

        await expect(service.assertEdit({ actor, projectId: 'project-1' })).rejects.toBeInstanceOf(ForbiddenException)
    })
})

describe('public Project View access', () => {
    it('projects the active public View grant as read-only membership for provider catalog authorization', async () => {
        const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'visitor' }
        const project = {
            id: 'project-1',
            name: 'Public Project',
            applicationKey: null,
            projectTypeKey: 'default',
            status: 'active',
            isPublic: true
        }
        const projects = { findOne: jest.fn().mockResolvedValue(project) }
        const service = new ProjectAccessRuntimeService(projects as never, {} as never, noAssistantPrincipal)
        const scope = {
            ...actor,
            projectId: project.id,
            ownerId: 'owner',
            viewKey: 'spaces.views__spaces.workspace',
            actionKey: 'folder.list',
            readActions: ['folder.list', 'page.read']
        }
        const principal = {
            principalType: 'client_secret' as const,
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            id: actor.userId,
            tenantId: actor.tenantId,
            requestedOrganizationId: actor.organizationId,
            resourceScope: { kind: 'project' as const, projectId: project.id }
        }
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
        await withProjectViewRead(scope, async () => {
            await expect(service.publicViewReadable({ actor, projectId: project.id })).resolves.toMatchObject({
                projectId: project.id,
                role: 'member',
                archived: false,
                canManage: false
            })
        })
        expect(projects.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    id: project.id,
                    tenantId: actor.tenantId,
                    organizationId: actor.organizationId,
                    isPublic: true,
                    status: 'active'
                })
            })
        )
        await expect(service.publicViewReadable({ actor, projectId: project.id })).rejects.toBeInstanceOf(
            ForbiddenException
        )
    })

    it('rejects a public Project View read without an approved dispatch action', async () => {
        const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'visitor' }
        const project = {
            id: 'project-1',
            name: 'Public Project',
            applicationKey: null,
            projectTypeKey: 'default',
            status: 'active',
            isPublic: true
        }
        const projects = { findOne: jest.fn().mockResolvedValue(project) }
        const service = new ProjectAccessRuntimeService(projects as never, {} as never, noAssistantPrincipal)
        const scope = {
            ...actor,
            projectId: project.id,
            ownerId: 'owner',
            viewKey: 'spaces.views__spaces.workspace',
            readActions: ['folder.list']
        }
        const principal = {
            principalType: 'client_secret' as const,
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            id: actor.userId,
            tenantId: actor.tenantId,
            requestedOrganizationId: actor.organizationId,
            resourceScope: { kind: 'project' as const, projectId: project.id }
        }
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
        await withProjectViewRead(scope, async () => {
            await expect(service.publicViewReadable({ actor, projectId: project.id })).rejects.toBeInstanceOf(
                ForbiddenException
            )
        })
        expect(projects.findOne).not.toHaveBeenCalled()
    })
})

describe('installation bindings on managed projects', () => {
    const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'manager' }
    const project = {
        projectId: 'project',
        archived: false,
        role: 'owner' as const,
        canManage: true,
        applicationKey: '@vendor/plugin:orders'
    }
    function managedProject(applicationInstallationId?: string) {
        const findOne = jest.fn()
        const service = new ProjectAccessRuntimeService(
            {
                findOne: async () => ({ applicationInstallationId }),
                manager: { getRepository: () => ({ findOne }) }
            } as never,
            {} as never,
            noAssistantPrincipal
        )
        jest.spyOn(service, 'listReadable').mockImplementation(async () => [{ ...project }])
        return { service, findOne, request: { actor, projectId: project.projectId, includeApplicationBindings: true } }
    }

    it.each(['initializing', 'degraded', 'failed'])(
        'distinguishes %s from missing business settings only when bindings are requested',
        async (status) => {
            const { service, findOne, request } = managedProject()
            findOne.mockResolvedValue({ status, errorCode: 'resource_missing' })
            await expect(service.assertManage({ actor, projectId: project.projectId })).resolves.toEqual(project)
            expect(findOne).not.toHaveBeenCalled()
            await expect(service.assertManage(request)).rejects.toMatchObject({
                status: 409,
                response: {
                    errorCode: 'organization_application_installation_not_ready',
                    installationStatus: status,
                    reason: 'resource_missing'
                }
            })
        }
    )

    it('never resolves a replacement installation for an old project', async () => {
        const { service, findOne, request } = managedProject('old')
        findOne.mockImplementation(async ({ where }) =>
            where.id === 'old' ? null : { status: 'ready', xpertId: 'new' }
        )
        await expect(service.assertManage(request)).resolves.toEqual(project)
        expect(findOne).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'old' }) }))
    })

    it('keeps the published roles on an older ready installation with no saved settings', async () => {
        const { service, findOne, request } = managedProject()
        findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({
            status: 'ready',
            xpertId: 'coordinator',
            resourceRefs: { 'role:capability': 'maintenance' }
        })
        await expect(service.assertManage(request)).resolves.toEqual(project)
        await expect(service.assertManage(request)).resolves.toMatchObject({
            applicationBindings: {
                coordinatorId: 'coordinator',
                roles: { capability: 'maintenance' },
                settings: { revision: 0, members: {}, queries: {} }
            }
        })
    })

    it('uses the exact organization and application of the authorized project and only returns role references', async () => {
        const actor = { tenantId: 'tenant', organizationId: 'org-b', userId: 'manager' }
        const settings = { revision: 2, members: {}, queries: {} }
        const findOne = jest.fn().mockResolvedValue({
            status: 'ready',
            xpertId: 'coordinator-b',
            resourceRefs: { 'role:contract': 'contract-b', workspace: 'hidden' },
            organizationSettings: settings
        })
        const service = new ProjectAccessRuntimeService(
            { findOne: async () => ({ id: 'project-b' }), manager: { getRepository: () => ({ findOne }) } } as never,
            {} as never,
            noAssistantPrincipal
        )
        const readable = jest.spyOn(service, 'listReadable').mockResolvedValue([
            {
                projectId: 'project-b',
                archived: false,
                role: 'owner',
                canManage: true,
                applicationKey: '@vendor/plugin:orders'
            }
        ])
        await expect(
            service.assertManage({ actor, projectId: 'project-b', includeApplicationBindings: true })
        ).resolves.toMatchObject({
            applicationBindings: { coordinatorId: 'coordinator-b', roles: { contract: 'contract-b' }, settings }
        })
        expect(findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    tenantId: 'tenant',
                    organizationId: 'org-b',
                    scopeKey: 'org-b',
                    declaredScope: 'organization',
                    pluginName: '@vendor/plugin',
                    appName: 'orders'
                }
            })
        )
        readable.mockResolvedValue([])
        await expect(
            service.assertManage({ actor, projectId: 'project-a', includeApplicationBindings: true })
        ).rejects.toBeInstanceOf(ForbiddenException)
        expect(findOne).toHaveBeenCalledTimes(1)
    })
})

describe('readable Project Assistant filter', () => {
    const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'member' }
    const rows = [
        { projectId: 'bound', role: 'member', status: 'active' },
        { projectId: 'unbound', role: 'member', status: 'active' },
        { projectId: 'archived', role: 'owner', status: 'archived' }
    ]
    function query() {
        return {
            leftJoin: jest.fn().mockReturnThis(),
            innerJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            addSelect: jest.fn().mockReturnThis(),
            getRawMany: jest.fn().mockResolvedValue([]),
            getMany: jest.fn().mockResolvedValue([])
        }
    }
    function humanFixture(readable = rows) {
        const membership = query(),
            bindings = query()
        membership.getRawMany.mockResolvedValue(readable)
        const projects = { createQueryBuilder: jest.fn().mockReturnValueOnce(membership).mockReturnValue(bindings) }
        const assistantBoundProjects = jest.fn().mockResolvedValue(new Set(['bound', 'archived', 'outside']))
        const service = new ProjectAccessRuntimeService(
            projects as never,
            { assistantBoundProjects } as never,
            noAssistantPrincipal
        )
        return { service, projects, membership, bindings, assistantBoundProjects }
    }

    it.each([undefined, {}])('preserves existing membership and archive behavior for filter %p', async (filter) => {
        const f = humanFixture()
        const result = await f.service.listReadable({ actor, filter })
        expect(result.map((item) => item.projectId)).toEqual(['bound', 'unbound', 'archived'])
        expect(result[2]).toMatchObject({ archived: true, canManage: false })
        expect(f.assistantBoundProjects).not.toHaveBeenCalled()
    })

    it('only narrows readable projects, uses one batch check and retains bound archived projects', async () => {
        const f = humanFixture()
        const result = await f.service.listReadable({ actor, filter: { assistantId: 'assistant' } })
        expect(result.map((item) => item.projectId)).toEqual(['bound', 'archived'])
        expect(result[0]).toMatchObject({ role: 'member', canManage: false })
        expect(result[1]).toMatchObject({ archived: true, canManage: false })
        expect(f.assistantBoundProjects).toHaveBeenCalledTimes(1)
        expect(f.assistantBoundProjects).toHaveBeenCalledWith(actor, ['bound', 'unbound', 'archived'], 'assistant')
        expect(f.bindings.where).toHaveBeenCalledWith('project.id IN (:...projectIds)', {
            projectIds: ['bound', 'archived']
        })
    })

    it('intersects the Assistant filter with the existing project ID restriction', async () => {
        const f = humanFixture([rows[0]])
        expect(
            await f.service.listReadable({ actor, projectIds: ['bound'], filter: { assistantId: 'assistant' } })
        ).toHaveLength(1)
        expect(f.membership.andWhere).toHaveBeenCalledWith('project.id IN (:...projectIds)', { projectIds: ['bound'] })
        expect(f.assistantBoundProjects).toHaveBeenCalledWith(actor, ['bound'], 'assistant')
    })

    it('preserves an explicitly empty project restriction without issuing queries', async () => {
        const f = humanFixture()
        expect(await f.service.listReadable({ actor, projectIds: [], filter: { assistantId: 'assistant' } })).toEqual(
            []
        )
        expect(f.projects.createQueryBuilder).not.toHaveBeenCalled()
        expect(f.assistantBoundProjects).not.toHaveBeenCalled()
    })

    it('returns no results for missing bindings and propagates query failures', async () => {
        const empty = humanFixture()
        empty.assistantBoundProjects.mockResolvedValue(new Set())
        expect(await empty.service.listReadable({ actor, filter: { assistantId: 'missing' } })).toEqual([])
        expect(empty.projects.createQueryBuilder).toHaveBeenCalledTimes(1)
        const failed = humanFixture()
        failed.assistantBoundProjects.mockRejectedValue(new Error('database unavailable'))
        await expect(failed.service.listReadable({ actor, filter: { assistantId: 'assistant' } })).rejects.toThrow(
            'database unavailable'
        )
    })

    it.each<[string | undefined, string[]]>([
        [undefined, ['first', 'second']],
        ['allowed', ['first']],
        ['other', []]
    ])('uses explicit principal grants for Assistant filter %p', async (assistantId, expected) => {
        const access = { assistantBoundProjects: jest.fn() }
        const projects = query()
        projects.getMany.mockResolvedValue([{ id: 'first' }, { id: 'second' }])
        const service = new ProjectAccessRuntimeService(
            { createQueryBuilder: () => projects } as never,
            access as never,
            {
                isPrincipal: jest.fn().mockResolvedValue(true),
                find: jest.fn(async (_actor, input?: { projectId: string }) =>
                    input
                        ? { assistants: input.projectId === 'first' ? [{ id: 'allowed' }] : [] }
                        : { assistant: { id: 'principal-assistant' } }
                )
            } as never
        )
        const result = await service.listReadable({ actor, filter: { assistantId } })
        expect(result.map((item) => item.projectId)).toEqual(expected)
        expect(projects.andWhere).toHaveBeenCalledWith('assistant.id = :assistantId', {
            assistantId: 'principal-assistant'
        })
        expect(access.assistantBoundProjects).not.toHaveBeenCalled()
    })
})
