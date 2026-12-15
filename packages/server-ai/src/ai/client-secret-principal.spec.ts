import { IncomingHttpHeaders, IncomingMessage } from 'http'
import { UnauthorizedException } from '@nestjs/common'
import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import type { DataSource } from 'typeorm'
import { SecretTokenStrategy } from '../../../server/src/secret-token/secret-token.strategy'
import { clientSecretQueries } from './client-secret.test-fixture'

describe('client secret domain principals', () => {
    const ORGANIZATION_SCOPE = 'organization'
    function createStrategy() {
        const secretTokenService = { findBySecret: jest.fn() }
        const apiKeyService = { findOneOrFailByIdString: jest.fn(), resolvePrincipal: jest.fn() }
        const userService = {
            findOneByIdWithinTenant: jest.fn().mockResolvedValue({
                id: 'end-user-1',
                tenantId: 'tenant-1',
                type: 'communication'
            })
        }
        const queryBuilder = {
            select: jest.fn(),
            from: jest.fn(),
            where: jest.fn(),
            andWhere: jest.fn(),
            getRawOne: jest.fn().mockResolvedValue({ id: 'xpert-1' })
        }
        queryBuilder.select.mockReturnValue(queryBuilder)
        queryBuilder.from.mockReturnValue(queryBuilder)
        queryBuilder.where.mockReturnValue(queryBuilder)
        queryBuilder.andWhere.mockReturnValue(queryBuilder)
        const dataSource = {
            createQueryBuilder: jest.fn().mockReturnValue(queryBuilder)
        }

        return {
            strategy: new SecretTokenStrategy(
                secretTokenService as never,
                apiKeyService as never,
                clientSecretQueries(userService, dataSource as unknown as DataSource)
            ),
            secretTokenService,
            apiKeyService,
            userService,
            queryBuilder
        }
    }

    async function authenticate(strategy: SecretTokenStrategy, req: { headers: IncomingHttpHeaders }) {
        return new Promise<unknown>((resolve, reject) => {
            Object.assign(strategy, { success: resolve, fail: reject, error: reject })
            strategy.authenticate(req as IncomingMessage, { session: false })
        })
    }

    it('resolves public xpert client secrets without loading an api key', async () => {
        const { strategy, secretTokenService, apiKeyService, userService } = createStrategy()
        secretTokenService.findBySecret.mockResolvedValue({
            id: 'secret-token-1',
            type: SecretTokenBindingType.PUBLIC_XPERT,
            entityId: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            createdById: 'anonymous-user-1',
            validUntil: new Date(Date.now() + 60_000),
            expired: false
        })
        userService.findOneByIdWithinTenant.mockResolvedValue({
            id: 'anonymous-user-1',
            tenantId: 'tenant-1',
            type: 'communication'
        })
        const req = {
            headers: {
                'x-client-secret': 'cs-x-public',
                'organization-id': 'org-other'
            }
        }

        const principal = await authenticate(strategy, req)

        expect(apiKeyService.findOneOrFailByIdString).not.toHaveBeenCalled()
        expect(userService.findOneByIdWithinTenant).toHaveBeenCalledWith(
            'anonymous-user-1',
            'tenant-1',
            expect.objectContaining({
                relations: ['role', 'role.rolePermissions', 'employee']
            })
        )
        expect(principal).toMatchObject({
            id: 'anonymous-user-1',
            tenantId: 'tenant-1',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            clientSecretId: 'secret-token-1',
            requestedOrganizationId: 'org-1',
            apiKey: {
                type: 'assistant',
                entityId: 'xpert-1'
            }
        })
        expect(req.headers).toMatchObject({
            'organization-id': 'org-1',
            'x-scope-level': ORGANIZATION_SCOPE
        })
    })

    it.each([
        { id: 'owner' },
        { tenantId: 'other' },
        { tenantId: undefined },
        { type: UserType.USER },
        { isActive: false }
    ])('rejects invalid public visitor identity %j before constructing compatibility metadata', async (override) => {
        const { strategy, secretTokenService, userService } = createStrategy()
        secretTokenService.findBySecret.mockResolvedValue({
            id: 'secret',
            type: SecretTokenBindingType.PUBLIC_XPERT,
            entityId: 'xpert-1',
            tenantId: 'tenant-1',
            createdById: 'visitor',
            validUntil: new Date(Date.now() + 60_000)
        })
        userService.findOneByIdWithinTenant.mockResolvedValue({
            id: 'visitor',
            tenantId: 'tenant-1',
            type: UserType.COMMUNICATION,
            ...override
        })
        await expect(authenticate(strategy, { headers: { 'x-client-secret': 'cs-x-public' } })).rejects.toBeInstanceOf(
            UnauthorizedException
        )
    })

    it('rejects an issued public credential when its publication is no longer public, latest or available', async () => {
        const { strategy, secretTokenService, queryBuilder, userService } = createStrategy()
        secretTokenService.findBySecret.mockResolvedValue({
            id: 'secret',
            type: SecretTokenBindingType.PUBLIC_XPERT,
            entityId: 'xpert',
            tenantId: 'tenant',
            organizationId: 'org',
            createdById: 'visitor',
            validUntil: new Date(Date.now() + 60_000),
            expired: false
        })
        queryBuilder.getRawOne.mockResolvedValue(null)
        await expect(authenticate(strategy, { headers: { 'x-client-secret': 'cs-x-public' } })).rejects.toBeInstanceOf(
            UnauthorizedException
        )
        expect(userService.findOneByIdWithinTenant).not.toHaveBeenCalled()
        expect(queryBuilder.andWhere).toHaveBeenCalledWith('xpert.latest = true')
        expect(queryBuilder.andWhere).toHaveBeenCalledWith('xpert."tenantId" = :tenantId', { tenantId: 'tenant' })
        expect(queryBuilder.andWhere).toHaveBeenCalledWith(
            'xpert."organizationId" IS NOT DISTINCT FROM :organizationId',
            {
                organizationId: 'org'
            }
        )
    })

    it.each([
        { kind: 'assistant' },
        { kind: 'project', projectId: 'project-1' },
        { kind: 'conversation', conversationId: 'conversation-1', requesterXpertId: 'assistant-1' }
    ])('restores the persisted delegation source: %j', async (grantSource) => {
        const { strategy, secretTokenService, userService } = createStrategy()
        secretTokenService.findBySecret.mockResolvedValue({
            id: 'secret',
            type: SecretTokenBindingType.USER_XPERT,
            entityId: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            createdById: 'user-1',
            validUntil: new Date(Date.now() + 60_000),
            expired: false,
            grantSource
        })
        userService.findOneByIdWithinTenant.mockResolvedValue({ id: 'user-1', tenantId: 'tenant-1', type: 'user' })
        const result = await authenticate(strategy, { headers: { 'x-client-secret': 'cs-x-test' } })
        expect(result).toMatchObject({ grantSource })
    })
    it.each([
        { kind: 'project', projectId: '' },
        { kind: 'project', projectId: 'project-1', tenantId: 'forged' },
        { kind: 'conversation', conversationId: 'conversation-1' },
        { kind: 'all' }
    ])('rejects malformed persisted delegation without widening its source: %j', async (grantSource) => {
        const { strategy, secretTokenService, userService } = createStrategy()
        secretTokenService.findBySecret.mockResolvedValue({
            id: 'secret',
            type: SecretTokenBindingType.USER_XPERT,
            entityId: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            createdById: 'user-1',
            validUntil: new Date(Date.now() + 60_000),
            expired: false,
            grantSource
        })
        userService.findOneByIdWithinTenant.mockResolvedValue({ id: 'user-1', tenantId: 'tenant-1', type: 'user' })
        await expect(authenticate(strategy, { headers: { 'x-client-secret': 'cs-x-test' } })).rejects.toBeInstanceOf(
            UnauthorizedException
        )
    })
    it('resolves user xpert client secrets as an assistant-scoped delegated user', async () => {
        const { strategy, secretTokenService, apiKeyService, userService } = createStrategy()
        secretTokenService.findBySecret.mockResolvedValue({
            id: 'secret-token-user-1',
            type: SecretTokenBindingType.USER_XPERT,
            entityId: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            createdById: 'end-user-1',
            validUntil: new Date(Date.now() + 60_000),
            expired: false
        })
        userService.findOneByIdWithinTenant.mockResolvedValue({
            id: 'end-user-1',
            tenantId: 'tenant-1',
            type: 'user'
        })
        const req = {
            headers: {
                'x-client-secret': 'cs-x-user',
                'organization-id': 'org-other'
            }
        }

        const principal = await authenticate(strategy, req)

        expect(apiKeyService.findOneOrFailByIdString).not.toHaveBeenCalled()
        expect(userService.findOneByIdWithinTenant).toHaveBeenCalledWith(
            'end-user-1',
            'tenant-1',
            expect.objectContaining({
                relations: ['role', 'role.rolePermissions', 'employee']
            })
        )
        expect(principal).toMatchObject({
            id: 'end-user-1',
            tenantId: 'tenant-1',
            principalType: 'client_secret',
            clientSecretBindingType: 'user_xpert',
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            clientSecretId: 'secret-token-user-1',
            requestedUserId: 'end-user-1',
            requestedOrganizationId: 'org-1',
            apiKey: {
                type: 'assistant',
                entityId: 'xpert-1',
                userId: 'end-user-1'
            }
        })
        expect(req.headers).toMatchObject({
            'organization-id': 'org-1',
            'x-scope-level': ORGANIZATION_SCOPE
        })
    })

    it('resolves enterprise xpert client secrets as an assistant-scoped bound user', async () => {
        const { strategy, secretTokenService, apiKeyService, userService, queryBuilder } = createStrategy()
        secretTokenService.findBySecret.mockResolvedValue({
            id: 'secret-token-enterprise-1',
            type: SecretTokenBindingType.ENTERPRISE_XPERT,
            entityId: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            enterpriseH5Scope: {
                platform: 'dingtalk',
                integrationId: 'integration-1'
            },
            createdById: 'dingtalk-user-1',
            validUntil: new Date(Date.now() + 60_000),
            expired: false
        })
        userService.findOneByIdWithinTenant.mockResolvedValue({
            id: 'dingtalk-user-1',
            tenantId: 'tenant-1',
            type: 'user'
        })
        const req = {
            headers: {
                'x-client-secret': 'cs-x-enterprise',
                'organization-id': 'org-other'
            }
        }

        const principal = await authenticate(strategy, req)

        expect(apiKeyService.findOneOrFailByIdString).not.toHaveBeenCalled()
        expect(queryBuilder.andWhere).toHaveBeenCalledWith(
            `jsonb_extract_path_text((xpert.app)::jsonb, 'channels', :enterpriseH5Platform, 'integrationId') = :enterpriseH5IntegrationId`,
            { enterpriseH5Platform: 'dingtalk', enterpriseH5IntegrationId: 'integration-1' }
        )
        expect(principal).toMatchObject({
            id: 'dingtalk-user-1',
            tenantId: 'tenant-1',
            principalType: 'client_secret',
            clientSecretBindingType: 'enterprise_xpert',
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            clientSecretId: 'secret-token-enterprise-1',
            enterpriseH5Scope: {
                platform: 'dingtalk',
                integrationId: 'integration-1'
            },
            requestedUserId: 'dingtalk-user-1',
            requestedOrganizationId: 'org-1',
            apiKey: {
                type: 'assistant',
                entityId: 'xpert-1',
                userId: 'dingtalk-user-1'
            }
        })
        expect(req.headers).toMatchObject({
            'organization-id': 'org-1',
            'x-scope-level': ORGANIZATION_SCOPE
        })
    })

    it('rejects legacy enterprise xpert secrets without an exact enterprise H5 channel scope', async () => {
        const { strategy, secretTokenService, apiKeyService, userService } = createStrategy()
        secretTokenService.findBySecret.mockResolvedValue({
            id: 'secret-token-enterprise-legacy',
            type: SecretTokenBindingType.ENTERPRISE_XPERT,
            entityId: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            createdById: 'dingtalk-user-1',
            validUntil: new Date(Date.now() + 60_000),
            expired: false
        })

        await expect(
            authenticate(strategy, {
                headers: {
                    'x-client-secret': 'cs-x-enterprise-legacy'
                }
            })
        ).rejects.toBeInstanceOf(UnauthorizedException)
        expect(apiKeyService.findOneOrFailByIdString).not.toHaveBeenCalled()
        expect(userService.findOneByIdWithinTenant).not.toHaveBeenCalled()
    })

    it('rejects enterprise xpert secrets after their exact channel is disabled or changed', async () => {
        const { strategy, secretTokenService, userService, queryBuilder } = createStrategy()
        secretTokenService.findBySecret.mockResolvedValue({
            id: 'secret-token-enterprise-disabled',
            type: SecretTokenBindingType.ENTERPRISE_XPERT,
            entityId: 'xpert-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            enterpriseH5Scope: {
                platform: 'dingtalk',
                integrationId: 'integration-1'
            },
            createdById: 'dingtalk-user-1',
            validUntil: new Date(Date.now() + 60_000),
            expired: false
        })
        queryBuilder.getRawOne.mockResolvedValue(null)

        await expect(
            authenticate(strategy, {
                headers: {
                    'x-client-secret': 'cs-x-enterprise-disabled'
                }
            })
        ).rejects.toBeInstanceOf(UnauthorizedException)
        expect(userService.findOneByIdWithinTenant).not.toHaveBeenCalled()
    })
    it.each(['human-A', 'human-B'])(
        'restores the real human %s with an exact conversation audience and no API key',
        async (userId) => {
            const { strategy, secretTokenService, apiKeyService, userService } = createStrategy()
            secretTokenService.findBySecret.mockResolvedValue({
                id: 'session',
                type: SecretTokenBindingType.USER_CONVERSATION,
                entityId: 'group-D',
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                createdById: userId,
                validUntil: new Date(Date.now() + 60_000)
            })
            userService.findOneByIdWithinTenant.mockResolvedValue({
                id: userId,
                tenantId: 'tenant-1',
                type: UserType.USER
            })
            const req = {
                headers: {
                    authorization: 'Bearer cs-x-test',
                    'organization-id': 'forged-org',
                    'tenant-id': 'forged-tenant',
                    'x-principal-user-id': 'forged-user'
                }
            }
            const principal = await authenticate(strategy, req)
            expect(principal).toMatchObject({
                id: userId,
                principalType: 'client_secret',
                requestedOrganizationId: 'org-1',
                clientSecretBindingType: SecretTokenBindingType.USER_CONVERSATION,
                resourceScope: { kind: 'conversation', conversationId: 'group-D' }
            })
            expect(principal).not.toHaveProperty('apiKey')
            expect(req.headers).toMatchObject({ 'tenant-id': 'tenant-1', 'organization-id': 'org-1' })
            expect(req.headers).not.toHaveProperty('x-principal-user-id')
            expect(apiKeyService.resolvePrincipal).not.toHaveBeenCalled()
        }
    )
})
