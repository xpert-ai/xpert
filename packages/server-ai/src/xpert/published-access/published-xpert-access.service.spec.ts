jest.mock('@xpert-ai/plugin-sdk', () => {
    const actual = jest.requireActual('@xpert-ai/plugin-sdk')

    return {
        ...actual,
        RequestContext: {
            currentTenantId: jest.fn(),
            currentUserId: jest.fn(),
            currentUser: jest.fn(),
            getOrganizationId: jest.fn(),
            currentApiPrincipal: jest.fn(),
            hasPermission: jest.fn(() => true),
            isTenantScope: jest.fn()
        }
    }
})

jest.mock('../xpert.entity', () => ({
    Xpert: class Xpert {}
}))

jest.mock('./published-xpert-query', () => ({
    executePublishedXpertQuery: jest.fn((_repository, query, read) => read(query))
}))

import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { ApiKeyBindingType, SecretTokenBindingType, XpertTypeEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Repository } from 'typeorm'
import { AssertUserXpertGrantQuery, UserOrganization } from '@xpert-ai/server-core'
import { QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { PublishedXpertAccessService } from './published-xpert-access.service'
import { Xpert } from '../xpert.entity'
import { runWithPublishedAgent, publishedAgentDelegation } from '../published-agent/with-published-agent'
import { resolvePublishedAgent } from '../published-agent/resolve-published-agent'

function createQueryBuilderMock(options?: { count?: number; rows?: { id: string }[] }) {
    return {
        clone: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        distinct: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        offset: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(options?.rows ?? []),
        getCount: jest.fn().mockResolvedValue(options?.count ?? 0)
    }
}

function asXpertRepository(repository: Partial<Repository<Xpert>>) {
    return repository as unknown as Repository<Xpert>
}

describe('PublishedXpertAccessService', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        ;(RequestContext.currentTenantId as jest.Mock).mockReturnValue('tenant-1')
        ;(RequestContext.currentUserId as jest.Mock).mockReturnValue('user-1')
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(undefined)
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            requestedOrganizationId: 'org-requested'
        })
        ;(RequestContext.isTenantScope as jest.Mock).mockReturnValue(false)
    })

    it('excludes inactive Assistants from catalogs and counts while retaining tenant history lookups', async () => {
        const qb = createQueryBuilderMock()
        const inactive = { id: 'retired', tenantId: 'tenant-1', active: false, publishAt: new Date() }
        const repository = {
            createQueryBuilder: jest.fn().mockReturnValue(qb),
            findOne: jest.fn().mockResolvedValue(inactive)
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))
        await service.findAccessiblePublishedXperts()
        expect(qb.andWhere).toHaveBeenCalledWith('xpert.active = true')
        qb.andWhere.mockClear()
        await service.countAccessiblePublishedXperts()
        expect(qb.andWhere).toHaveBeenCalledWith('xpert.active = true')
        expect(await service.getPublishedXpertInTenant('retired')).toBe(inactive)
    })

    it('returns every published version id in the accessible Xpert family', async () => {
        const xpert = {
            id: 'xpert-current',
            tenantId: 'tenant-1',
            organizationId: 'org-requested',
            workspaceId: 'workspace-1',
            createdById: 'user-1',
            type: XpertTypeEnum.Agent,
            slug: 'demo',
            publishAt: new Date()
        }
        const repository = {
            findOne: jest.fn().mockResolvedValue(xpert),
            find: jest.fn().mockResolvedValue([{ id: 'xpert-current' }, { id: 'xpert-v1' }]),
            createQueryBuilder: jest.fn().mockReturnValue(createQueryBuilderMock({ count: 1 }))
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpertFamilyIds('xpert-current')).resolves.toEqual([
            'xpert-current',
            'xpert-v1'
        ])

        expect(repository.find).toHaveBeenCalledWith(
            expect.objectContaining({
                select: { id: true },
                where: expect.objectContaining({
                    tenantId: 'tenant-1',
                    organizationId: 'org-requested',
                    workspaceId: 'workspace-1',
                    type: XpertTypeEnum.Agent,
                    slug: 'demo'
                })
            })
        )
    })

    it('uses requestedOrganizationId when authorizing assistant access', async () => {
        const qb = createQueryBuilderMock({ count: 1 })
        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-1',
                tenantId: 'tenant-1',
                organizationId: 'org-requested',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn().mockReturnValue(qb)
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-1')).resolves.toMatchObject({
            id: 'xpert-1'
        })
        expect(qb.leftJoin).toHaveBeenCalledWith(
            'xpert.userGroups',
            'userGroup',
            expect.stringContaining(
                'userGroup.tenantId = :tenantId AND userGroup.organizationId = :organizationId AND'
            ),
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'org-requested'
            })
        )
        expect(qb.leftJoin).toHaveBeenCalledWith('xpert.workspace', 'workspace')
        expect(qb.leftJoin).toHaveBeenCalledWith(
            'workspace.members',
            'workspaceMember',
            'workspaceMember.id = :userId',
            expect.objectContaining({
                userId: 'user-1'
            })
        )
    })

    it('allows the creator to access an organization-level published xpert without a user-group grant', async () => {
        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-1',
                tenantId: 'tenant-1',
                organizationId: 'org-requested',
                createdById: 'user-1',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn().mockReturnValue(createQueryBuilderMock({ count: 1 }))
        }

        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-1')).resolves.toMatchObject({
            id: 'xpert-1'
        })
        expect(repository.createQueryBuilder).toHaveBeenCalled()
    })

    it('rejects access when the published xpert cannot be found', async () => {
        const repository = {
            findOne: jest.fn().mockResolvedValue(null),
            createQueryBuilder: jest.fn()
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('missing-xpert')).rejects.toThrow(NotFoundException)
    })

    it('allows a public xpert principal to access only its bound public assistant', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            principalType: 'client_secret',
            clientSecretBindingType: 'public_xpert',
            resourceScope: { kind: 'assistant', xpertId: 'xpert-public-1' },
            apiKey: {
                type: ApiKeyBindingType.ASSISTANT,
                entityId: 'xpert-public-1'
            }
        })
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)

        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-public-1',
                latest: true,
                tenantId: 'tenant-1',
                organizationId: null,
                publishAt: new Date(),
                app: {
                    enabled: true,
                    public: true
                }
            }),
            createQueryBuilder: jest.fn()
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-public-1')).resolves.toMatchObject({
            id: 'xpert-public-1'
        })
        expect(repository.createQueryBuilder).not.toHaveBeenCalled()
    })

    it('rejects a public xpert principal for another assistant', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            principalType: 'client_secret',
            clientSecretBindingType: 'public_xpert',
            resourceScope: { kind: 'assistant', xpertId: 'xpert-public-1' },
            apiKey: {
                type: ApiKeyBindingType.ASSISTANT,
                entityId: 'xpert-public-1'
            }
        })

        const repository = {
            findOne: jest.fn(),
            createQueryBuilder: jest.fn()
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-public-2')).rejects.toThrow(ForbiddenException)
        expect(repository.findOne).not.toHaveBeenCalled()
    })

    it('allows an enterprise xpert principal to access only its bound enterprise H5 assistant', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            requestedOrganizationId: 'org-requested',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT,
            enterpriseH5Scope: {
                platform: 'dingtalk',
                integrationId: 'integration-dingtalk-1'
            },
            resourceScope: { kind: 'assistant', xpertId: 'xpert-enterprise-1' },
            apiKey: {
                type: ApiKeyBindingType.ASSISTANT,
                entityId: 'xpert-enterprise-1'
            }
        })

        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-enterprise-1',
                tenantId: 'tenant-1',
                organizationId: 'org-requested',
                publishAt: new Date(),
                app: {
                    enabled: true,
                    channels: {
                        dingtalk: {
                            enabled: true,
                            integrationId: 'integration-dingtalk-1'
                        }
                    }
                }
            }),
            createQueryBuilder: jest.fn()
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-enterprise-1')).resolves.toMatchObject({
            id: 'xpert-enterprise-1'
        })
        expect(repository.createQueryBuilder).not.toHaveBeenCalled()
    })

    it('rejects an enterprise token after its exact integration channel is replaced', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            requestedOrganizationId: 'org-requested',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT,
            enterpriseH5Scope: {
                platform: 'dingtalk',
                integrationId: 'integration-original'
            },
            resourceScope: { kind: 'assistant', xpertId: 'xpert-enterprise-1' },
            apiKey: {
                type: ApiKeyBindingType.ASSISTANT,
                entityId: 'xpert-enterprise-1'
            }
        })
        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-enterprise-1',
                tenantId: 'tenant-1',
                organizationId: 'org-requested',
                publishAt: new Date(),
                app: {
                    enabled: true,
                    channels: {
                        dingtalk: {
                            enabled: true,
                            integrationId: 'integration-replacement'
                        }
                    }
                }
            }),
            createQueryBuilder: jest.fn()
        }

        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-enterprise-1')).rejects.toThrow(ForbiddenException)
    })

    it('rejects an enterprise xpert principal for another assistant before loading it', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            requestedOrganizationId: 'org-requested',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT,
            enterpriseH5Scope: {
                platform: 'dingtalk',
                integrationId: 'integration-dingtalk-1'
            },
            resourceScope: { kind: 'assistant', xpertId: 'xpert-enterprise-1' },
            apiKey: {
                type: ApiKeyBindingType.ASSISTANT,
                entityId: 'xpert-enterprise-1'
            }
        })

        const repository = {
            findOne: jest.fn(),
            createQueryBuilder: jest.fn()
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-enterprise-2')).rejects.toThrow(ForbiddenException)
        expect(repository.findOne).not.toHaveBeenCalled()
    })

    it('rejects a user xpert session for another assistant', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            id: 'user-1',
            tenantId: 'tenant-1',
            requestedOrganizationId: 'org-requested',
            requestedUserId: 'user-1',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            resourceScope: { kind: 'assistant', xpertId: 'xpert-user-1' },
            apiKey: {
                type: ApiKeyBindingType.ASSISTANT,
                entityId: 'xpert-user-1'
            }
        })

        const repository = {
            findOne: jest.fn(),
            createQueryBuilder: jest.fn()
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-user-2')).rejects.toThrow(ForbiddenException)
        expect(repository.findOne).not.toHaveBeenCalled()
    })

    it.each([
        { kind: 'project', projectId: 'project' },
        { kind: 'conversation', conversationId: 'chat', requesterXpertId: 'requester' }
    ])('revalidates the original $kind grant on every resource read without an HTTP guard', async (grantSource) => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            id: 'user-1',
            tenantId: 'tenant-1',
            requestedOrganizationId: 'org-requested',
            requestedUserId: 'user-1',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            grantSource,
            resourceScope: { kind: 'assistant', xpertId: 'xpert-user-1' },
            apiKey: {
                type: ApiKeyBindingType.ASSISTANT,
                entityId: 'xpert-user-1'
            }
        })

        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-user-1',
                tenantId: 'tenant-1',
                organizationId: 'org-requested',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn().mockReturnValue(createQueryBuilderMock({ count: 1 }))
        }
        const execute = jest.fn()
        const module = await Test.createTestingModule({
            providers: [
                PublishedXpertAccessService,
                { provide: getRepositoryToken(Xpert), useValue: repository },
                { provide: QueryBus, useValue: { execute } }
            ]
        }).compile()
        const service = module.get(PublishedXpertAccessService)

        await expect(service.getAccessiblePublishedXpert('xpert-user-1')).resolves.toMatchObject({
            id: 'xpert-user-1'
        })
        expect(execute).toHaveBeenCalledWith(expect.any(AssertUserXpertGrantQuery))
        execute.mockRejectedValueOnce(new ForbiddenException())
        await expect(service.getAccessiblePublishedXpert('xpert-user-1')).rejects.toThrow(ForbiddenException)
        expect(execute).toHaveBeenCalledTimes(2)
        expect(repository.findOne).toHaveBeenCalledTimes(1)
        expect(repository.createQueryBuilder).toHaveBeenCalled()
        repository.createQueryBuilder.mockReturnValue(createQueryBuilderMock({ count: 0 }))
        await expect(service.getAccessiblePublishedXpert('xpert-user-1')).rejects.toThrow(ForbiddenException)
        await module.close()
    })

    it('discovers resources for the exact delegated audience using the actor organization and membership filters', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            requestedOrganizationId: 'org-requested',
            requestedUserId: 'user-1',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            resourceScope: { kind: 'assistant', xpertId: 'parent' },
            apiKey: { type: ApiKeyBindingType.ASSISTANT, entityId: 'parent' }
        })
        const qb = createQueryBuilderMock({ count: 1, rows: [{ id: 'resource' }] })
        const repository = {
            findOne: jest.fn().mockResolvedValue({ id: 'parent', publishAt: new Date() }),
            find: jest.fn().mockResolvedValue([{ id: 'resource' }]),
            createQueryBuilder: jest.fn().mockReturnValue(qb)
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))
        await expect(
            service.findAccessiblePublishedResources('parent', { where: { type: XpertTypeEnum.Agent } })
        ).resolves.toEqual([{ id: 'resource' }])
        expect(qb.andWhere).not.toHaveBeenCalledWith('xpert.id = :userXpertId', expect.anything())
        expect(qb.where).toHaveBeenCalledWith('xpert.tenantId = :tenantId', { tenantId: 'tenant-1' })
        expect(qb.andWhere).toHaveBeenCalledWith('xpert.publishAt IS NOT NULL')
        expect(qb.leftJoin).toHaveBeenCalledWith('xpert.userGroups', 'userGroup', expect.any(String), {
            tenantId: 'tenant-1',
            organizationId: 'org-requested'
        })
        expect(qb.leftJoin).toHaveBeenCalledWith('workspace.members', 'workspaceMember', expect.any(String), {
            userId: 'user-1'
        })
        await expect(service.findAccessiblePublishedResources('other-parent')).rejects.toThrow(ForbiddenException)
        expect(qb.getRawMany).toHaveBeenCalledTimes(1)
        const options = {
            where: { latest: true, organizationId: 'org-requested' },
            excludeIds: ['bound'],
            skip: 0,
            take: 20
        }
        await expect(service.pageAccessiblePublishedResources(options, 'other-parent')).rejects.toThrow(
            ForbiddenException
        )
        await expect(service.pageAccessiblePublishedResources(options, 'parent')).resolves.toEqual({
            items: [{ id: 'resource' }],
            total: 1
        })
        expect(qb.andWhere).toHaveBeenCalledWith('xpert.id NOT IN (:...excludedIds)', { excludedIds: ['bound'] })
        expect(qb.andWhere).toHaveBeenCalledWith('xpert.organizationId = :whereOrganizationId', {
            whereOrganizationId: 'org-requested'
        })
    })

    it('delegates only the resolved live resource without changing the credential audience, including concurrent reads and revocation', async () => {
        const principal = Object.freeze({
            requestedOrganizationId: 'org-requested',
            requestedUserId: 'user-1',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            resourceScope: Object.freeze({ kind: 'assistant', xpertId: 'parent' }),
            apiKey: { type: ApiKeyBindingType.ASSISTANT, entityId: 'parent' }
        })
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(principal)
        const parent = {
            id: 'parent',
            tenantId: 'tenant-1',
            organizationId: 'org-requested',
            workspaceId: 'workspace',
            publishAt: new Date()
        }
        const expectation = { pluginName: 'bid', templateKey: 'main', agentKey: 'company' }
        const resource = {
            ...parent,
            id: 'resource',
            options: { templateSource: { templateId: 'main', ...expectation } },
            graph: { nodes: [{ type: 'agent', entity: { key: 'company' } }] }
        }
        const qb = createQueryBuilderMock({ rows: [{ id: 'resource' }], count: 1 })
        const repository = {
            findOne: jest.fn(async ({ where }) => (where.id === 'parent' ? parent : resource)),
            find: jest.fn(async () => [resource]),
            createQueryBuilder: jest.fn(() => qb)
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository as never))
        const target = await resolvePublishedAgent(service, { requesterXpertId: 'parent', expectation })
        const run = runWithPublishedAgent('parent', target, async (target) => {
            expect(RequestContext.currentApiPrincipal()).toBe(principal)
            await expect(service.getAccessiblePublishedXpert(target.xpertId)).resolves.toMatchObject({ id: 'resource' })
            await expect(service.getAccessiblePublishedXpert('unrelated')).rejects.toThrow(ForbiddenException)
            qb.getCount.mockResolvedValue(0)
            await expect(service.getAccessiblePublishedXpert(target.xpertId)).rejects.toThrow(ForbiddenException)
            throw Error('operation failed')
        })
        await expect(service.getAccessiblePublishedXpert('resource')).rejects.toThrow(ForbiddenException)
        await expect(run).rejects.toThrow('operation failed')
        expect(publishedAgentDelegation()).toBeUndefined()
        expect(RequestContext.currentApiPrincipal()).toBe(principal)
        await expect(service.getAccessiblePublishedXpert('resource')).rejects.toThrow(ForbiddenException)
        expect(qb.where).toHaveBeenCalledWith('xpert.tenantId = :tenantId', { tenantId: 'tenant-1' })
    })

    it('does not expose a resource catalog to public assistant sessions', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: 'parent' },
            apiKey: { type: ApiKeyBindingType.ASSISTANT, entityId: 'parent' }
        })
        const repository = {
            findOne: jest.fn().mockResolvedValue({ id: 'parent', app: { enabled: true, public: true } }),
            createQueryBuilder: jest.fn()
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))
        await expect(service.findAccessiblePublishedResources('parent')).rejects.toThrow(ForbiddenException)
        await expect(service.pageAccessiblePublishedResources({}, 'parent')).rejects.toThrow(ForbiddenException)
        expect(repository.createQueryBuilder).not.toHaveBeenCalled()
    })

    it('allows workspace members to access a published xpert without a user-group grant', async () => {
        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-1',
                tenantId: 'tenant-1',
                organizationId: 'org-requested',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn().mockReturnValue(createQueryBuilderMock({ count: 1 }))
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-1')).resolves.toMatchObject({
            id: 'xpert-1'
        })
    })

    it('allows a tenant-level published xpert without organization context', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(null)
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)
        ;(RequestContext.isTenantScope as jest.Mock).mockReturnValue(true)

        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-tenant',
                tenantId: 'tenant-1',
                organizationId: null,
                createdById: 'user-admin',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn().mockReturnValue(createQueryBuilderMock({ count: 1 }))
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-tenant')).resolves.toMatchObject({
            id: 'xpert-tenant'
        })
        expect(repository.createQueryBuilder).toHaveBeenCalled()
    })

    it('allows a workspace key to list published assistants in the same workspace without organization context', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            resourceScope: { kind: 'workspace', workspaceId: 'workspace-1' },
            apiKey: {
                type: ApiKeyBindingType.WORKSPACE,
                entityId: 'workspace-1'
            }
        })
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)

        const qb = createQueryBuilderMock({
            rows: [{ id: 'xpert-workspace-1' }]
        })
        const repository = {
            find: jest.fn().mockResolvedValue([
                {
                    id: 'xpert-workspace-1',
                    tenantId: 'tenant-1',
                    organizationId: 'org-hidden',
                    workspaceId: 'workspace-1',
                    publishAt: new Date()
                }
            ]),
            createQueryBuilder: jest.fn().mockReturnValue(qb)
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(
            service.findAccessiblePublishedXperts({
                where: {
                    workspaceId: 'workspace-1',
                    latest: true
                }
            })
        ).resolves.toEqual([
            expect.objectContaining({
                id: 'xpert-workspace-1'
            })
        ])
        expect(qb.leftJoin).not.toHaveBeenCalled()
        expect(qb.andWhere).toHaveBeenCalledWith('xpert.workspaceId = :workspaceId', {
            workspaceId: 'workspace-1'
        })
    })

    it('allows a workspace key to access an organization-level assistant in the same workspace', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            resourceScope: { kind: 'workspace', workspaceId: 'workspace-1' },
            apiKey: {
                type: ApiKeyBindingType.WORKSPACE,
                entityId: 'workspace-1'
            }
        })
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)

        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-workspace-1',
                tenantId: 'tenant-1',
                organizationId: 'org-hidden',
                workspaceId: 'workspace-1',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn()
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-workspace-1')).resolves.toMatchObject({
            id: 'xpert-workspace-1'
        })
        expect(repository.createQueryBuilder).not.toHaveBeenCalled()
    })

    it('checks user-level published access when a workspace key includes requestedUserId', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            resourceScope: { kind: 'workspace', workspaceId: 'workspace-1' },
            apiKey: {
                type: ApiKeyBindingType.WORKSPACE,
                entityId: 'workspace-1'
            },
            requestedUserId: 'user-1',
            requestedOrganizationId: 'org-requested'
        })
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)

        const qb = createQueryBuilderMock({ count: 1 })
        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-workspace-1',
                tenantId: 'tenant-1',
                organizationId: 'org-requested',
                workspaceId: 'workspace-1',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn().mockReturnValue(qb)
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-workspace-1')).resolves.toMatchObject({
            id: 'xpert-workspace-1'
        })
        expect(repository.createQueryBuilder).toHaveBeenCalled()
        expect(qb.andWhere).toHaveBeenCalledWith('xpert.workspaceId = :workspaceApiKeyWorkspaceId', {
            workspaceApiKeyWorkspaceId: 'workspace-1'
        })
        expect(qb.leftJoin).toHaveBeenCalledWith('userGroup.members', 'member', 'member.id = :userId', {
            userId: 'user-1'
        })
    })

    it('rejects a workspace key requested user when published access does not grant the user', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            resourceScope: { kind: 'workspace', workspaceId: 'workspace-1' },
            apiKey: {
                type: ApiKeyBindingType.WORKSPACE,
                entityId: 'workspace-1'
            },
            requestedUserId: 'user-1',
            requestedOrganizationId: 'org-requested'
        })
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)

        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-workspace-1',
                tenantId: 'tenant-1',
                organizationId: 'org-requested',
                workspaceId: 'workspace-1',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn().mockReturnValue(createQueryBuilderMock({ count: 0 }))
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-workspace-1')).rejects.toThrow(
            'You do not have access to this assistant.'
        )
    })

    it('rejects a workspace key when the assistant belongs to another workspace', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            resourceScope: { kind: 'workspace', workspaceId: 'workspace-1' },
            apiKey: {
                type: ApiKeyBindingType.WORKSPACE,
                entityId: 'workspace-1'
            }
        })
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)

        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-workspace-2',
                tenantId: 'tenant-1',
                organizationId: 'org-hidden',
                workspaceId: 'workspace-2',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn()
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-workspace-2')).rejects.toThrow(
            'You do not have access to this assistant.'
        )
        expect(repository.createQueryBuilder).not.toHaveBeenCalled()
    })

    it('rejects an unshared tenant-level published xpert when the current user is inside an organization', async () => {
        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-tenant-org-user',
                tenantId: 'tenant-1',
                organizationId: null,
                createdById: 'user-admin',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn().mockReturnValue(createQueryBuilderMock({ count: 0 }))
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-tenant-org-user')).rejects.toThrow(ForbiddenException)
        expect(repository.createQueryBuilder).toHaveBeenCalled()
    })

    it('allows a tenant-shared workspace published xpert when the current user is inside an organization', async () => {
        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-tenant-shared',
                tenantId: 'tenant-1',
                organizationId: null,
                createdById: 'user-admin',
                publishAt: new Date(),
                workspace: {
                    settings: {
                        access: {
                            visibility: 'tenant-shared'
                        }
                    }
                }
            }),
            createQueryBuilder: jest.fn().mockReturnValue(createQueryBuilderMock({ count: 1 }))
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-tenant-shared')).resolves.toMatchObject({
            id: 'xpert-tenant-shared'
        })
        expect(repository.createQueryBuilder).toHaveBeenCalled()
    })

    it('still requires organization context for an organization-level published xpert', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(null)
        ;(RequestContext.getOrganizationId as jest.Mock).mockReturnValue(null)

        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-org',
                tenantId: 'tenant-1',
                organizationId: 'org-requested',
                createdById: 'user-admin',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn()
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-org')).rejects.toThrow(
            'Organization context is required to access published assistants.'
        )
    })

    it('includes creator-owned xperts in the accessible published xpert list', async () => {
        const qb = createQueryBuilderMock({
            rows: [{ id: 'xpert-1' }]
        })
        const repository = {
            find: jest.fn().mockResolvedValue([
                {
                    id: 'xpert-1',
                    tenantId: 'tenant-1',
                    organizationId: 'org-requested',
                    createdById: 'user-1',
                    publishAt: new Date()
                }
            ]),
            createQueryBuilder: jest.fn().mockReturnValue(qb)
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(
            service.findAccessiblePublishedXperts({
                where: {
                    type: XpertTypeEnum.Agent,
                    latest: true
                }
            })
        ).resolves.toEqual([
            expect.objectContaining({
                id: 'xpert-1'
            })
        ])
        expect(qb.getRawMany).toHaveBeenCalled()
    })

    it('enriches listed xperts with current workspace capabilities', async () => {
        const qb = createQueryBuilderMock({
            rows: [{ id: 'xpert-1' }]
        })
        const repository = {
            find: jest.fn().mockResolvedValue([
                {
                    id: 'xpert-1',
                    tenantId: 'tenant-1',
                    organizationId: 'org-requested',
                    workspaceId: 'workspace-1',
                    workspace: {
                        id: 'workspace-1'
                    },
                    publishAt: new Date()
                }
            ]),
            createQueryBuilder: jest.fn().mockReturnValue(qb)
        }
        const workspaceAccessService = {
            buildAccess: jest.fn(async (workspace: any) => ({
                workspace: {
                    ...workspace,
                    capabilities: {
                        canRead: true,
                        canRun: true,
                        canWrite: true,
                        canManage: false
                    }
                }
            }))
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository), workspaceAccessService as any)

        const result = await service.findAccessiblePublishedXperts({
            where: {
                type: XpertTypeEnum.Agent,
                latest: true
            }
        })

        expect(repository.find).toHaveBeenCalledWith(
            expect.objectContaining({
                relations: expect.objectContaining({
                    workspace: expect.objectContaining({
                        members: true
                    }),
                    userGroups: true
                })
            })
        )
        expect(workspaceAccessService.buildAccess).toHaveBeenCalledWith({ id: 'workspace-1' })
        expect((result[0].workspace as any).capabilities.canWrite).toBe(true)
    })

    it('includes ordered columns in the distinct select list for PostgreSQL compatibility', async () => {
        const qb = createQueryBuilderMock({
            rows: [{ id: 'xpert-1' }]
        })
        const repository = {
            find: jest.fn().mockResolvedValue([
                {
                    id: 'xpert-1',
                    tenantId: 'tenant-1',
                    organizationId: 'org-requested',
                    createdById: 'user-1',
                    publishAt: new Date()
                }
            ]),
            createQueryBuilder: jest.fn().mockReturnValue(qb)
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await service.findAccessiblePublishedXperts({
            where: {
                type: XpertTypeEnum.Agent,
                latest: true
            },
            order: {
                createdAt: 'DESC'
            }
        })

        expect(qb.addSelect).toHaveBeenCalledWith('xpert.createdAt', 'order_createdAt')
    })

    it('applies an exact Organization filter before pagination and counting', async () => {
        const qb = createQueryBuilderMock({ rows: [] })
        const repository = {
            find: jest.fn().mockResolvedValue([]),
            createQueryBuilder: jest.fn().mockReturnValue(qb)
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await service.findAccessiblePublishedXperts({
            where: { organizationId: 'org-requested' },
            skip: 10,
            take: 20
        })

        expect(qb.andWhere).toHaveBeenCalledWith('xpert.organizationId = :whereOrganizationId', {
            whereOrganizationId: 'org-requested'
        })
        expect(qb.skip).toHaveBeenCalledWith(10)
        expect(qb.take).toHaveBeenCalledWith(20)
        expect(qb.limit).toHaveBeenCalledWith(20)
        expect(qb.offset).toHaveBeenCalledWith(10)
        expect(qb.addOrderBy).toHaveBeenCalledWith('xpert.id', 'ASC')
    })

    it('rejects access when none of creator, workspace membership, or user-group membership grants access', async () => {
        const repository = {
            findOne: jest.fn().mockResolvedValue({
                id: 'xpert-1',
                tenantId: 'tenant-1',
                organizationId: 'org-requested',
                publishAt: new Date()
            }),
            createQueryBuilder: jest.fn().mockReturnValue(createQueryBuilderMock({ count: 0 }))
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))

        await expect(service.getAccessiblePublishedXpert('xpert-1')).rejects.toThrow(ForbiddenException)
    })
})

