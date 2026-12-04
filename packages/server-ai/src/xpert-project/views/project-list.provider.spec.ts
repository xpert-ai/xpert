import { Test } from '@nestjs/testing'
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { ReadProjectConversationsQuery } from '../../chat-conversation/queries/index'
import { AGENT_WORKBENCH_SLOT, SecretTokenBindingType, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { ProjectListViewProvider } from './project-list.provider'
import { XpertProjectService } from '../project.service'
import { XpertProjectFeatureGuard } from '../guards/project-feature.guard'
import { RequestContext } from '@xpert-ai/plugin-sdk'

jest.mock('../project.service', () => ({ XpertProjectService: class {} }))
jest.mock('../guards/project-feature.guard', () => ({ XpertProjectFeatureGuard: class {} }))
jest.mock('@xpert-ai/plugin-sdk', () => ({
    ViewExtensionProvider: () => () => undefined,
    RequestContext: {
        currentApiPrincipal: jest.fn(),
        currentTenantId: () => 'tenant',
        currentUserId: () => 'user',
        getOrganizationId: () => 'org',
        hasPermissions: jest.fn()
    }
}))

describe('Project list View discovery and authorization', () => {
    const host: XpertResolvedViewHostContext = {
        hostType: 'agent',
        hostId: 'assistant',
        tenantId: 'tenant',
        organizationId: 'org',
        userId: 'user',
        slots: []
    }
    const list = jest.fn(),
        feature = jest.fn()
    const execute = jest.fn()
    let view: ProjectListViewProvider
    beforeEach(async () => {
        jest.resetAllMocks()
        jest.mocked(RequestContext.hasPermissions).mockReturnValue(true)
        const module = await Test.createTestingModule({
            providers: [
                ProjectListViewProvider,
                { provide: XpertProjectService, useValue: { listAssistantProjects: list } },
                { provide: XpertProjectFeatureGuard, useValue: { canActivate: feature } },
                { provide: QueryBus, useValue: { execute } }
            ]
        }).compile()
        view = module.get(ProjectListViewProvider)
    })
    it('opens without a selected project and resolves the Assistant from the trusted host', async () => {
        expect(view.getViewManifests(host, AGENT_WORKBENCH_SLOT)).toMatchObject([
            {
                key: 'list',
                activation: { requiredFeatures: ['project.tasks'] },
                dataSource: { querySchema: { supportsPagination: true, supportsCursor: true } }
            }
        ])
        list.mockResolvedValue({ items: [], total: 0, types: [], assistantName: 'Delivery' })
        await view.getViewData(host, 'list', {
            page: 2,
            pageSize: 5,
            parameters: {
                manageableOnly: true,
                expandedProjectIds: 'cc0b0566-a783-4bac-9a32-cdff2b452c3d',
                directoryPage: 2
            }
        })
        expect(list).toHaveBeenCalledWith({
            xpertId: 'assistant',
            status: 'all',
            manageableOnly: true,
            take: 5,
            skip: 5,
            filter: {}
        })
        expect(feature).toHaveBeenCalledTimes(1)
    })
    it('denies mismatched organization, missing permission and disabled feature before querying project rows', async () => {
        await expect(view.getViewData({ ...host, organizationId: 'other' }, 'list', {})).rejects.toThrow(
            ForbiddenException
        )
        jest.mocked(RequestContext.hasPermissions).mockReturnValueOnce(false)
        expect(view.getViewManifests(host, AGENT_WORKBENCH_SLOT)).toEqual([])
        feature.mockRejectedValueOnce(new ForbiddenException())
        await expect(view.getViewData(host, 'list', {})).rejects.toThrow(ForbiddenException)
        expect(list).not.toHaveBeenCalled()
    })
    it('validates lazy tree scope and bounded parent pagination at the provider boundary', async () => {
        const projectId = 'cc0b0566-a783-4bac-9a32-cdff2b452c3d'
        const conversationId = 'be395f2d-0d7c-4b75-b247-2526175944c9'
        execute.mockResolvedValue({ items: [], nextCursor: null })
        await view.getViewData(host, 'list', {
            pageSize: 20,
            parameters: { operation: 'conversation-tree', projectId, conversationId, section: 'tasks' }
        })
        expect(execute).toHaveBeenCalledWith(
            expect.objectContaining({
                assistantId: host.hostId,
                limit: 20,
                input: expect.objectContaining({ projectId, conversationId })
            })
        )
        for (const patch of [
            { section: 'children' },
            { section: 'tasks', parentId: projectId },
            { section: 'logs' },
            { userId: 'forged' }
        ])
            await expect(
                view.getViewData(host, 'list', {
                    parameters: {
                        operation: 'conversation-tree',
                        projectId,
                        conversationId,
                        section: 'tasks',
                        ...patch
                    }
                })
            ).rejects.toThrow(BadRequestException)
        await expect(
            view.getViewData(host, 'list', {
                pageSize: 100,
                parameters: { operation: 'conversation-tree', projectId, conversationId, section: 'tasks' }
            })
        ).rejects.toThrow(BadRequestException)
    })
    it('excludes non-interactive Assistant secrets', () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT
        } as ReturnType<typeof RequestContext.currentApiPrincipal>)
        expect(view.getViewManifests(host, AGENT_WORKBENCH_SLOT)).toEqual([])
    })
    it('loads only the requested child page, with Assistant identity from the host', async () => {
        execute.mockResolvedValue({ items: [], total: 40 })
        const projectId = 'cc0b0566-a783-4bac-9a32-cdff2b452c3d'
        expect(
            await view.getViewData(host, 'list', {
                page: 2,
                pageSize: 20,
                parameters: { operation: 'conversations', projectId }
            })
        ).toEqual({ items: [], total: 40, page: 2, pageSize: 20 })
        expect(execute).toHaveBeenCalledWith(new ReadProjectConversationsQuery(projectId, host.hostId, 20, 20))
        expect(list).not.toHaveBeenCalled()
    })
    it.each([
        { page: 0 },
        { page: 1.5 },
        { pageSize: 101 },
        { parameters: { operation: 'conversations', projectId: 'invalid' } },
        {
            parameters: {
                operation: 'conversations',
                projectId: 'cc0b0566-a783-4bac-9a32-cdff2b452c3d',
                assistantId: 'forged'
            }
        },
        { parameters: { operation: 'unknown' } },
        { parameters: { expandedProjectIds: 'invalid' } },
        { parameters: { expandedProjectIds: ['cc0b0566-a783-4bac-9a32-cdff2b452c3d'] } }
    ])('rejects invalid paging and forged child parameters: %j', async (query) => {
        await expect(view.getViewData(host, 'list', query)).rejects.toThrow(BadRequestException)
        expect(list).not.toHaveBeenCalled()
        expect(execute).not.toHaveBeenCalled()
    })
    it('projects safe creator attribution independently of ownership, including missing legacy creators', async () => {
        list.mockResolvedValue({
            items: [
                {
                    id: 'project',
                    ownerId: 'new-owner',
                    createdBy: {
                        id: 'original-creator',
                        firstName: 'Ada',
                        lastName: 'Lovelace',
                        email: 'private@example.com',
                        hash: 'secret'
                    }
                },
                { id: 'legacy', ownerId: 'owner' }
            ],
            total: 2,
            types: [],
            assistantName: 'Delivery'
        })
        const result = await view.getViewData(host, 'list', {})
        if (!('items' in result)) throw Error('Expected page')
        expect(result.items[0]).toMatchObject({
            creator: { id: 'original-creator', name: 'Ada Lovelace', imageUrl: null }
        })
        expect(result.items[1]).toMatchObject({ creator: null })
        expect(JSON.stringify(result)).not.toMatch(/private@example|secret|new-owner/)
        expect(execute).not.toHaveBeenCalled()
    })
})
