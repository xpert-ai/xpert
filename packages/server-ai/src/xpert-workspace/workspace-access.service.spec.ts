import { Test, type TestingModule } from '@nestjs/testing'
import { AuthorizationService } from '@xpert-ai/server-core'
import { aiAuthorization } from '../authorization/ai-authorization'
import { AIPermissionsEnum, UserType } from '@xpert-ai/contracts'
import { IApiPrincipal, IUser, RolesEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Brackets, Repository } from 'typeorm'
import { XpertWorkspaceAccessService } from './workspace-access.service'
import { XpertWorkspace } from './workspace.entity'

describe('XpertWorkspaceAccessService', () => {
    let service: XpertWorkspaceAccessService
    let app: TestingModule
    beforeAll(async () => {
        app = await Test.createTestingModule({ imports: [aiAuthorization] }).compile()
    })
    afterAll(async () => app.close())
    let workspaceRepository: Pick<Repository<XpertWorkspace>, 'createQueryBuilder' | 'manager'>
    let workspaceQueryBuilder: {
        leftJoinAndSelect: jest.Mock
        where: jest.Mock
        andWhere: jest.Mock
        addOrderBy: jest.Mock
        getMany: jest.Mock
    }
    let xpertQueryBuilder: {
        select: jest.Mock
        addSelect: jest.Mock
        from: jest.Mock
        innerJoin: jest.Mock
        where: jest.Mock
        andWhere: jest.Mock
        limit: jest.Mock
        getRawOne: jest.Mock
        getCount: jest.Mock
    }

    beforeEach(() => {
        workspaceQueryBuilder = {
            leftJoinAndSelect: jest.fn(),
            where: jest.fn(),
            andWhere: jest.fn(),
            addOrderBy: jest.fn(),
            getMany: jest.fn()
        }
        Object.values(workspaceQueryBuilder)
            .filter((mock) => mock !== workspaceQueryBuilder.getMany)
            .forEach((mock) => mock.mockReturnValue(workspaceQueryBuilder))
        workspaceQueryBuilder.getMany.mockResolvedValue([])
        xpertQueryBuilder = {
            select: jest.fn(),
            addSelect: jest.fn(),
            from: jest.fn(),
            innerJoin: jest.fn(),
            where: jest.fn(),
            andWhere: jest.fn(),
            limit: jest.fn(),
            getRawOne: jest.fn(),
            getCount: jest.fn().mockResolvedValue(0)
        }
        Object.values(xpertQueryBuilder)
            .filter((mock) => mock !== xpertQueryBuilder.getRawOne && mock !== xpertQueryBuilder.getCount)
            .forEach((mock) => mock.mockReturnValue(xpertQueryBuilder))
        workspaceRepository = {
            createQueryBuilder: jest.fn(() => workspaceQueryBuilder),
            manager: {
                createQueryBuilder: jest.fn(() => xpertQueryBuilder)
            }
        } as unknown as Pick<Repository<XpertWorkspace>, 'createQueryBuilder' | 'manager'>
        service = new XpertWorkspaceAccessService(
            workspaceRepository as Repository<XpertWorkspace>,
            app.get(AuthorizationService)
        )

        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'user-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.VIEWER }
        } as IUser)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (permission) => permission !== AIPermissionsEnum.XPERT_WORKSPACE_MANAGE
        )
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'isTenantScope').mockReturnValue(false)
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    it.each(['owner', 'member'])('denies authoring without permission despite %s membership', async (relation) => {
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (permission) => permission === AIPermissionsEnum.CHAT_VIEW
        )
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'user-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.APP_USER }
        } as IUser)
        const workspace = {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: relation === 'owner' ? 'user-1' : 'owner',
            members: [{ id: 'user-1' }],
            settings: { access: { visibility: 'organization-shared' } }
        } as XpertWorkspace
        await expect(service.getCapabilities(workspace)).resolves.toMatchObject({
            canRead: false,
            canWrite: false,
            canManage: false
        })
    })

    it.each([RolesEnum.APP_USER, RolesEnum.ADMIN, 'BID_CUSTOMER'])(
        'uses workspace management grants for %s',
        async (name) => {
            jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
                id: 'user-1',
                tenantId: 'tenant-1',
                role: { name }
            } as IUser)
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(null)
            jest.spyOn(RequestContext, 'isTenantScope').mockReturnValue(true)
            const workspace = {
                id: 'workspace',
                tenantId: 'tenant-1',
                organizationId: null,
                ownerId: 'other',
                members: []
            } as XpertWorkspace
            await expect(service.getCapabilities(workspace)).resolves.toMatchObject({
                canRead: false,
                canManage: false
            })
            jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
            await expect(service.getCapabilities(workspace)).resolves.toMatchObject({ canRead: true, canManage: true })
        }
    )

    it('keeps tenant scope workspace listing scoped to tenant workspaces by default', async () => {
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)
        ;(RequestContext.isTenantScope as jest.Mock).mockReturnValue(true)

        await service.findAccessibleWorkspaces()

        expect(workspaceQueryBuilder.andWhere).toHaveBeenCalledWith('workspace.organizationId IS NULL')
    })

    it('can include organization workspaces in tenant scope for cross-scope xpert availability checks', async () => {
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)
        ;(RequestContext.isTenantScope as jest.Mock).mockReturnValue(true)

        await service.findAccessibleWorkspaces(undefined, {
            includeOrganizationWorkspacesInTenantScope: true
        })

        expect(workspaceQueryBuilder.andWhere).not.toHaveBeenCalledWith('workspace.organizationId IS NULL')
        const scopeBracket = readBrackets(workspaceQueryBuilder.andWhere.mock.calls.at(-1)?.[0])
        const scopeQuery = createWhereExpressionBuilder()

        scopeBracket.whereFactory(scopeQuery)
        const tenantBracket = readBrackets(scopeQuery.where.mock.calls[0]?.[0])
        const organizationBracket = readBrackets(scopeQuery.orWhere.mock.calls[0]?.[0])
        const tenantQuery = createWhereExpressionBuilder()
        const organizationQuery = createWhereExpressionBuilder()

        tenantBracket.whereFactory(tenantQuery)
        organizationBracket.whereFactory(organizationQuery)

        expect(tenantQuery.where).toHaveBeenCalledWith('workspace.organizationId IS NULL')
        expect(organizationQuery.where).toHaveBeenCalledWith('workspace.organizationId IS NOT NULL')
        expect(organizationQuery.where).toHaveBeenCalledWith('workspace.ownerId = :ownerId', { ownerId: 'user-1' })
        expect(organizationQuery.orWhere).toHaveBeenCalledWith('member.id = :userId', { userId: 'user-1' })
    })

    it('includes tenant-shared workspaces in organization scope for runtime access by default', async () => {
        await service.findAccessibleWorkspaces()

        const scopeBracket = readBrackets(workspaceQueryBuilder.andWhere.mock.calls.at(-1)?.[0])
        const scopeQuery = createWhereExpressionBuilder()

        scopeBracket.whereFactory(scopeQuery)
        expect(scopeQuery.where).toHaveBeenCalled()
        expect(scopeQuery.orWhere).toHaveBeenCalledTimes(1)

        const tenantBracket = readBrackets(scopeQuery.orWhere.mock.calls[0]?.[0])
        const tenantQuery = createWhereExpressionBuilder()
        tenantBracket.whereFactory(tenantQuery)

        expect(tenantQuery.where).toHaveBeenCalledWith('workspace.organizationId IS NULL')
        expect(tenantQuery.andWhere).toHaveBeenCalledWith(
            `COALESCE((workspace.settings)::jsonb -> 'access' ->> 'visibility', 'private') = :tenantSharedVisibility`,
            { tenantSharedVisibility: 'tenant-shared' }
        )
    })

    it('excludes tenant-shared workspaces in organization scope for authoring access', async () => {
        await service.findAccessibleWorkspaces(undefined, { purpose: 'authoring' })

        const scopeBracket = readBrackets(workspaceQueryBuilder.andWhere.mock.calls.at(-1)?.[0])
        const scopeQuery = createWhereExpressionBuilder()

        scopeBracket.whereFactory(scopeQuery)
        expect(scopeQuery.where).toHaveBeenCalled()
        expect(scopeQuery.orWhere).not.toHaveBeenCalled()
    })

    it('allows organization users to read and run tenant-shared workspaces without write access', async () => {
        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: null,
            ownerId: 'owner-1',
            settings: { access: { visibility: 'tenant-shared' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: true,
            canRun: true,
            canWrite: false,
            canManage: false
        })
    })

    it('allows current organization members to author organization-shared App workspaces', async () => {
        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-app',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: {
                access: { visibility: 'organization-shared' },
                system: { kind: 'plugin-app', pluginName: '@acme/plugin-example-app', appName: 'example-app' }
            },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: true,
            canRun: true,
            canWrite: true,
            canManage: false
        })
    })

    it('allows an organization viewer to read a shared default workspace without explicit membership', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (permission) => permission === AIPermissionsEnum.XPERT_VIEW || permission === AIPermissionsEnum.CHAT_VIEW
        )
        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-default',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'organization-shared' }, system: { kind: 'org-default' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: true,
            canRun: true,
            canWrite: false,
            canManage: false
        })
    })

    it.each([
        { tenantId: 'tenant-1', organizationId: 'other-org' },
        { tenantId: 'other-tenant', organizationId: 'org-1' }
    ])('denies shared default workspace access outside scope %j', async (scope) => {
        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-default',
            ...scope,
            ownerId: 'owner-1',
            settings: { access: { visibility: 'organization-shared' }, system: { kind: 'org-default' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: false,
            canRun: false,
            canWrite: false,
            canManage: false
        })
    })

    it('allows workspace managers to manage organization-shared App workspaces', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue({
            id: 'admin-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.ADMIN }
        })
        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-app',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'organization-shared' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toMatchObject({
            canRead: true,
            canWrite: true,
            canManage: true
        })
    })

    it('keeps tenant-private workspaces hidden from organization scope users', async () => {
        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: null,
            ownerId: 'owner-1',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toMatchObject({
            canRead: false
        })
    })

    it.each(['owner', 'member', 'organization-user'])(
        'limits private App workspace authoring for %s',
        async (actor) => {
            const workspace = Object.assign(new XpertWorkspace(), {
                id: 'workspace-1',
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                ownerId: actor === 'owner' ? 'user-1' : 'owner-1',
                settings: { access: { visibility: 'private' }, system: { kind: 'plugin-app' } },
                members: actor === 'member' ? [{ id: 'user-1' }] : []
            })
            const canAuthor = actor !== 'organization-user'

            await expect(service.getCapabilities(workspace)).resolves.toEqual({
                canRead: canAuthor,
                canRun: canAuthor,
                canWrite: canAuthor,
                canManage: actor === 'owner'
            })
        }
    )

    it('grants runtime-only workspace access through a published xpert user-group grant', async () => {
        xpertQueryBuilder.getCount.mockResolvedValue(1)
        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: false,
            canRun: true,
            canWrite: false,
            canManage: false
        })
        expect(xpertQueryBuilder.innerJoin).toHaveBeenCalledWith(
            'user_group_to_user',
            'ugu',
            'ugu."userGroupId" = ug.id AND ugu."userId" = :userId',
            { userId: 'user-1' }
        )
        expect(xpertQueryBuilder.andWhere).toHaveBeenCalledWith('xpert."publishAt" IS NOT NULL')
    })

    it('allows tenant-scope owners to manage tenant-shared workspaces', async () => {
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue({
            id: 'owner-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.ADMIN }
        })
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)
        ;(RequestContext.isTenantScope as jest.Mock).mockReturnValue(true)

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: null,
            ownerId: 'owner-1',
            settings: { access: { visibility: 'tenant-shared' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: true,
            canRun: true,
            canWrite: true,
            canManage: true
        })
    })

    it('allows only runtime access for a bound technical key without a persisted xpert user', async () => {
        const principal = {
            id: 'assistant-user-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.VIEWER },
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            apiKey: {
                tenantId: 'tenant-1',
                userId: 'assistant-user-1',
                resourceScope: { kind: 'assistant', xpertId: 'xpert-1' }
            },
            apiKeyUserId: 'assistant-user-1',
            principalType: 'api_key',
            type: UserType.COMMUNICATION
        } as IApiPrincipal
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(principal)
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(principal)
        xpertQueryBuilder.getRawOne.mockResolvedValue({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            workspaceId: 'workspace-1'
        })

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: false,
            canRun: true,
            canWrite: false,
            canManage: false
        })
    })

    it('rejects a technical user that differs from the credential user even when it matches the persisted xpert user', async () => {
        const principal = {
            id: 'xpert-user-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.VIEWER },
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            apiKey: {
                resourceScope: { kind: 'assistant', xpertId: 'xpert-1' }
            },
            apiKeyUserId: 'assistant-user-1',
            principalType: 'api_key',
            type: UserType.COMMUNICATION
        } as IApiPrincipal
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(principal)
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(principal)
        xpertQueryBuilder.getRawOne.mockResolvedValue({
            userId: 'xpert-user-1',
            workspaceId: 'workspace-1'
        })

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: false,
            canRun: false,
            canWrite: false,
            canManage: false
        })
    })

    it('does not fall back to the assistant api key principal user when the xpert has a different persisted user', async () => {
        const principal = {
            id: 'assistant-user-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.VIEWER },
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            apiKey: {
                resourceScope: { kind: 'assistant', xpertId: 'xpert-1' }
            },
            apiKeyUserId: 'assistant-user-1',
            principalType: 'api_key',
            type: UserType.COMMUNICATION
        } as IApiPrincipal
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(principal)
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(principal)
        xpertQueryBuilder.getRawOne.mockResolvedValue({
            userId: 'xpert-user-1',
            workspaceId: 'workspace-1'
        })

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: false,
            canRun: false,
            canWrite: false,
            canManage: false
        })
    })

    function asVisitor(binding: SecretTokenBindingType = SecretTokenBindingType.PUBLIC) {
        const principal: IApiPrincipal = {
            id: 'anonymous-user-1',
            tenantId: 'tenant-1',
            type: UserType.COMMUNICATION,
            requestedOrganizationId: 'org-1',
            clientSecretId: 'session',
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            principalType: 'client_secret',
            clientSecretBindingType: binding
        }
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(principal.tenantId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(principal.id)
        return principal
    }

    it.each([SecretTokenBindingType.PUBLIC, SecretTokenBindingType.PUBLIC_XPERT])(
        'allows only read and run on the live bound workspace (%s)',
        async (binding) => {
            asVisitor(binding)
            xpertQueryBuilder.getRawOne.mockResolvedValue({
                workspaceId: 'workspace-1'
            })

            const workspace = Object.assign(new XpertWorkspace(), {
                id: 'workspace-1',
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                ownerId: 'owner-1',
                settings: { access: { visibility: 'private' } },
                members: []
            })

            await expect(service.getCapabilities(workspace)).resolves.toEqual({
                canRead: true,
                canRun: true,
                canWrite: false,
                canManage: false
            })
            expect(xpertQueryBuilder.andWhere).toHaveBeenCalledWith('publication.id = :assistantId', {
                assistantId: 'xpert-1'
            })
            expect(xpertQueryBuilder.andWhere).toHaveBeenCalledWith(
                'publication."organizationId" IS NOT DISTINCT FROM :organizationId',
                { organizationId: 'org-1' }
            )
            expect(xpertQueryBuilder.andWhere).toHaveBeenCalledWith(
                `COALESCE(publication.app::jsonb ->> 'public', 'false') = 'true'`
            )
            expect((await service.buildAccess(workspace)).workspace).not.toHaveProperty('members')
            jest.spyOn(RequestContext, 'hasPermission').mockImplementation((p) => p === AIPermissionsEnum.CHAT_VIEW)
            await expect(service.getCapabilities(workspace)).resolves.toEqual({
                canRead: false,
                canRun: true,
                canWrite: false,
                canManage: false
            })
        }
    )

    it('never uses membership or organization sharing after revocation, including for lists', async () => {
        const principal = asVisitor()
        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: principal.tenantId,
            organizationId: 'org-1',
            ownerId: principal.id,
            members: [principal],
            settings: { access: { visibility: 'organization-shared' } }
        })
        xpertQueryBuilder.getRawOne.mockResolvedValue({ workspaceId: workspace.id })
        workspaceQueryBuilder.getMany.mockResolvedValue([workspace])
        expect(await service.findAccessibleWorkspaces()).toHaveLength(1)
        expect(workspaceQueryBuilder.andWhere).toHaveBeenCalledWith('workspace.id = :runtimeWorkspaceId', {
            runtimeWorkspaceId: workspace.id
        })
        expect(await service.findAccessibleWorkspaces(undefined, { purpose: 'authoring' })).toEqual([])
        const none = { canRead: false, canRun: false, canWrite: false, canManage: false }
        expect(await service.getCapabilities({ ...workspace, status: 'archived' })).toEqual(none)
        expect(await service.getCapabilities({ ...workspace, organizationId: 'other' })).toEqual(none)
        expect(await service.getCapabilities({ ...workspace, tenantId: 'other' })).toEqual(none)
        xpertQueryBuilder.getRawOne.mockResolvedValue(null)
        expect(await service.getCapabilities(workspace)).toEqual(none)
        expect(await service.findAccessibleWorkspaces()).toEqual([])
        expect(workspaceQueryBuilder.andWhere).toHaveBeenCalledWith('1 = 0')
        principal.resourceScope = { kind: 'project', projectId: 'project-1' }
        await expect(service.getCapabilities(workspace)).rejects.toThrow()
        await expect(service.findAccessibleWorkspaces()).rejects.toThrow()
    })

    it('allows enterprise xpert client secrets to read and run only their bound enterprise H5 workspace', async () => {
        const principal = {
            id: 'dingtalk-user-1',
            tenantId: 'tenant-1',
            requestedOrganizationId: 'org-1',
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            apiKey: {
                resourceScope: { kind: 'assistant', xpertId: 'xpert-1' }
            },
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT,
            enterpriseH5Scope: {
                platform: 'dingtalk',
                integrationId: 'integration-dingtalk-1'
            }
        } as IApiPrincipal
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(principal)
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(principal)
        xpertQueryBuilder.getRawOne.mockResolvedValue({
            workspaceId: 'workspace-1'
        })

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: true,
            canRun: true,
            canWrite: false,
            canManage: false
        })
        expect(xpertQueryBuilder.andWhere).toHaveBeenCalledWith('xpert."organizationId" = :organizationId', {
            organizationId: 'org-1'
        })
        expect(xpertQueryBuilder.andWhere).toHaveBeenCalledWith(
            `COALESCE(jsonb_extract_path_text((xpert.app)::jsonb, 'channels', :enterpriseH5Platform, 'enabled'), 'false') = 'true'`,
            { enterpriseH5Platform: 'dingtalk' }
        )
        expect(xpertQueryBuilder.andWhere).toHaveBeenCalledWith(
            `jsonb_extract_path_text((xpert.app)::jsonb, 'channels', :enterpriseH5Platform, 'integrationId') = :enterpriseH5IntegrationId`,
            {
                enterpriseH5Platform: 'dingtalk',
                enterpriseH5IntegrationId: 'integration-dingtalk-1'
            }
        )
        expect(xpertQueryBuilder.andWhere).not.toHaveBeenCalledWith(
            `COALESCE((xpert.app)::jsonb ->> 'public', 'false') = 'true'`
        )
    })

    it('limits a workspace key to the bound workspace and current membership', async () => {
        const principal = {
            id: 'owner-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.VIEWER },
            resourceScope: { kind: 'workspace', workspaceId: 'workspace-1' },
            apiKey: {
                resourceScope: { kind: 'workspace', workspaceId: 'workspace-1' }
            },
            principalType: 'api_key',
            type: UserType.USER
        } as IApiPrincipal
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(principal)
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(principal)

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'other-user',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        workspace.members = [{ id: principal.id }]
        await expect(service.getCapabilities(workspace)).resolves.toMatchObject({ canRead: true, canRun: true })
        await expect(service.getCapabilities({ ...workspace, id: 'other' })).resolves.toMatchObject({
            canRead: false,
            canRun: false
        })
        workspace.members = []
        await expect(service.getCapabilities(workspace)).resolves.toMatchObject({ canRead: false, canRun: false })
    })

    it('does not grant public xpert client secrets access to other workspaces', async () => {
        asVisitor()
        xpertQueryBuilder.getRawOne.mockResolvedValue({
            workspaceId: 'workspace-2'
        })

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: false,
            canRun: false,
            canWrite: false,
            canManage: false
        })
    })

    it('does not grant workspace api key access to other workspaces', async () => {
        const principal = {
            id: 'owner-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.VIEWER },
            resourceScope: { kind: 'workspace', workspaceId: 'workspace-2' },
            apiKey: {
                resourceScope: { kind: 'workspace', workspaceId: 'workspace-2' }
            },
            principalType: 'api_key',
            type: UserType.COMMUNICATION
        } as IApiPrincipal
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(principal)
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(principal)

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'other-user',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: false,
            canRun: false,
            canWrite: false,
            canManage: false
        })
    })

    it('does not grant assistant api key access to other workspaces', async () => {
        const principal = {
            id: 'assistant-user-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.VIEWER },
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            apiKey: {
                resourceScope: { kind: 'assistant', xpertId: 'xpert-1' }
            },
            apiKeyUserId: 'assistant-user-1',
            principalType: 'api_key',
            type: UserType.COMMUNICATION
        } as IApiPrincipal
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(principal)
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(principal)
        xpertQueryBuilder.getRawOne.mockResolvedValue({
            workspaceId: 'workspace-2'
        })

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: false,
            canRun: false,
            canWrite: false,
            canManage: false
        })
    })

    it('does not grant assistant api key access when the current user does not match the api key principal user', async () => {
        const principal = {
            id: 'user-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.VIEWER },
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            apiKey: {
                resourceScope: { kind: 'assistant', xpertId: 'xpert-1' }
            },
            apiKeyUserId: 'assistant-user-1',
            principalType: 'api_key',
            type: UserType.COMMUNICATION
        } as IApiPrincipal
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(principal)
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(principal)
        xpertQueryBuilder.getRawOne.mockResolvedValue({
            workspaceId: 'workspace-1'
        })

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: false,
            canRun: false,
            canWrite: false,
            canManage: false
        })
    })

    it('does not grant assistant api key access when the api key principal user cannot be resolved', async () => {
        const principal = {
            id: 'user-1',
            tenantId: 'tenant-1',
            role: { name: RolesEnum.VIEWER },
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            apiKey: {
                resourceScope: { kind: 'assistant', xpertId: 'xpert-1' }
            },
            principalType: 'api_key',
            type: UserType.COMMUNICATION
        } as IApiPrincipal
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(principal)
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(principal)
        xpertQueryBuilder.getRawOne.mockResolvedValue({
            workspaceId: 'workspace-1'
        })

        const workspace = Object.assign(new XpertWorkspace(), {
            id: 'workspace-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'owner-1',
            settings: { access: { visibility: 'private' } },
            members: []
        })

        await expect(service.getCapabilities(workspace)).resolves.toEqual({
            canRead: false,
            canRun: false,
            canWrite: false,
            canManage: false
        })
    })
})

type TestWhereExpressionBuilder = {
    where: jest.Mock
    orWhere: jest.Mock
    andWhere: jest.Mock
}
type TestBrackets = Brackets & {
    whereFactory: (query: TestWhereExpressionBuilder) => void
}

function createWhereExpressionBuilder(): TestWhereExpressionBuilder {
    return {
        where: jest.fn().mockReturnThis(),
        orWhere: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis()
    }
}

function readBrackets(value: unknown): TestBrackets {
    if (value instanceof Brackets && 'whereFactory' in value && typeof value.whereFactory === 'function') {
        return value as TestBrackets
    }

    throw new Error('Expected TypeORM Brackets')
}