describe('Published human access for collaboration recipients', () => {
    const actor = { tenantId: 'recipient-tenant', organizationId: 'recipient-org', userId: 'recipient' }
    it('uses the persisted recipient and ignores ambient sender and delegated token audience', async () => {
        const qb = createQueryBuilderMock({ count: 1 })
        const xpert = { id: 'assistant', ...actor }
        const repository = {
            createQueryBuilder: jest.fn().mockReturnValue(qb),
            findOne: jest.fn().mockResolvedValue(xpert)
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockImplementation(() => {
            throw new Error('Must not read sender context')
        })
        await expect(service.getAccessiblePublishedXpertForActor('assistant', actor)).resolves.toBe(xpert)
        expect(qb.leftJoin).toHaveBeenCalledWith(
            UserOrganization,
            'actorMembership',
            expect.stringContaining('actorMembership.isActive = :actorMembershipActive'),
            { actorMembershipActive: true }
        )
        const membershipPredicate = qb.leftJoin.mock.calls.find((call) => call[1] === 'actorMembership')[2]
        for (const field of ['tenantId', 'organizationId', 'userId']) {
            expect(membershipPredicate).toContain(`actorMembership.${field} = :${field}`)
        }
        expect(qb.leftJoin).toHaveBeenCalledWith(
            'workspace.members',
            'workspaceMember',
            'workspaceMember.id = :userId',
            { userId: actor.userId }
        )
        expect(qb.where).toHaveBeenCalledWith('xpert.tenantId = :tenantId', { tenantId: actor.tenantId })
        expect(repository.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 'assistant', tenantId: actor.tenantId, publishAt: expect.anything() }
            })
        )
    })
    it('loads a tenant-shared Assistant authorized for an actor inside an organization', async () => {
        const qb = createQueryBuilderMock({ count: 1 })
        const xpert = { id: 'shared-assistant', tenantId: actor.tenantId, organizationId: null }
        const repository = {
            createQueryBuilder: jest.fn().mockReturnValue(qb),
            findOne: jest
                .fn()
                .mockImplementation(async (options: { where: { organizationId?: string } }) =>
                    options.where.organizationId === undefined ? xpert : null
                )
        }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))
        await expect(service.getAccessiblePublishedXpertForActor(xpert.id, actor)).resolves.toBe(xpert)
        expect(qb.getCount).toHaveBeenCalled()
    })
    it('fails closed when the human grant is revoked', async () => {
        const qb = createQueryBuilderMock({ count: 0 })
        const repository = { createQueryBuilder: jest.fn().mockReturnValue(qb), findOne: jest.fn() }
        const service = new PublishedXpertAccessService(asXpertRepository(repository))
        await expect(service.getAccessiblePublishedXpertForActor('assistant', actor)).rejects.toThrow(
            ForbiddenException
        )
        expect(repository.findOne).not.toHaveBeenCalled()
    })
})
