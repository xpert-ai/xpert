import { GrantAssistantAccessCommand } from '../xpert/sharing/grant-assistant-access.command'
jest.mock('../xpert/xpert.entity', () => ({
    Xpert: class Xpert {}
}))

import { ConflictException, ForbiddenException, Logger } from '@nestjs/common'
import {
    LanguagesEnum,
    RolesEnum,
    type TXpertMarketplaceBusinessCategory,
    type TXpertMarketplaceCollaborationMode,
    type TXpertMarketplaceTechnicalCategory,
    UserGroupManagedByEnum,
    UserGroupManagedEntityTypeEnum,
    XpertAccessRequestStatusEnum,
    XpertTypeEnum
} from '@xpert-ai/contracts'
import { User, UserGroup } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource, EntityManager, Repository } from 'typeorm'
import type { Xpert } from '../xpert/xpert.entity'
import { XpertWorkspaceAccessService } from '../xpert-workspace'
import type { XpertWorkspace } from '../xpert-workspace/workspace.entity'
import { XpertAccessRequest } from './xpert-access-request.entity'
import { XpertMarketplaceService } from './xpert-marketplace.service'

function asRepository<T extends object>(repository: Partial<Repository<T>>) {
    return repository as unknown as Repository<T>
}

function createDiscoverableXpert(overrides: Partial<Xpert> = {}) {
    return {
        id: 'xpert-1',
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        createdById: 'owner-1',
        slug: 'support-agent',
        name: 'Support Agent',
        type: XpertTypeEnum.Agent,
        latest: true,
        publishAt: new Date('2026-01-01T00:00:00.000Z'),
        userGroups: [],
        ...overrides
    } as Xpert
}

function createCategorizedXpert(
    id: string,
    businessCategory: TXpertMarketplaceBusinessCategory,
    collaborationMode: TXpertMarketplaceCollaborationMode,
    technicalCategory: TXpertMarketplaceTechnicalCategory
) {
    return createDiscoverableXpert({
        id,
        marketplace: {
            businessCategories: [businessCategory],
            collaborationModes: [collaborationMode],
            technical: {
                agentCount: 1,
                toolsetCount: 0,
                knowledgebaseCount: 0,
                externalXpertCount: 0,
                workflowNodeCount: 0,
                workflowNodeTypes: [],
                categories: [technicalCategory],
                collaborationModes: [collaborationMode]
            }
        }
    })
}

function createRequest(overrides: Partial<XpertAccessRequest> = {}) {
    return {
        id: 'request-1',
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        xpertId: 'xpert-1',
        requesterId: 'user-1',
        status: XpertAccessRequestStatusEnum.REQUESTED,
        reason: 'Need it for support triage',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...overrides
    } as XpertAccessRequest
}

function createWorkspace(overrides: Partial<XpertWorkspace> = {}) {
    return {
        id: 'workspace-1',
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        name: 'Workspace',
        status: 'active',
        ownerId: 'owner-1',
        members: [],
        ...overrides
    } as XpertWorkspace
}

function createDiscoverableQueryBuilder(xpert: Xpert | null = createDiscoverableXpert()) {
    return {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(xpert),
        getMany: jest.fn().mockResolvedValue(xpert ? [xpert] : [])
    }
}

