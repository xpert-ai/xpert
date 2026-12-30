import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { noAssistantPrincipal } from '../../xpert/assistant-principal/testing/no-assistant-principal.fixture'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ForbiddenException } from '@nestjs/common'
import { Repository } from 'typeorm'
import { ResolvePublicProjectQuery } from '../queries'
import { ResolvePublicProjectHandler } from '../queries/handlers/resolve-public-project.handler'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectMembership } from '../entities/project-membership.entity'
import { XpertProjectAccessService } from './project-access.service'
import { XpertProjectXpertBindingService } from './project-xpert-binding.service'

describe('XpertProjectAccessService', () => {
    const linked = {
        innerJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        getOne: jest.fn()
    }
    const projectRepository = {
        createQueryBuilder: jest.fn(() => linked),
        findOne: jest.fn()
    } as unknown as Repository<XpertProject>
    const membershipRepository = {
        findOne: jest.fn()
    } as unknown as Repository<XpertProjectMembership>
    const xpertBindingService = {
        resolveCurrentById: jest.fn(),
        contains: jest.fn()
    }

    beforeEach(() => {
        jest.restoreAllMocks()
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        xpertBindingService.resolveCurrentById.mockResolvedValue({ id: 'xpert-1' })
        xpertBindingService.contains.mockReturnValue(false)
    })

    it('restricts a link to an active public project bound to the exact assistant and its organization', async () => {
        const service = createService()
        const scope = { tenantId: 't', organizationId: 'org' }
        await expect(service.findPublicAssistantProject('p', { id: 'a' })).resolves.toBeNull()
        expect(projectRepository.createQueryBuilder).not.toHaveBeenCalled()
        linked.getOne.mockResolvedValueOnce({ id: 'p', name: 'Public', ownerId: 'owner' })
        await expect(service.findPublicAssistantProject('p', { id: 'a', ...scope })).resolves.toEqual({
            id: 'p',
            name: 'Public'
        })
        expect(linked.where).toHaveBeenCalledWith('project.tenantId = :tenantId', { tenantId: scope.tenantId })
        expect(linked.andWhere).toHaveBeenCalledWith('project.organizationId = :organizationId', {
            organizationId: scope.organizationId
        })
        expect(linked.andWhere).toHaveBeenCalledWith('project.id = :projectId', { projectId: 'p' })
        expect(linked.select).toHaveBeenCalledWith(['project.id', 'project.name', 'project.ownerId'])
    })

    it('does not return bootstrap metadata for an ownerless public project', async () => {
        linked.getOne.mockResolvedValueOnce({ id: 'p', name: 'No owner' })
        await expect(
            createService().findPublicAssistantProject('p', { id: 'a', tenantId: 't', organizationId: 'o' })
        ).resolves.toBeNull()
    })

    it('does not issue or renew project page access for a workbench-only project', async () => {
        const service = createService()
        const row = Object.assign(new XpertProject(), {
            id: 'p',
            tenantId: 't',
            organizationId: 'org',
            ownerId: 'owner',
            settings: { publicWorkbenchOnly: true }
        })
        jest.mocked(projectRepository.findOne).mockResolvedValueOnce(row).mockResolvedValueOnce(row)
        await expect(service.findPublicProject('p')).resolves.toBeNull()
        await expect(
            new ResolvePublicProjectHandler(service).execute(new ResolvePublicProjectQuery('p', 't', 'org'))
        ).resolves.toBeNull()
    })

    it('checks live visibility on bootstrap and scopes every credential lookup to its own organization', async () => {
        const service = createService()
        const handler = new ResolvePublicProjectHandler(service)
        const query = new ResolvePublicProjectQuery('p', 't', 'org')
        const where = { id: 'p', isPublic: true, status: 'active' }
        const scope = { tenantId: 't', organizationId: 'org' }
        const row = Object.assign(new XpertProject(), scope, { id: 'p', ownerId: 'owner' })
        const find = jest.mocked(projectRepository.findOne)
        find.mockResolvedValueOnce(row).mockResolvedValueOnce(row).mockResolvedValueOnce(null)
        await expect(service.findPublicProject('p')).resolves.toMatchObject({ ...scope, projectId: 'p' })
        expect(find).toHaveBeenNthCalledWith(1, expect.objectContaining({ where, loadEagerRelations: false }))
        await expect(handler.execute(query)).resolves.toEqual({ ...scope, projectId: 'p' })
        expect(find).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: { ...where, ...scope } }))
        await expect(handler.execute(query)).resolves.toBeNull()
        await expect(handler.execute(new ResolvePublicProjectQuery('p', 't', null))).resolves.toBeNull()
        expect(find).toHaveBeenCalledTimes(3)
    })

    it('restricts visibility changes to the authenticated owner in the current organization', async () => {
        const service = createService()
        const project = Object.assign(new XpertProject(), {
            id: 'p',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'user-1',
            status: 'active'
        })
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'user-1',
            tenantId: 'tenant-1',
            type: UserType.USER
        })
        const api = jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        const owner = jest.spyOn(service, 'assertIsOwner').mockResolvedValue({ role: 'owner', project })
        for (const flag of [true, false])
            await expect(service.assertCanChangeVisibility('p', flag)).resolves.toEqual({
                id: 'p',
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                ownerId: 'user-1',
                status: 'active'
            })
        for (const update of [
            { organizationId: 'other' },
            { ownerId: 'other' },
            { tenantId: 'other' },
            { status: 'archived' }
        ]) {
            owner.mockResolvedValueOnce({ role: 'owner', project: Object.assign(new XpertProject(), project, update) })
            await expect(service.assertCanChangeVisibility('p', true)).rejects.toThrow(ForbiddenException)
        }
        owner.mockRejectedValueOnce(new ForbiddenException())
        await expect(service.assertCanChangeVisibility('p', false)).rejects.toThrow(ForbiddenException)
        api.mockReturnValue({
            id: 'user-1',
            tenantId: 'tenant-1',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT
        })
        await expect(service.assertCanChangeVisibility('p', true)).rejects.toThrow(ForbiddenException)
    })

    it('never resolves a public credential as a member, even with an explicit actor override', async () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            id: 'user-1',
            tenantId: 'tenant-1',
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            resourceScope: { kind: 'project', projectId: 'project-1' }
        })
        const service = createService()
        const actor = { userId: 'owner', tenantId: 'tenant-1', organizationId: 'org-1' }
        await expect(service.readableProjects(['project-1'])).resolves.toEqual([])
        await expect(service.assistantBoundProjects(actor, ['project-1'], 'assistant')).resolves.toEqual(new Set())
        for (const check of [
            'assertCanRead',
            'assertCanUse',
            'assertCanEdit',
            'assertCanManage',
            'assertIsOwner',
            'assertCanPurge'
        ] as const)
            await expect(service[check]('project-1')).rejects.toThrow(ForbiddenException)
        await expect(service.assertCanUseXpert('project-1', 'assistant', actor)).rejects.toThrow(ForbiddenException)
        expect(projectRepository.findOne).not.toHaveBeenCalled()
    })

    it.each([
        ['user-1', 'archived', true],
        ['user-1', 'active', false],
        ['other', 'archived', false]
    ] as const)('restricts purge to archived project owners: %s %s', async (ownerId, status, allowed) => {
        jest.mocked(projectRepository.findOne).mockResolvedValue({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId,
            status
        } as XpertProject)
        jest.mocked(membershipRepository.findOne).mockResolvedValue({ role: 'manager' } as XpertProjectMembership)
        const result = createService().assertCanPurge('project-1')
        if (allowed) await expect(result).resolves.toMatchObject({ role: 'owner' })
        else await expect(result).rejects.toBeInstanceOf(ForbiddenException)
        expect(projectRepository.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 'project-1', tenantId: 'tenant-1', organizationId: 'org-1' }
            })
        )
    })

    it('allows a manager to manage but rejects an editor', async () => {
        jest.mocked(projectRepository.findOne).mockResolvedValue({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1'
        } as XpertProject)
        jest.mocked(membershipRepository.findOne)
            .mockResolvedValueOnce({ role: 'manager' } as XpertProjectMembership)
            .mockResolvedValueOnce({ role: 'editor' } as XpertProjectMembership)
        const service = createService()

        await expect(service.assertCanManage('project-1')).resolves.toMatchObject({ role: 'manager' })
        await expect(service.assertCanManage('project-1')).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('allows both an editor and the owner to edit Project basic configuration', async () => {
        jest.mocked(projectRepository.findOne).mockResolvedValue({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1'
        } as XpertProject)
        jest.mocked(membershipRepository.findOne).mockResolvedValue({ role: 'editor' } as XpertProjectMembership)
        const service = createService()

        await expect(service.assertCanEdit('project-1')).resolves.toMatchObject({ role: 'editor' })

        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('owner-1')
        await expect(service.assertCanEdit('project-1')).resolves.toMatchObject({ role: 'owner' })
    })

    it('allows a member to read and use a linked Xpert but keeps the Project read-only', async () => {
        jest.mocked(projectRepository.findOne).mockResolvedValue({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            status: 'active',
            xperts: [{ id: 'xpert-1' }]
        } as XpertProject)
        jest.mocked(membershipRepository.findOne).mockResolvedValue({ role: 'member' } as XpertProjectMembership)
        xpertBindingService.contains.mockReturnValue(true)
        const service = createService()

        await expect(service.assertCanRead('project-1')).resolves.toMatchObject({ role: 'member' })
        await expect(service.assertCanUseXpert('project-1', 'xpert-1')).resolves.toMatchObject({ role: 'member' })
        await expect(service.assertCanEdit('project-1')).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.assertCanManage('project-1')).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('rejects users without an active membership', async () => {
        jest.mocked(projectRepository.findOne).mockResolvedValue({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1'
        } as XpertProject)
        jest.mocked(membershipRepository.findOne).mockResolvedValue(null)
        const service = createService()

        await expect(service.assertCanRead('project-1')).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('does not authorize or migrate legacy members without a current membership', async () => {
        jest.mocked(projectRepository.findOne).mockResolvedValue({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            members: [{ id: 'user-1' }]
        } as XpertProject)
        jest.mocked(membershipRepository.findOne).mockResolvedValue(null)
        const service = createService()

        await expect(service.assertCanRead('project-1')).rejects.toBeInstanceOf(ForbiddenException)
        jest.mocked(membershipRepository.findOne).mockResolvedValue({ role: 'member' } as XpertProjectMembership)
        await expect(service.assertCanRead('project-1')).resolves.toMatchObject({ role: 'member' })
    })

    it('rejects a Project outside the current tenant or Organization without probing membership', async () => {
        jest.mocked(projectRepository.findOne).mockResolvedValue(null)
        const service = createService()

        await expect(service.assertCanRead('project-1')).rejects.toBeInstanceOf(ForbiddenException)
        expect(projectRepository.findOne).toHaveBeenCalledWith({
            where: { id: 'project-1', tenantId: 'tenant-1', organizationId: 'org-1' },
            relations: []
        })
        expect(membershipRepository.findOne).not.toHaveBeenCalled()
    })

    it('allows archived Projects to be read but not used or edited', async () => {
        jest.mocked(projectRepository.findOne).mockResolvedValue({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'user-1',
            status: 'archived',
            xperts: [{ id: 'xpert-1' }]
        } as XpertProject)
        const service = createService()

        await expect(service.assertCanRead('project-1')).resolves.toMatchObject({ role: 'owner' })
        await expect(service.assertCanUse('project-1')).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.assertCanEdit('project-1')).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('requires an explicit Project expert relation for runtime use', async () => {
        jest.mocked(projectRepository.findOne).mockResolvedValue({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'user-1',
            status: 'active',
            xperts: [{ id: 'xpert-2' }]
        } as XpertProject)
        const service = createService()

        await expect(service.assertCanUseXpert('project-1', 'xpert-1')).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('treats a linked published version as the same Project expert', async () => {
        jest.mocked(projectRepository.findOne).mockResolvedValue({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'user-1',
            status: 'active',
            xperts: [{ id: 'xpert-v1' }]
        } as XpertProject)
        xpertBindingService.contains.mockReturnValue(true)
        const service = createService()

        await expect(service.assertCanUseXpert('project-1', 'xpert-current')).resolves.toMatchObject({
            role: 'owner'
        })
    })

    it('reserves owner-only operations for the Project owner', async () => {
        jest.mocked(projectRepository.findOne).mockResolvedValue({
            id: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1'
        } as XpertProject)
        jest.mocked(membershipRepository.findOne).mockResolvedValue({ role: 'manager' } as XpertProjectMembership)
        const service = createService()

        await expect(service.assertIsOwner('project-1')).rejects.toBeInstanceOf(ForbiddenException)

        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('owner-1')
        await expect(service.assertIsOwner('project-1')).resolves.toMatchObject({ role: 'owner' })
    })

    function createService() {
        return new XpertProjectAccessService(
            projectRepository,
            membershipRepository,
            xpertBindingService as unknown as XpertProjectXpertBindingService,
            noAssistantPrincipal
        )
    }
})

describe('batch Assistant project bindings', () => {
    it('normalizes the requested version once and compares the complete family identity', async () => {
        const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'user' }
        const current = {
            id: 'current',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'workspace',
            slug: 'assistant',
            type: 'agent',
            latest: true
        }
        const find = jest.fn().mockResolvedValue([
            { id: 'old-binding', xperts: [{ ...current, id: 'old-version', latest: false }] },
            { id: 'other-workspace', xperts: [{ ...current, id: 'other', workspaceId: 'different' }] },
            { id: 'unbound', xperts: [] }
        ])
        const bindings = new XpertProjectXpertBindingService({} as never, {} as never)
        const resolve = jest.spyOn(bindings, 'resolveCurrentById').mockResolvedValue(current as never)
        const service = new XpertProjectAccessService({ find } as never, {} as never, bindings, noAssistantPrincipal)
        const ids = ['old-binding', 'other-workspace', 'unbound']
        expect(await service.assistantBoundProjects(actor, ids, 'requested-version')).toEqual(new Set(['old-binding']))
        expect(resolve).toHaveBeenCalledTimes(1)
        expect(resolve).toHaveBeenCalledWith('requested-version', actor)
        expect(find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({ tenantId: 'tenant', organizationId: 'org' })
            })
        )
        resolve.mockResolvedValue(null)
        expect(await service.assistantBoundProjects(actor, ids, 'removed')).toEqual(new Set())
        expect(find).toHaveBeenCalledTimes(1)
    })
})
