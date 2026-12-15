jest.mock('../runtime/app-platform-knowledge-access', () => ({ appPlatformKnowledgeIds: jest.fn() }))
jest.mock('@xpert-ai/server-core', () => ({
    ...jest.requireActual('@xpert-ai/server-core'),
    RequestContext: jest.requireActual('@xpert-ai/plugin-sdk').RequestContext
}))
import { IApiPrincipal, KnowledgebasePermission, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { ForbiddenException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { KnowledgebaseService } from '../management/knowledgebase.service'
import { appPlatformKnowledgeIds } from '../runtime/app-platform-knowledge-access'
import { KnowledgebaseGetOneHandler } from '../queries/handlers/get-one.handler'
import { createKnowledgeRetriever } from '../retrieval/retriever'

function fixture() {
    const row = { id: 'assigned', workspaceId: 'authoring-workspace', createdById: 'maintenance-user' }
    const query = {
        setFindOptions: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(row)
    }
    const repository = {
        manager: {},
        createQueryBuilder: jest.fn().mockReturnValue(query),
        find: jest.fn().mockResolvedValue([row])
    }
    const workspace = { assertCan: jest.fn() }
    const service = new KnowledgebaseService(
        repository as never,
        workspace as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never
    )
    const resourceAccess = { authorize: jest.fn().mockResolvedValue(false) }
    const tenantLibraries = { find: jest.fn().mockResolvedValue(null) }
    Object.assign(service, { resourceAccess, tenantLibraries })
    return { service, row, query, repository, workspace, resourceAccess, tenantLibraries }
}

describe('managed application knowledge access', () => {
    beforeEach(() => {
        jest.mocked(appPlatformKnowledgeIds).mockResolvedValue(['assigned'])
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
    })
    afterEach(() => {
        jest.restoreAllMocks()
        jest.clearAllMocks()
    })

    it('builds public retrieval tools through bound dependencies while management reads remain denied', async () => {
        const f = fixture()
        const visitor: IApiPrincipal = {
            id: 'visitor',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            clientSecretId: 'session',
            resourceScope: { kind: 'assistant', xpertId: 'assistant' }
        }
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(visitor)
        jest.mocked(appPlatformKnowledgeIds).mockResolvedValue(null)
        const findPublicBound = jest.fn().mockResolvedValue([{ ...f.row, name: 'Published docs', metadataSchema: [] }])
        Object.assign(f.service, { assistantRetrieval: { findPublicBound } })
        const manage = jest.spyOn(f.service, 'findOne').mockRejectedValue(new ForbiddenException())
        const handler = new KnowledgebaseGetOneHandler(f.service)
        const queryBus = { execute: (query) => handler.execute(query) } as QueryBus
        const retriever = createKnowledgeRetriever(queryBus, 'assigned')
        await expect(retriever.toTool()).resolves.toMatchObject({ name: 'retriever-assigned' })
        await expect(retriever.toFilterOptionsTool()).resolves.toBeDefined()
        expect(manage).not.toHaveBeenCalled()
        expect(findPublicBound).toHaveBeenCalledWith(
            ['assigned'],
            {},
            expect.objectContaining({
                select: expect.objectContaining({ id: true, name: true, metadataSchema: true })
            })
        )
        const scope = { tenantId: 'tenant', organizationId: 'org', xpertId: 'assistant' }
        await expect(f.service.findAllForSearch(['assigned'], scope)).resolves.toMatchObject({ total: 1 })
        expect(findPublicBound).toHaveBeenLastCalledWith(['assigned'], scope)
        await expect(handler.execute({ input: { id: 'assigned' } } as never)).rejects.toBeInstanceOf(ForbiddenException)

        findPublicBound.mockRejectedValue(new ForbiddenException())
        await expect(f.service.findOneForSearch('unbound')).rejects.toBeInstanceOf(ForbiddenException)
        await expect(f.service.findAllForSearch(['unbound'], scope)).rejects.toBeInstanceOf(ForbiddenException)
        expect(manage).toHaveBeenCalledTimes(1)
    })

    it('reads an assigned library without granting authoring workspace membership', async () => {
        const f = fixture()
        await expect(f.service.findOne('assigned', { select: { id: true } })).resolves.toBe(f.row)
        expect(f.query.addSelect).toHaveBeenCalledWith('kb.id')
        expect(f.query.andWhere).toHaveBeenCalledWith('kb.tenantId = :tenant AND kb.organizationId = :organization', {
            tenant: 'tenant',
            organization: 'org'
        })
        expect(f.resourceAccess.authorize).toHaveBeenCalledWith('assigned', 'read')
        expect(f.workspace.assertCan).not.toHaveBeenCalled()
    })

    it('rejects an unrelated or revoked library', async () => {
        const f = fixture()
        jest.mocked(appPlatformKnowledgeIds).mockResolvedValue([])
        await expect(f.service.findOne('assigned')).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('enforces resource authorization even when resourceRef is omitted from the selected fields', async () => {
        const f = fixture()
        f.resourceAccess.authorize.mockRejectedValue(new ForbiddenException())
        await expect(f.service.findOne('assigned', { select: { id: true } })).rejects.toBeInstanceOf(ForbiddenException)
        expect(f.resourceAccess.authorize).toHaveBeenCalledWith('assigned', 'read')
    })

    it('allows a separately authorized resource library outside the application library list', async () => {
        const f = fixture()
        jest.mocked(appPlatformKnowledgeIds).mockResolvedValue([])
        f.resourceAccess.authorize.mockResolvedValue(true)
        await expect(f.service.findOne('assigned')).resolves.toBe(f.row)
    })

    it('does not query rows when no application libraries are available', async () => {
        const f = fixture()
        jest.mocked(appPlatformKnowledgeIds).mockResolvedValue([])
        await expect(f.service.getAllByWorkspace('workspace', {}, true, { id: 'user' } as never)).resolves.toEqual({
            items: [],
            total: 0
        })
        expect(f.repository.find).not.toHaveBeenCalled()
    })

    it('limits library discovery to the assigned IDs and current tenant and organization', async () => {
        const f = fixture()
        await expect(
            f.service.getAllByWorkspace('workspace', { take: 10 }, true, { id: 'user' } as never)
        ).resolves.toEqual({ items: [f.row], total: 1 })
        expect(appPlatformKnowledgeIds).toHaveBeenCalledWith(f.repository.manager, 'workspace')
        expect(f.repository.find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    tenantId: 'tenant',
                    organizationId: 'org',
                    id: expect.anything(),
                    publishAt: expect.anything()
                }),
                take: 10
            })
        )
    })

    it('omits assigned libraries whose resource policy denies reading', async () => {
        const f = fixture()
        f.resourceAccess.authorize.mockRejectedValue(new ForbiddenException())
        await expect(f.service.getAllByWorkspace('workspace', {}, true, { id: 'user' } as never)).resolves.toEqual({
            items: [],
            total: 0
        })
    })

    it('allows writes to the assigned application library without authoring workspace access', async () => {
        const f = fixture()
        await expect(f.service.assertKnowledgebaseWriteAccess('assigned')).resolves.toBe(f.row)
        expect(f.resourceAccess.authorize).toHaveBeenCalledWith('assigned', 'write')
        expect(f.workspace.assertCan).not.toHaveBeenCalled()
    })

    it('retains resource write denial even for an assigned library', async () => {
        const f = fixture()
        f.resourceAccess.authorize.mockResolvedValueOnce(true).mockRejectedValueOnce(new ForbiddenException())
        await expect(f.service.assertKnowledgebaseWriteAccess('assigned')).rejects.toBeInstanceOf(ForbiddenException)
    })

    it.each(['findOne', 'findOneByIdString'] as const)(
        'allows tenant public reads through %s for enrolled accounts',
        async (method) => {
            const f = fixture()
            const shared = {
                ...f.row,
                workspaceId: null,
                organizationId: null,
                permission: KnowledgebasePermission.Public
            }
            jest.mocked(appPlatformKnowledgeIds).mockResolvedValue([])
            f.tenantLibraries.find.mockResolvedValue(shared)
            await expect(f.service[method]('assigned')).resolves.toMatchObject({ id: shared.id })
            expect(f.tenantLibraries.find).toHaveBeenCalled()
            expect(f.repository.createQueryBuilder).not.toHaveBeenCalled()
            expect(appPlatformKnowledgeIds).not.toHaveBeenCalled()
        }
    )

    it('does not turn tenant library read access into write access for an organization caller', async () => {
        const f = fixture()
        jest.spyOn(RequestContext, 'hasRole').mockReturnValue(false)
        f.tenantLibraries.find.mockResolvedValue({ ...f.row, workspaceId: null })
        await expect(f.service.assertKnowledgebaseWriteAccess('assigned')).rejects.toBeInstanceOf(ForbiddenException)
        expect(f.resourceAccess.authorize).not.toHaveBeenCalled()
        expect(f.repository.createQueryBuilder).not.toHaveBeenCalled()
    })

    it('retains the ordinary tenant library lookup when the account is not enrolled', async () => {
        const f = fixture()
        jest.mocked(appPlatformKnowledgeIds).mockResolvedValue(null)
        f.tenantLibraries.find.mockResolvedValue(f.row)
        await expect(f.service.findOne('assigned')).resolves.toBe(f.row)
        expect(f.repository.createQueryBuilder).not.toHaveBeenCalled()
    })
})