function createService(options?: {
    xpert?: Xpert | null
    xperts?: Xpert[]
    existingRequest?: XpertAccessRequest | null
    decisionRequest?: XpertAccessRequest | null
    reviewableRequests?: XpertAccessRequest[]
    managedGroup?: UserGroup | null
    requester?: User | null
    canManageWorkspace?: boolean
}) {
    const queryBuilder = createDiscoverableQueryBuilder(options?.xpert)
    if (options?.xperts) {
        queryBuilder.getMany.mockResolvedValue(options.xperts)
    }
    const requestQueryBuilder = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([])
    }
    const xpertRepository = {
        createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
        save: jest.fn().mockImplementation(async (entity: Xpert) => entity)
    }
    const transaction = { getRepository: () => requestRepository }
    const requestRepository = {
        manager: {
            transaction: jest.fn(async (work: (manager: typeof transaction) => Promise<unknown>) => work(transaction))
        },
        findOneOrFail: jest.fn().mockResolvedValue(options?.decisionRequest),
        createQueryBuilder: jest.fn().mockReturnValue(requestQueryBuilder),
        find: jest.fn().mockResolvedValue(options?.reviewableRequests ?? []),
        findOne: jest.fn().mockResolvedValueOnce(options?.existingRequest ?? options?.decisionRequest ?? null),
        create: jest.fn().mockImplementation((input: Partial<XpertAccessRequest>) => input as XpertAccessRequest),
        save: jest.fn().mockImplementation(async (entity: XpertAccessRequest) => entity)
    }
    const createdGroup = {
        id: 'group-1',
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        name: 'Xpert access - Support Agent',
        managedBy: UserGroupManagedByEnum.XPERT_MARKETPLACE,
        managedEntityType: UserGroupManagedEntityTypeEnum.XPERT,
        managedEntityId: 'xpert-1',
        members: []
    } as UserGroup
    const userGroupRepository = {
        findOne: jest.fn().mockResolvedValue(options?.managedGroup ?? null),
        create: jest.fn().mockReturnValue(createdGroup),
        save: jest.fn().mockImplementation(async (entity: UserGroup) => ({
            ...entity,
            id: entity.id ?? 'group-1'
        }))
    }
    const userRepository = {
        findOne: jest.fn().mockResolvedValue(
            options?.requester === undefined
                ? ({
                      id: 'user-1',
                      tenantId: 'tenant-1',
                      email: 'user@example.com'
                  } as User)
                : options.requester
        )
    }
    const workspaceAccessService = new XpertWorkspaceAccessService(asRepository<XpertWorkspace>({}))
    jest.spyOn(workspaceAccessService, 'getCapabilities').mockImplementation(async (workspace: XpertWorkspace) => {
        const canManage = options?.canManageWorkspace ?? workspace.ownerId === RequestContext.currentUserId()
        return {
            canRead: canManage,
            canRun: canManage,
            canWrite: canManage,
            canManage
        }
    })
    const xpertTemplateService = {
        getMarketplaceRecommendedTemplates: jest
            .fn()
            .mockResolvedValue(
                [
                    '@xpert-ai/plugin-sites:sites-builder-assistant',
                    '@xpert-ai/plugin-docx-editor:docx-editor-assistant',
                    'xpert--client-browser-automation-tools',
                    '@xpert-ai/plugin-presentation-studio:presentation-studio-assistant'
                ].map((id) => ({ id }))
            )
    }

    const publishedAccess = {
        countAccessiblePublishedXperts: jest.fn().mockResolvedValue(0),
        accessiblePublishedIds: jest.fn().mockResolvedValue(new Set<string>())
    }
    const commandBus = { execute: jest.fn().mockResolvedValue({ groupId: options?.managedGroup?.id ?? 'group-1' }) }
    const service = new XpertMarketplaceService(
        asRepository<Xpert>(xpertRepository),
        asRepository<XpertAccessRequest>({
            ...requestRepository,
            manager: requestRepository.manager as unknown as EntityManager
        }),
        workspaceAccessService,
        xpertTemplateService as never,
        commandBus as never,
        publishedAccess as never
    )

    return {
        service,
        queryBuilder,
        requestQueryBuilder,
        xpertRepository,
        requestRepository,
        userGroupRepository,
        userRepository,
        workspaceAccessService,
        xpertTemplateService,
        createdGroup,
        commandBus,
        publishedAccess
    }
}

