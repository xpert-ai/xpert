jest.mock('../xpert/xpert.service', () => ({ XpertService: class XpertService {} }))
jest.mock('../xpert', () => ({
    PublishedXpertAccessService: class PublishedXpertAccessService {},
    AssistantModelSelectionService: class AssistantModelSelectionService {}
}))

import { randomUUID } from 'node:crypto'
import {
    Controller,
    ForbiddenException,
    Get,
    INestApplication,
    NotFoundException,
    Query,
    UseGuards
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { CqrsModule } from '@nestjs/cqrs'
import { AuthGuard } from '@nestjs/passport'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import {
    ApiKeyBindingType,
    AIPermissionsEnum,
    type IUser,
    PermissionsEnum,
    SecretTokenBindingType,
    UserType
} from '@xpert-ai/contracts'
import { RequestContext, RequestContextMiddleware } from '@xpert-ai/plugin-sdk'
import { assistantRuntimeCredential, AuthorizationModule, UserService } from '@xpert-ai/server-core'
import { AssistantModelSelectionService, PublishedXpertAccessService } from '../xpert'
import { AssistantsController } from './assistant.controller'
import { DataSource, EntitySchema } from 'typeorm'
import { ResolveAssistantApiKeyUserHandler } from '../xpert/commands/handlers/resolve-assistant-api-key-user.handler'
import { XpertService } from '../xpert/xpert.service'
import { XpertPrincipalService } from '../xpert/assistant-principal/index'
import { assertWorkbenchPrincipal } from './workbench-principal'
import { RequestContextMiddleware as LegacyContext } from '../../../server/src/core/context/request-context.middleware'
import { IntegrationService } from '../../../server/src/integration'
import { Organization } from '../../../server/src/organization/organization.entity'
import { RolePermission } from '../../../server/src/role-permission/role-permission.entity'
import { SecretTokenService } from '../../../server/src/secret-token/secret-token.service'
import { SecretTokenStrategy } from '../../../server/src/secret-token/secret-token.strategy'
import { Permissions } from '../../../server/src/shared/decorators/permissions'
import { EndpointPermissionInterceptor } from '../../../server/src/shared/guards/endpoint-permission.interceptor'
import { TenantScopeGuard } from '../../../server/src/shared/guards/tenant-scope.guard'
import {
    createAuthorizationDatabase,
    seedAuthorizationDatabase
} from '../../../server/src/shared/testing/authorization-db.test-fixture'
import { ResolveUserOrganizationAccessHandler } from '../../../server/src/user-organization/commands/handlers/resolve-user-organization-access.handler'
import { UserOrganization } from '../../../server/src/user-organization/user-organization.entity'
import { ExecutionUserLoader } from '../../../server/src/user/execution-identity/execution-user-loader'
import { User } from '../../../server/src/user/user.entity'
import { ApiKey } from '../../../server/src/api-key/api-key.entity'
import { ApiKeyController } from '../../../server/src/api-key/api-key.controller'
import { ApiKeyService } from '../../../server/src/api-key/api-key.service'
import { ApiKeyStrategy } from '../../../server/src/api-key/api-key.strategy'
import { hashPersonalApiKey } from '../../../server/src/api-key/personal-api-key/personal-api-key-token'
import { UseApiKeyQuery } from '../../../server/src/api-key/queries/api-key.use.query'
import { UseApiKeyHandler } from '../../../server/src/api-key/queries/handlers/api-key.use.handler'

const assistantId = '8d9e7191-0959-4c4e-bdac-10a781a28d04'
const assistants = new EntitySchema({
    name: 'Xpert',
    tableName: 'xpert',
    columns: {
        id: { type: String, primary: true },
        tenantId: { type: String },
        organizationId: { type: String, nullable: true },
        slug: { type: String, nullable: true },
        userId: { type: String, nullable: true },
        active: { type: Boolean, default: true }
    }
})

@Controller('runtime')
@Permissions(AIPermissionsEnum.CHAT_VIEW)
class RuntimeController {
    @Get('key')
    @UseGuards(AuthGuard('api-key'), TenantScopeGuard)
    key() {
        return { user: RequestContext.currentUser(), principal: RequestContext.currentApiPrincipal() }
    }

    @Get('secret')
    @UseGuards(AuthGuard('client-secret'), TenantScopeGuard)
    secret() {
        return this.key()
    }

    @Get('assistant')
    @UseGuards(AuthGuard('api-key'), TenantScopeGuard)
    assistant(@Query('xpertId') xpertId?: string, @Query('tenantId') tenantId?: string) {
        assertWorkbenchPrincipal(RequestContext.currentApiPrincipal(), {
            threadId: 'thread',
            from: 'api',
            xpertId: xpertId ?? assistantId,
            tenantId: tenantId ?? 'tenant-a',
            organizationId: 'org-a'
        })
        return { allowed: true }
    }

    @Get('manage')
    @UseGuards(AuthGuard('api-key'), TenantScopeGuard)
    @Permissions(PermissionsEnum.ORG_TAGS_EDIT)
    manage() {
        return { managed: true }
    }
}

describe('Resource-key identity loading through HTTP authorization', () => {
    let db: DataSource, app: INestApplication, origin: string, handler: UseApiKeyHandler
    let service: ApiKeyService
    const personalToken = `sk-user-${'a'.repeat(43)}`
    const secretTokens = { findBySecret: jest.fn() }
    const assertCanAuthorById = jest.fn()
    const ensureCommunicationUser = jest.fn()

    beforeAll(async () => {
        db = await createAuthorizationDatabase([assistants])
        const module = await Test.createTestingModule({
            imports: [CqrsModule.forRoot(), AuthorizationModule.forRoot([])],
            controllers: [RuntimeController, ApiKeyController, AssistantsController],
            providers: [
                ApiKeyService,
                ApiKeyStrategy,
                SecretTokenStrategy,
                UseApiKeyHandler,
                ResolveUserOrganizationAccessHandler,
                ResolveAssistantApiKeyUserHandler,
                XpertPrincipalService,
                {
                    provide: XpertService,
                    useValue: {
                        repository: db.getRepository(assistants),
                        assertCanAuthorById,
                        updateXpert: (id: string, { userId }: { userId: string }) =>
                            db.getRepository(assistants).update(id, { userId })
                    }
                },
                { provide: AssistantModelSelectionService, useValue: {} },
                {
                    provide: PublishedXpertAccessService,
                    useValue: {
                        async getAccessiblePublishedXpert(id: string) {
                            const credential = assistantRuntimeCredential(RequestContext.currentUser())
                            if (!credential?.allowed || credential.assistantId !== id) throw new ForbiddenException()
                            const row = await db.getRepository(assistants).findOneByOrFail({
                                id,
                                tenantId: credential.tenantId,
                                organizationId: credential.organizationId,
                                userId: credential.userId
                            })
                            return { ...row, createdAt: new Date(), updatedAt: new Date() }
                        }
                    }
                },
                { provide: getRepositoryToken(Organization), useValue: db.getRepository(Organization) },
                { provide: getRepositoryToken(UserOrganization), useValue: db.getRepository(UserOrganization) },
                ExecutionUserLoader,
                { provide: getRepositoryToken(ApiKey), useValue: db.getRepository(ApiKey) },
                { provide: getRepositoryToken(User), useValue: db.getRepository(User) },
                { provide: UserService, useValue: { ensureCommunicationUser } },
                {
                    provide: IntegrationService,
                    useValue: {
                        findOneByIdWithinTenant: async () => ({ id: 'integration', tenantId: 'tenant-a' }),
                        ensurePrincipalUser: async () => ({ id: 'technical' })
                    }
                },
                { provide: SecretTokenService, useValue: secretTokens },
                { provide: DataSource, useValue: db }
            ]
        }).compile()
        handler = module.get(UseApiKeyHandler)
        service = module.get(ApiKeyService)
        app = module.createNestApplication({ logger: false })
        for (const middleware of [new LegacyContext(), new RequestContextMiddleware()])
            app.use(middleware.use.bind(middleware))
        // Simulate the management login only. Runtime requests always authenticate through Passport.
        app.useGlobalGuards({
            async canActivate(context) {
                if (context.getClass() !== ApiKeyController) return true
                const req = context.switchToHttp().getRequest<{ user?: IUser }>()
                req.user = await module.get(ExecutionUserLoader).load('manager', 'tenant-a')
                return !!req.user
            }
        })
        app.useGlobalInterceptors(new EndpointPermissionInterceptor(module.get(Reflector)))
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    afterAll(async () => {
        await app?.close()
        await db?.destroy()
    })
    beforeEach(async () => {
        await db.synchronize(true)
        await seedAuthorizationDatabase(db)
        await db.getRepository(RolePermission).save({
            id: 'key-grant',
            tenantId: 'tenant-a',
            roleId: 'manager-role',
            permission: PermissionsEnum.CHANGE_ROLES_PERMISSIONS,
            enabled: true
        })
        await db.getRepository(assistants).save({
            id: assistantId,
            tenantId: 'tenant-a',
            organizationId: 'org-a',
            userId: 'technical'
        })
        assertCanAuthorById.mockReset()
        ensureCommunicationUser.mockReset().mockResolvedValue({ id: 'technical' })
        secretTokens.findBySecret.mockReset()
    })

    async function key(change: Partial<ApiKey> = {}) {
        return db.getRepository(ApiKey).save({
            id: 'key',
            token: 'fixture-resource-token',
            tenantId: 'tenant-a',
            organizationId: 'org-a',
            createdById: 'reader',
            type: ApiKeyBindingType.ASSISTANT,
            entityId: assistantId,
            ...change
        })
    }
    function request(extra: Record<string, string> = {}, path = 'key') {
        return fetch(`${origin}/runtime/${path}`, { headers: { 'x-api-key': 'fixture-resource-token', ...extra } })
    }

    function writeKey(body: Partial<Omit<ApiKey, 'type'>> & { type?: ApiKeyBindingType | 'xpert' }, id?: string) {
        return fetch(id ? `${origin}/${id}` : origin, {
            method: id ? 'PUT' : 'POST',
            headers: { 'organization-id': 'org-a', 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })
    }

    it('issues a usable key for the authorized Assistant, ignoring client-supplied identity and scope', async () => {
        const issued = await writeKey({
            type: ApiKeyBindingType.ASSISTANT,
            entityId: '  ' + assistantId + '  ',
            userId: 'reader',
            createdById: 'reader',
            tenantId: 'tenant-b',
            organizationId: 'org-other'
        })
        expect(issued.status).toBe(201)
        expect(assertCanAuthorById).toHaveBeenCalledWith(assistantId)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        const stored = await db.getRepository(ApiKey).findOneByOrFail({ entityId: assistantId })
        expect(stored).toMatchObject({
            tenantId: 'tenant-a',
            organizationId: 'org-a',
            createdById: 'manager',
            userId: 'technical'
        })
        expect((await request({ 'x-api-key': stored.token }, 'assistant')).status).toBe(200)
        expect((await writeKey({ userId: 'reader' }, stored.id)).status).toBe(404)
        expect((await writeKey({ entityId: 'other' }, stored.id)).status).toBe(404)
        expect((await writeKey({ name: 'renamed' }, stored.id)).status).toBe(202)
        expect(await db.getRepository(ApiKey).findOneBy({ id: stored.id })).toMatchObject({
            name: 'renamed',
            entityId: assistantId,
            userId: 'technical'
        })
    })

    it('provisions only on authorized issuance and accepts a fresh non-member through the Assistant runtime', async () => {
        await db.getRepository(assistants).update(assistantId, { userId: null })
        const input = { type: ApiKeyBindingType.ASSISTANT, entityId: assistantId }
        assertCanAuthorById.mockRejectedValueOnce(new ForbiddenException())
        expect((await writeKey(input)).status).toBe(403)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(await db.getRepository(ApiKey).count()).toBe(0)

        const userId = randomUUID()
        ensureCommunicationUser.mockImplementationOnce(({ tenantId }: { tenantId: string }) =>
            db.getRepository(User).save({ id: userId, tenantId, type: UserType.COMMUNICATION })
        )
        expect((await writeKey(input)).status).toBe(201)
        expect(ensureCommunicationUser).toHaveBeenCalledWith(
            expect.objectContaining({ tenantId: 'tenant-a', thirdPartyId: 'xpert:' + assistantId })
        )
        const stored = await db.getRepository(ApiKey).findOneByOrFail({ entityId: assistantId })
        expect(stored.userId).toBe(userId)
        expect(await db.getRepository(UserOrganization).countBy({ userId })).toBe(0)
        const headers = { 'x-api-key': stored.token }
        const response = await fetch(origin + '/assistants/' + assistantId, { headers })
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ assistant_id: assistantId })
        expect((await request(headers, 'assistant')).status).toBe(403)
        expect(await db.getRepository(UserOrganization).countBy({ userId })).toBe(0)
    })

    it.each([undefined, '', '  ', 'absent', '8d9e719109594c4ebdac10a781a28d04'])(
        'rejects a malformed Assistant id %p before looking up authoring access',
        async (entityId) => {
            expect((await writeKey({ type: ApiKeyBindingType.ASSISTANT, entityId })).status).toBe(400)
            expect(assertCanAuthorById).not.toHaveBeenCalled()
            expect(await db.getRepository(ApiKey).count()).toBe(0)
        }
    )

    it('preserves a 404 from the authoring lookup for a missing Assistant UUID', async () => {
        const entityId = randomUUID()
        assertCanAuthorById.mockRejectedValueOnce(new NotFoundException())
        expect((await writeKey({ type: ApiKeyBindingType.ASSISTANT, entityId })).status).toBe(404)
        expect(assertCanAuthorById).toHaveBeenCalledWith(entityId)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(await db.getRepository(ApiKey).count()).toBe(0)
    })

    it('does not issue a key for an out-of-scope or disabled account', async () => {
        const input = { type: ApiKeyBindingType.ASSISTANT, entityId: assistantId }
        await db.getRepository(assistants).update(assistantId, { organizationId: 'org-other' })
        expect((await writeKey({ ...input, organizationId: 'org-other' })).status).toBe(403)
        await db.getRepository(assistants).update(assistantId, { organizationId: 'org-a' })
        await db.getRepository(User).update('technical', { isActive: false })
        expect((await writeKey(input)).status).toBe(403)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(await db.getRepository(ApiKey).count()).toBe(0)
    })

    it.each([
        { organizationId: 'org-other' },
        { tenantId: 'tenant-b' },
        { active: false },
        { userId: null },
        { userId: 'reader' },
        { userId: 'foreign' }
    ])('denies legacy identity recovery for an invalid Assistant binding %j', async (change) => {
        await key()
        await db.getRepository(assistants).update(assistantId, change)
        expect((await request()).status).toBe(401)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(assertCanAuthorById).not.toHaveBeenCalled()
    })

    it('never widens a tenant key to an organization or restores a disabled technical user', async () => {
        await key({ organizationId: null })
        expect((await request({ 'organization-id': 'org-a' })).status).toBe(401)
        await db.getRepository(assistants).update(assistantId, { organizationId: null })
        expect((await request()).status).toBe(200)
        await db.getRepository(User).update('technical', { isActive: false })
        expect((await request()).status).toBe(401)
        await db.getRepository(User).update('technical', { isActive: true })
        expect((await request()).status).toBe(200)
    })

    it('restores a legacy Assistant key without the creator chat grant or a token rewrite', async () => {
        await key({ createdById: 'manager' })
        const response = await request()
        expect(response.status).toBe(200)
        expect((await response.json()).principal).toMatchObject({
            id: 'technical',
            apiKeyUserId: 'technical',
            ownerUserId: 'manager',
            resourceScope: { kind: 'assistant', xpertId: assistantId }
        })
        expect((await request({}, 'assistant')).status).toBe(200)
        expect((await request({}, 'assistant?xpertId=another-assistant')).status).toBe(403)
        expect((await request({}, 'manage')).status).toBe(403)
        expect(await db.getRepository(ApiKey).findOneBy({ id: 'key' })).toMatchObject({
            userId: null,
            token: 'fixture-resource-token',
            createdById: 'manager'
        })
    })

    it('recognizes pre-enum xpert keys without changing their persisted discriminator', async () => {
        await key({ createdById: 'manager' })
        await db.query('UPDATE api_key SET type = ? WHERE id = ?', ['xpert', 'key'])
        const response = await request()
        expect(response.status).toBe(200)
        expect((await response.json()).principal).toMatchObject({
            id: 'technical',
            resourceScope: { kind: 'assistant', xpertId: assistantId }
        })
        expect((await request({}, 'assistant?xpertId=other')).status).toBe(403)
        expect(await db.getRepository(ApiKey).findOneBy({ id: 'key' })).toMatchObject({
            type: 'xpert',
            userId: null,
            token: 'fixture-resource-token'
        })
    })

    it.each(['assistant', 'xpert'])('lists both aliases and revokes a legacy key on %s refresh', async (type) => {
        const legacyId = randomUUID()
        await key({ id: legacyId })
        await db.query('UPDATE api_key SET type = ? WHERE id = ?', ['xpert', legacyId])
        expect((await writeKey({ type: 'xpert', entityId: assistantId })).status).toBe(201)
        const current = await db.getRepository(ApiKey).findOneByOrFail({ type: ApiKeyBindingType.ASSISTANT })

        await key({ id: randomUUID(), token: randomUUID(), entityId: randomUUID() })
        await key({ id: randomUUID(), token: randomUUID(), organizationId: 'org-other' })
        await key({ id: randomUUID(), token: randomUUID(), tenantId: 'tenant-b' })
        await key({ id: randomUUID(), token: randomUUID(), type: ApiKeyBindingType.WORKSPACE })
        const headers = { 'organization-id': 'org-a' }
        async function refresh() {
            const params = new URLSearchParams({
                $where: JSON.stringify({ type, entityId: assistantId }),
                $select: JSON.stringify(['id'])
            })
            const response = await fetch(origin + '?' + params, { headers })
            expect(response.status).toBe(200)
            return response.json()
        }
        expect(await refresh()).toEqual({
            total: 2,
            items: expect.arrayContaining([{ id: legacyId }, { id: current.id }])
        })
        expect((await writeKey({ userId: 'reader' }, legacyId)).status).toBe(404)
        expect((await fetch(origin + '/' + legacyId, { method: 'DELETE', headers })).status).toBe(202)
        expect(await refresh()).toEqual({ total: 1, items: [{ id: current.id }] })
        expect((await request()).status).toBe(401)
        expect((await request({ 'x-api-key': current.token })).status).toBe(200)
    })

    it.each([ApiKeyBindingType.WORKSPACE, null])(
        'loads creator grants for %s keys from actual relations',
        async (type) => {
            await key({ type })
            const shallow = await db
                .getRepository(ApiKey)
                .findOne({ where: { id: 'key' }, relations: ['createdBy', 'user'] })
            expect(shallow.createdBy.role).toBeUndefined()
            const response = await request()
            expect(response.status).toBe(200)
            const result = await response.json()
            expect(result.user).toMatchObject({
                id: 'reader',
                type: UserType.USER,
                role: { rolePermissions: [{ permission: AIPermissionsEnum.CHAT_VIEW }] }
            })
            expect(result.principal.resourceScope).toEqual(
                type === ApiKeyBindingType.WORKSPACE ? { kind: 'workspace', workspaceId: assistantId } : undefined
            )
            expect(JSON.stringify(result)).not.toContain('fixture-password-hash')
            expect(JSON.stringify(result)).not.toContain('fixture-refresh-token')
            expect((await db.getRepository(ApiKey).findOneBy({ id: 'key' })).userId).toBeNull()
        }
    )

    it.each([null, 'reader'])('hydrates bound/same-user shortcuts with userId=%s', async (userId) => {
        await key({ userId })
        expect((await request({ 'x-principal-user-id': 'reader' })).status).toBe(200)
        expect((await request({}, 'manage')).status).toBe(403)
    })

    it('keeps explicit-user permissions separate from the key owner and preserves resource audiences', async () => {
        await key()
        await db
            .getRepository(User)
            .save({ id: 'delegate', tenantId: 'tenant-a', type: UserType.USER, roleId: 'reader-role' })
        await db
            .getRepository(UserOrganization)
            .save({ id: 'delegate', tenantId: 'tenant-a', organizationId: 'org-a', userId: 'delegate' })
        const response = await request({ 'x-principal-user-id': 'delegate' })
        expect(response.status).toBe(200)
        expect((await response.json()).principal).toMatchObject({
            id: 'delegate',
            apiKeyUserId: 'technical',
            ownerUserId: 'reader',
            resourceScope: { kind: 'assistant', xpertId: assistantId }
        })
        expect((await request({ 'x-principal-user-id': 'manager' })).status).toBe(403)
        expect((await request({}, 'assistant')).status).toBe(200)
        expect((await request({}, 'assistant?xpertId=another-assistant')).status).toBe(403)
        expect((await request({}, 'assistant?tenantId=tenant-b')).status).toBe(403)
        await db
            .getRepository(UserOrganization)
            .save({ id: 'second-org', tenantId: 'tenant-a', organizationId: 'org-other', userId: 'reader' })
        expect((await request({ 'organization-id': 'org-other' }, 'assistant')).status).toBe(403)
    })

    it('observes current grant revocation, empty grants and restoration on the same key', async () => {
        await key({ type: ApiKeyBindingType.WORKSPACE })
        const grants = db.getRepository(RolePermission)
        for (const enabled of [true, false, true]) {
            await grants.update('chat-grant', { enabled })
            expect((await request()).status).toBe(enabled ? 200 : 403)
        }
        await grants.delete('chat-grant')
        expect((await request()).status).toBe(403)
    })

    it.each([false, true])(
        'rejects disabled/deleted actors without falling back to the creator (deleted=%s)',
        async (deleted) => {
            await key({ createdById: 'manager', userId: 'reader' })
            await db.getRepository(User).update('reader', deleted ? { deletedAt: new Date() } : { isActive: false })
            expect((await request()).status).toBe(401)
        }
    )

    it('rejects cross-tenant bound/requested users and tenant/organization overrides', async () => {
        await key()
        expect((await request({ 'tenant-id': 'tenant-b' })).status).toBe(403)
        for (const organizationId of ['org-other', 'org-foreign'])
            expect((await request({ 'organization-id': organizationId })).status).toBe(403)
        expect((await request({ 'x-principal-user-id': 'foreign' })).status).toBe(401)
        await db.getRepository(ApiKey).update('key', { userId: 'foreign' })
        expect((await request()).status).toBe(401)
    })

    it('rechecks organization membership and ignores grants from another tenant or role', async () => {
        await key({ type: ApiKeyBindingType.WORKSPACE })
        await db.getRepository(UserOrganization).update('reader', { isActive: false })
        expect((await request()).status).toBe(403)
        await db.getRepository(UserOrganization).update('reader', { isActive: true })
        await db.getRepository(RolePermission).update('chat-grant', { tenantId: 'tenant-b' })
        expect((await request()).status).toBe(403)
        await db.getRepository(RolePermission).update('chat-grant', { tenantId: 'tenant-a', roleId: 'manager-role' })
        expect((await request()).status).toBe(403)
    })

    it.each(['expired', 'revoked'])('rejects %s credentials before endpoint execution', async (state) => {
        await key(state === 'expired' ? { validUntil: new Date(0) } : { revokedAt: new Date() })
        expect((await request()).status).toBe(401)
    })

    it('preserves fixed personal identities with current permission and credential checks', async () => {
        await key({
            type: ApiKeyBindingType.USER,
            token: hashPersonalApiKey(personalToken),
            entityId: 'reader',
            userId: 'reader',
            organizationId: null
        })
        const headers = { 'x-api-key': personalToken, 'organization-id': 'org-a' }
        expect((await request(headers)).status).toBe(200)
        expect((await request({ ...headers, 'x-principal-user-id': 'reader' })).status).toBe(200)
        expect((await request({ ...headers, 'x-principal-user-id': 'manager' })).status).toBe(401)
        await db.getRepository(RolePermission).update('chat-grant', { enabled: false })
        expect((await request(headers)).status).toBe(403)
        await db.getRepository(User).update('reader', { isActive: false })
        expect((await request(headers)).status).toBe(401)
    })

    it('preserves technical Assistant compatibility without granting management or workspace access', async () => {
        await key({ userId: 'technical' })
        const response = await request()
        expect(response.status).toBe(200)
        expect((await response.json()).principal).toMatchObject({
            id: 'technical',
            type: UserType.COMMUNICATION,
            resourceScope: { kind: 'assistant', xpertId: assistantId }
        })
        expect((await request({}, 'manage')).status).toBe(403)
        await db.getRepository(ApiKey).update('key', { type: ApiKeyBindingType.WORKSPACE })
        expect((await request()).status).toBe(403)
    })

    it.each([ApiKeyBindingType.INTEGRATION, ApiKeyBindingType.CLIENT])(
        'keeps %s service identities instead of falling back to a human',
        async (type) => {
            await key({ type })
            const record = await handler.execute(new UseApiKeyQuery('fixture-resource-token'))
            const principal = await service.resolvePrincipal(record)
            expect(principal).toMatchObject({ id: 'technical', type: UserType.COMMUNICATION })
            expect(principal.resourceScope).toBeUndefined()
            expect((await request()).status).toBe(403)
        }
    )

    it('retains the technical identity for an Assistant session issued from a legacy key', async () => {
        await key({ createdById: 'manager' })
        secretTokens.findBySecret.mockResolvedValue({
            id: 'secret',
            entityId: 'key',
            createdById: 'technical',
            type: SecretTokenBindingType.API_KEY,
            validUntil: new Date(Date.now() + 60_000)
        })
        const response = await request({ 'x-client-secret': 'cs-x-fixture' }, 'secret')
        expect(response.status).toBe(200)
        expect((await response.json()).principal).toMatchObject({
            id: 'technical',
            apiKeyUserId: 'technical',
            ownerUserId: 'manager',
            principalType: 'client_secret',
            resourceScope: { kind: 'assistant', xpertId: assistantId }
        })
    })

    it('preserves the delegated client-secret user and observes revocation on a legacy key', async () => {
        await key()
        secretTokens.findBySecret.mockResolvedValue({
            id: 'secret',
            entityId: 'key',
            createdById: 'reader',
            type: SecretTokenBindingType.API_KEY,
            validUntil: new Date(Date.now() + 60_000)
        })
        const headers = { 'x-client-secret': 'cs-x-fixture', 'organization-id': 'org-a' }
        const response = await request(headers, 'secret')
        expect(response.status).toBe(200)
        expect((await response.json()).principal).toMatchObject({
            id: 'reader',
            apiKeyUserId: 'technical',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.API_KEY
        })
        await db.getRepository(RolePermission).update('chat-grant', { enabled: false })
        expect((await request(headers, 'secret')).status).toBe(403)
        await db.getRepository(ApiKey).update('key', { revokedAt: new Date() })
        expect((await request(headers, 'secret')).status).toBe(401)
    })
})