describe('XpertMarketplaceService', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'user-1',
            tenantId: 'tenant-1',
            role: {
                name: RolesEnum.VIEWER,
                rolePermissions: []
            }
        })
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    it.each(['match', 'updated'] as const)(
        'orders cards by %s before paging and returns the chat slug',
        async (sort) => {
            const { service, xpertRepository, publishedAccess, workspaceAccessService, requestQueryBuilder } =
                createService()
            const base = new DataSource({ type: 'postgres' }).createQueryBuilder().from('xpert', 'xpert')
            xpertRepository.createQueryBuilder.mockReturnValue(base)
            jest.spyOn(base, 'leftJoin').mockReturnThis()
            const plans: (typeof base)[] = []
            const clone = base.clone.bind(base)
            jest.spyOn(base, 'clone').mockImplementation(() => {
                const plan = clone()
                plans.push(plan)
                jest.spyOn(plan, 'leftJoin').mockReturnThis()
                jest.spyOn(plan, 'getRawMany').mockResolvedValue(
                    plans.length === 1
                        ? [
                              { id: 'area-2', name: ' Services ' },
                              { id: 'area-1', name: 'Finance' }
                          ]
                        : [
                              {
                                  id: 'xpert-1',
                                  slug: 'support-agent',
                                  owner: 'owner-1',
                                  active: true,
                                  workspaceId: 'workspace-1',
                                  marketplace: {
                                      capabilityTags: ['support'],
                                      technical: { categories: ['workflow'], agentCount: 2 }
                                  }
                              },
                              { id: 'inactive', owner: 'owner-1', active: false, workspaceId: 'workspace-2' },
                              { id: 'owned', owner: 'user-1', active: false },
                              { id: 'pending', owner: 'owner-2', active: true }
                          ]
                )
                return plan
            })
            jest.spyOn(base, 'getCount').mockResolvedValue(64)
            const capabilities = jest
                .spyOn(workspaceAccessService, 'getResourceCapabilities')
                .mockResolvedValue(
                    new Map([['workspace-1', { canRead: true, canWrite: true, canRun: true, canManage: true }]])
                )
            requestQueryBuilder.getMany.mockResolvedValue([createRequest({ xpertId: 'pending' })])
            publishedAccess.accessiblePublishedIds.mockResolvedValue(new Set(['xpert-1']))
            jest.spyOn(service, 'findReviewableRequests').mockResolvedValue([createRequest()])

            const result = await service.findCards({
                skip: 60,
                take: 60,
                sort,
                search: 'support',
                businessAreaIds: ['area-1'],
                businessCategories: ['sales'],
                technicalCategories: ['workflow']
            })

            const [areas, page] = plans
            expect(areas.getQuery()).toContain('LOWER(xpert.slug)')
            expect(areas.getQuery()).not.toContain('businessAreaIds')
            expect(areas.getQuery()).not.toContain('LIMIT')
            const sql = page.getQuery().replace(/\s+/g, ' ')
            expect(sql).toContain('xpert.slug AS "slug"')
            expect(sql).toContain('area.id IN (:...businessAreaIds)')
            expect(sql).toContain('ARRAY[:...technicalCategories]')
            expect(sql).toContain('ARRAY[:...businessCategories]')
            if (sort === 'match') {
                expect(sql).toMatch(
                    /ORDER BY .*featured.* DESC, .*businessCategories.*capabilityTags.*categories.*agentCount.* DESC,/
                )
            } else {
                expect(sql).toContain("ORDER BY date_trunc('milliseconds', xpert.updatedAt) DESC,")
            }
            expect(sql).toContain('xpert.publishAt DESC, xpert.id ASC LIMIT 60 OFFSET 60')
            expect(publishedAccess.accessiblePublishedIds).toHaveBeenCalledWith(['xpert-1', 'pending'])
            expect(capabilities).toHaveBeenCalledWith(['workspace-1', 'workspace-2'])
            expect(result).toMatchObject({
                total: 64,
                reviewableCount: 1,
                businessAreas: [
                    { id: 'area-1', name: 'Finance' },
                    { id: 'area-2', name: 'Services' }
                ],
                items: [
                    {
                        xpert: { id: 'xpert-1', slug: 'support-agent' },
                        accessStatus: 'accessible',
                        canReview: true,
                        marketplace: { capabilityTags: ['support'], technical: { agentCount: 2 } }
                    },
                    { accessStatus: 'not_requested', canReview: false },
                    { accessStatus: 'owned', canReview: true },
                    { accessStatus: 'requested', canReview: false }
                ]
            })
        }
    )

    it('returns configured agent templates in order without replacing published agents', async () => {
        const xperts = [createDiscoverableXpert({ id: 'published-agent', marketplace: { featured: true } })]
        const { service, xpertTemplateService } = createService({ xperts })

        const result = await service.findMarketplace({ sort: 'match' }, LanguagesEnum.SimplifiedChinese)

        expect(result.items.map((item) => item.xpert.id)).toEqual(['published-agent'])
        expect(result.recommendedTemplates.map((item) => item.id)).toEqual([
            '@xpert-ai/plugin-sites:sites-builder-assistant',
            '@xpert-ai/plugin-docx-editor:docx-editor-assistant',
            'xpert--client-browser-automation-tools',
            '@xpert-ai/plugin-presentation-studio:presentation-studio-assistant'
        ])
        expect(xpertTemplateService.getMarketplaceRecommendedTemplates).toHaveBeenCalledWith(
            LanguagesEnum.SimplifiedChinese
        )
    })

    it('preserves the requested marketplace page when recommended templates fail to load', async () => {
        const error = new Error('template catalog unavailable')
        const loggerSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
        const xperts = [
            createDiscoverableXpert({ id: 'agent-1' }),
            createDiscoverableXpert({ id: 'agent-2' }),
            createDiscoverableXpert({ id: 'agent-3' })
        ]
        const { service, xpertTemplateService } = createService({ xperts })
        xpertTemplateService.getMarketplaceRecommendedTemplates.mockRejectedValueOnce(error)

        const result = await service.findMarketplace({ skip: 1, take: 1 }, LanguagesEnum.English)

        expect(result.items.map((item) => item.xpert.id)).toEqual(['agent-2'])
        expect(result.items).toHaveLength(1)
        expect(result.total).toBe(3)
        expect(result.recommendedTemplates).toEqual([])
        expect(loggerSpy).toHaveBeenCalledWith(
            "Failed to load Xpert marketplace recommended templates for language 'en': template catalog unavailable",
            error.stack
        )
    })

    it('matches any selected value within a filter group and requires every active group to match', async () => {
        const xperts = [
            createCategorizedXpert('featured-agent', 'featured', 'single-agent', 'knowledge-retrieval'),
            createCategorizedXpert('sales-agent', 'sales', 'multi-agent', 'tool-calling'),
            createCategorizedXpert('finance-agent', 'finance', 'multi-agent', 'tool-calling')
        ]
        const { service } = createService({ xperts })

        const sameGroup = await service.findMarketplace(
            { businessCategories: ['featured', 'sales'] },
            LanguagesEnum.English
        )
        expect(sameGroup.items.map((item) => item.xpert.id).sort()).toEqual(['featured-agent', 'sales-agent'])

        const acrossGroups = await service.findMarketplace(
            {
                businessCategories: ['featured', 'sales'],
                collaborationModes: ['multi-agent'],
                technicalCategories: ['tool-calling', 'database']
            },
            LanguagesEnum.English
        )
        expect(acrossGroups.items.map((item) => item.xpert.id)).toEqual(['sales-agent'])
    })

    it('filters the complete catalog by business-area identity and categories before pagination', async () => {
        const salesArea = { id: 'area-sales', name: 'Sales' }
        const financeArea = { id: 'area-finance', name: 'Finance' }
        const xperts = [
            ...Array.from({ length: 201 }, (_, index) => createDiscoverableXpert({ id: `unassigned-${index}` })),
            createDiscoverableXpert({
                id: 'sales-productivity',
                businessArea: salesArea,
                businessAreaId: salesArea.id,
                marketplace: { businessCategories: ['productivity'] }
            }),
            createDiscoverableXpert({
                id: 'sales-communication',
                businessArea: salesArea,
                businessAreaId: salesArea.id,
                marketplace: { businessCategories: ['communication'] }
            }),
            createDiscoverableXpert({
                id: 'finance',
                businessArea: financeArea,
                businessAreaId: financeArea.id,
                marketplace: { businessCategories: ['productivity'] }
            })
        ]
        const { service, queryBuilder } = createService({ xperts })
        const result = await service.findMarketplace({
            businessAreaIds: ['area-sales'],
            businessCategories: ['productivity'],
            take: 1
        })
        expect(result.items.map((item) => item.xpert.id)).toEqual(['sales-productivity'])
        expect(result.total).toBe(1)
        expect(result.businessAreas).toEqual([financeArea, salesArea])
        expect(queryBuilder.leftJoinAndSelect).toHaveBeenCalledWith('xpert.businessArea', 'businessArea')
        expect(queryBuilder.take).not.toHaveBeenCalled()

        const empty = await service.findMarketplace({ businessAreaIds: ['unavailable-area'] })
        expect(empty.total).toBe(0)
        expect(empty.businessAreas).toEqual([financeArea, salesArea])
    })

    it('allows a new request when an approved grant has been revoked', async () => {
        const existingRequest = createRequest({ status: XpertAccessRequestStatusEnum.APPROVED })
        const { service, requestRepository } = createService({ existingRequest })
        await service.requestAccess('xpert-1', { reason: 'Access needed again' })
        expect(requestRepository.save).toHaveBeenCalledWith(
            expect.objectContaining({
                status: XpertAccessRequestStatusEnum.REQUESTED,
                reviewedAt: null,
                reason: 'Access needed again'
            })
        )
    })

    it('returns the existing requested access request instead of creating a duplicate', async () => {
        const existingRequest = createRequest()
        const { service, requestRepository } = createService({
            existingRequest
        })

        const result = await service.requestAccess('xpert-1', {
            reason: 'Please approve again'
        })

        expect(result).toMatchObject({
            id: 'request-1',
            xpertId: 'xpert-1',
            status: XpertAccessRequestStatusEnum.REQUESTED,
            reason: 'Need it for support triage'
        })
        expect(requestRepository.create).not.toHaveBeenCalled()
        expect(requestRepository.save).not.toHaveBeenCalled()
    })

    it('only returns requests for workspaces the current user can manage', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const reviewableRequest = createRequest({
            requesterId: 'requester-2',
            xpert: createDiscoverableXpert({
                workspace: createWorkspace()
            })
        })
        const { service, workspaceAccessService } = createService({
            reviewableRequests: [reviewableRequest],
            canManageWorkspace: false
        })

        await expect(service.findReviewableRequests()).resolves.toEqual([])
        expect(workspaceAccessService.getCapabilities).toHaveBeenCalledWith(reviewableRequest.xpert?.workspace)
    })

    it('does not return the current users own request even when they manage the workspace', async () => {
        const ownRequest = createRequest({
            xpert: createDiscoverableXpert({
                createdById: 'user-1',
                workspace: createWorkspace({ ownerId: 'user-1' })
            })
        })
        const { service, workspaceAccessService } = createService({
            reviewableRequests: [ownRequest],
            canManageWorkspace: true
        })

        await expect(service.findReviewableRequests()).resolves.toEqual([])
        expect(workspaceAccessService.getCapabilities).not.toHaveBeenCalled()
    })

    it('limits the application queue to the selected expert and current organization', async () => {
        const { service, requestRepository } = createService()
        await service.findReviewableRequests('xpert-1')
        expect(requestRepository.find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { tenantId: 'tenant-1', organizationId: 'org-1', xpertId: 'xpert-1', status: 'requested' }
            })
        )
    })
    it.each(['approveRequest', 'rejectRequest'] as const)(
        'blocks %s for a decided, mismatched or resubmitted request',
        async (method) => {
            const request = createRequest({
                requesterId: 'other',
                xpert: createDiscoverableXpert({ workspace: createWorkspace() })
            })
            for (const [status, xpertId, submittedAt] of [
                [XpertAccessRequestStatusEnum.REJECTED, request.xpertId, request.updatedAt.toISOString()],
                [XpertAccessRequestStatusEnum.APPROVED, request.xpertId, request.updatedAt.toISOString()],
                [XpertAccessRequestStatusEnum.REQUESTED, 'different', request.updatedAt.toISOString()],
                [XpertAccessRequestStatusEnum.REQUESTED, request.xpertId, '2025-01-01T00:00:00.000Z']
            ] as const) {
                const { service, requestRepository, commandBus } = createService({
                    decisionRequest: createRequest({ ...request, status }),
                    canManageWorkspace: true
                })
                await expect(service[method](request.id, undefined, { xpertId, submittedAt })).rejects.toThrow(
                    ConflictException
                )
                expect(requestRepository.findOne).toHaveBeenCalledWith(
                    expect.objectContaining({
                        where: { id: request.id, xpertId, tenantId: 'tenant-1', organizationId: 'org-1' },
                        lock: { mode: 'pessimistic_write' }
                    })
                )
                expect(requestRepository.save).not.toHaveBeenCalled()
                expect(commandBus.execute).not.toHaveBeenCalled()
            }
        }
    )

    it('rejects approve decisions when global xpert edit permission lacks workspace management access', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const decisionRequest = createRequest({
            requesterId: 'requester-2',
            xpert: createDiscoverableXpert({
                createdById: 'owner-1',
                workspace: createWorkspace()
            })
        })
        const { service, requestRepository } = createService({
            decisionRequest,
            canManageWorkspace: false
        })

        await expect(service.approveRequest('request-1')).rejects.toThrow(ForbiddenException)
        expect(requestRepository.save).not.toHaveBeenCalled()
    })

    it('rejects reject decisions without workspace management access', async () => {
        const decisionRequest = createRequest({
            requesterId: 'requester-2',
            xpert: createDiscoverableXpert({
                workspace: createWorkspace()
            })
        })
        const { service, requestRepository } = createService({
            decisionRequest,
            canManageWorkspace: false
        })

        await expect(service.rejectRequest('request-1')).rejects.toThrow(ForbiddenException)
        expect(requestRepository.save).not.toHaveBeenCalled()
    })

    it('rejects approve decisions for the current users own request', async () => {
        const decisionRequest = createRequest({
            xpert: createDiscoverableXpert({
                createdById: 'user-1',
                workspace: createWorkspace({ ownerId: 'user-1' })
            })
        })
        const { service, requestRepository } = createService({
            decisionRequest,
            canManageWorkspace: true
        })

        await expect(service.approveRequest('request-1')).rejects.toThrow(ForbiddenException)
        expect(requestRepository.save).not.toHaveBeenCalled()
    })

    it('rejects reject decisions for the current users own request', async () => {
        const decisionRequest = createRequest({
            xpert: createDiscoverableXpert({
                createdById: 'user-1',
                workspace: createWorkspace({ ownerId: 'user-1' })
            })
        })
        const { service, requestRepository } = createService({
            decisionRequest,
            canManageWorkspace: true
        })

        await expect(service.rejectRequest('request-1')).rejects.toThrow(ForbiddenException)
        expect(requestRepository.save).not.toHaveBeenCalled()
    })

    it('approves by creating the managed marketplace access user group and binding it to the xpert', async () => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('owner-1')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'owner-1',
            tenantId: 'tenant-1',
            role: {
                name: RolesEnum.VIEWER,
                rolePermissions: []
            }
        })

        const xpert = createDiscoverableXpert({
            createdById: 'owner-1',
            workspace: createWorkspace(),
            userGroups: []
        })
        const decisionRequest = createRequest({
            requesterId: 'user-1',
            xpert
        })
        const { service, xpertRepository, requestRepository, userGroupRepository, commandBus } = createService({
            decisionRequest
        })

        const result = await service.approveRequest('request-1', {
            response: 'Approved'
        })

        expect(commandBus.execute).toHaveBeenCalledWith(
            new GrantAssistantAccessCommand(
                'xpert-1',
                'user-1',
                expect.objectContaining({ getRepository: expect.any(Function) })
            )
        )
        expect(userGroupRepository.save).not.toHaveBeenCalled()
        expect(xpertRepository.save).not.toHaveBeenCalled()
        expect(requestRepository.save).toHaveBeenCalledWith(
            expect.objectContaining({
                status: XpertAccessRequestStatusEnum.APPROVED,
                reviewerId: 'owner-1',
                response: 'Approved',
                accessGroupId: 'group-1'
            })
        )
        expect(result).toMatchObject({
            status: XpertAccessRequestStatusEnum.APPROVED,
            reviewerId: 'owner-1',
            accessGroupId: 'group-1'
        })
    })

    it('approves by reusing the existing managed marketplace access user group', async () => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('owner-1')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'owner-1',
            tenantId: 'tenant-1',
            role: {
                name: RolesEnum.VIEWER,
                rolePermissions: []
            }
        })

        const existingGroup = {
            id: 'group-existing',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            managedBy: UserGroupManagedByEnum.XPERT_MARKETPLACE,
            managedEntityType: UserGroupManagedEntityTypeEnum.XPERT,
            managedEntityId: 'xpert-1',
            members: []
        } as UserGroup
        const xpert = createDiscoverableXpert({
            createdById: 'owner-1',
            workspace: createWorkspace(),
            userGroups: []
        })
        const decisionRequest = createRequest({
            requesterId: 'user-1',
            xpert
        })
        const { service, xpertRepository, requestRepository, userGroupRepository, commandBus } = createService({
            decisionRequest,
            managedGroup: existingGroup
        })

        const result = await service.approveRequest('request-1')

        expect(commandBus.execute).toHaveBeenCalledWith(
            new GrantAssistantAccessCommand(
                'xpert-1',
                'user-1',
                expect.objectContaining({ getRepository: expect.any(Function) })
            )
        )
        expect(userGroupRepository.save).not.toHaveBeenCalled()
        expect(xpertRepository.save).not.toHaveBeenCalled()
        expect(requestRepository.save).toHaveBeenCalledWith(
            expect.objectContaining({
                status: XpertAccessRequestStatusEnum.APPROVED,
                accessGroupId: 'group-existing'
            })
        )
        expect(result).toMatchObject({
            status: XpertAccessRequestStatusEnum.APPROVED,
            accessGroupId: 'group-existing'
        })
    })
    it('uses the runtime policy to classify access rather than trusting stored group membership', async () => {
        const { service, publishedAccess } = createService()
        publishedAccess.countAccessiblePublishedXperts.mockResolvedValueOnce(1).mockResolvedValueOnce(0)
        expect((await service.getMarketplaceItem('xpert-1')).accessStatus).toBe('accessible')
        expect((await service.getMarketplaceItem('xpert-1')).accessStatus).toBe('not_requested')
        expect(publishedAccess.countAccessiblePublishedXperts).toHaveBeenCalledWith({ id: 'xpert-1' })
    })

    it('does not mark an approval successful if the shared recipient policy rejects it', async () => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('owner-1')
        const { service, commandBus, requestRepository } = createService({
            decisionRequest: createRequest({ xpert: createDiscoverableXpert() })
        })
        commandBus.execute.mockRejectedValue(new ForbiddenException())
        await expect(service.approveRequest('request-1')).rejects.toBeInstanceOf(ForbiddenException)
        expect(requestRepository.save).not.toHaveBeenCalled()
    })

    it('lists and reads shared tenant experts without any organization request or approval lookup', async () => {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(null)
        const xpert = createDiscoverableXpert({
            organizationId: null,
            workspace: createWorkspace({ organizationId: null, settings: { access: { visibility: 'tenant-shared' } } })
        })
        const { service, requestRepository, workspaceAccessService } = createService({ xpert })
        const result = await service.findMarketplace()
        expect(result.items[0]).toMatchObject({ accessStatus: 'accessible', request: null, canReview: false })
        expect(result.reviewableCount).toBe(0)
        expect(await service.getMarketplaceItem(xpert.id)).toMatchObject({ accessStatus: 'accessible', request: null })
        expect(requestRepository.createQueryBuilder).not.toHaveBeenCalled()
        expect(requestRepository.find).not.toHaveBeenCalled()
        expect(requestRepository.findOne).not.toHaveBeenCalled()
        expect(workspaceAccessService.getCapabilities).not.toHaveBeenCalled()
    })

    it.each([null, 'org-1'])(
        'keeps tenant and organization discovery predicates isolated for %s',
        async (organizationId) => {
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
            const { service, queryBuilder } = createService({ xperts: [] })
            await service.findMarketplace()
            // Compile the actual nested TypeORM predicates without connecting to a database.
            const qb = new DataSource({ type: 'postgres' })
                .createQueryBuilder()
                .select('xpert.id')
                .from('xpert', 'xpert')
            for (const [condition, parameters] of [
                ...queryBuilder.where.mock.calls,
                ...queryBuilder.andWhere.mock.calls
            ]) {
                qb.andWhere(condition, parameters)
            }
            const sql = qb.getQuery()
            expect(qb.getParameters().tenantId).toBe('tenant-1')
            expect(sql).toContain('xpert.organizationId IS NULL')
            expect(sql).toContain('workspace.id IS NOT NULL')
            expect(sql).toContain("= 'tenant-shared'")
            expect(sql).toContain('xpert.publishAt IS NOT NULL')
            if (organizationId) {
                expect(sql).toContain('OR xpert.organizationId = :organizationId')
                expect(qb.getParameters().organizationId).toBe(organizationId)
            } else {
                expect(sql).not.toContain('xpert.organizationId = :organizationId')
                expect(qb.getParameters()).not.toHaveProperty('organizationId')
            }
        }
    )

    it('continues to require an organization for access-request writes', async () => {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(null)
        const { service, requestRepository, userGroupRepository } = createService()
        await expect(service.requestAccess('xpert-1')).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.approveRequest('request-1')).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.rejectRequest('request-1')).rejects.toBeInstanceOf(ForbiddenException)
        expect(requestRepository.save).not.toHaveBeenCalled()
        expect(userGroupRepository.save).not.toHaveBeenCalled()
    })

    it('requires an authenticated user even when the tenant catalog is empty', async () => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(null)
        const { service } = createService({ xperts: [] })
        await expect(service.findMarketplace()).rejects.toBeInstanceOf(ForbiddenException)
    })
})
