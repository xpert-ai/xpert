jest.mock('../xpert/xpert.service', () => ({ XpertService: class XpertService {} }))
jest.mock('../xpert', () => ({
    PublishedXpertAccessService: class PublishedXpertAccessService {},
    AssistantModelSelectionService: class AssistantModelSelectionService {}
}))

import { randomUUID } from 'node:crypto'
import { XpertProjectFeatureGuard } from '../xpert-project/guards/project-feature.guard'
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
import { AIPermissionsEnum, type IUser, PermissionsEnum, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext, RequestContextMiddleware } from '@xpert-ai/plugin-sdk'
import { aiAuthorization } from '../authorization/ai-authorization'
import { AuthorizationService, UserService } from '@xpert-ai/server-core'
import { assistantRuntimeCredential } from '../xpert/shared/assistant-runtime-credential'
import { AssistantModelSelectionService, PublishedXpertAccessService } from '../xpert'
import { AssistantsController } from './assistant.controller'
import { AIV1Controller } from './ai-v1.controller'
import { KnowledgebaseService } from '../knowledgebase'
import { KnowledgeDocumentService } from '../knowledge-document'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { WorkbenchAssistantConversationNavigationService } from '../chat-conversation/workbench-assistant-conversation-navigation.service'
import { DataSource, EntitySchema } from 'typeorm'
import { AssistantApiKeyController } from '../xpert/assistant-principal/assistant-api-key.controller'
import { XpertService } from '../xpert/xpert.service'
import { XpertPrincipalService } from '../xpert/assistant-principal/index'
import { KnowledgebaseOperation } from './guards/knowledgebase'
import { assertWorkbenchPrincipal } from './workbench-principal'
import { RequestContextMiddleware as LegacyContext } from '../../../server/src/core/context/request-context.middleware'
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

    @Get('library/:id')
    @KnowledgebaseOperation()
    @UseGuards(AuthGuard('api-key'), TenantScopeGuard)
    library() {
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
    const secretTokens = { findBySecret: jest.fn(), createHashed: jest.fn() }
    const assertCanAuthorById = jest.fn()
    const ensureCommunicationUser = jest.fn()

    beforeAll(async () => {
        db = await createAuthorizationDatabase([assistants])
        const module = await Test.createTestingModule({
            imports: [CqrsModule.forRoot(), aiAuthorization],
            controllers: [RuntimeController, AssistantApiKeyController, AssistantsController, AIV1Controller],
            providers: [
                ApiKeyService,
                ApiKeyStrategy,
                SecretTokenStrategy,
                UseApiKeyHandler,
                ResolveUserOrganizationAccessHandler,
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
                { provide: XpertProjectFeatureGuard, useValue: { isEnabled: () => false } },
                { provide: KnowledgebaseService, useValue: {} },
                { provide: KnowledgeDocumentService, useValue: {} },
                { provide: XpertProjectAccessService, useValue: {} },
                { provide: WorkbenchAssistantConversationNavigationService, useValue: {} },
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
                {
                    provide: UserService,
                    useValue: {
                        ensureCommunicationUser,
                        findOneByIdWithinTenant: (id: string, tenantId: string) =>
                            db.getRepository(User).findOneBy({ id, tenantId })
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
                if (context.getClass() !== AssistantApiKeyController) return true
                const req = context.switchToHttp().getRequest<{ user?: IUser }>()
                req.user = await module.get(ExecutionUserLoader).load('manager', 'tenant-a')
                return !!req.user
            }
        })
        app.useGlobalInterceptors(
            new EndpointPermissionInterceptor(module.get(Reflector), module.get(AuthorizationService))
        )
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
        ensureCommunicationUser.mockReset().mockResolvedValue({ id: 'technical', type: UserType.COMMUNICATION })
        secretTokens.findBySecret.mockReset()
        secretTokens.createHashed.mockReset()
    })

    async function key(change: Partial<ApiKey> = {}) {
        return db.getRepository(ApiKey).save({
            id: 'key',
            token: 'sk-x-' + 'r'.repeat(100),
            tenantId: 'tenant-a',
            organizationId: 'org-a',
            createdById: 'reader',
            userId: 'technical',
            resourceScope: { kind: 'assistant', xpertId: assistantId },
            ...change
        })
    }
    function request(extra: Record<string, string> = {}, path = 'key') {
        return fetch(`${origin}/runtime/${path}`, { headers: { 'x-api-key': 'sk-x-' + 'r'.repeat(100), ...extra } })
    }

    function writeKey(body: object, id?: string) {
        return fetch(id ? `${origin}/${id}` : origin, {
            method: id ? 'PUT' : 'POST',
            headers: { 'organization-id': 'org-a', 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })
    }

    function issueAssistant(id = assistantId, body = {}, organizationId: string | null = 'org-a') {
        return fetch(`${origin}/${encodeURIComponent(id)}/api-keys`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                ...(organizationId ? { 'organization-id': organizationId } : {})
            },
            body: JSON.stringify(body)
        })
    }

    it.each([
        { userId: 'reader' },
        { token: 'client-token' },
        { organizationId: 'org-other' },
        { resourceScope: null },
        { type: 'workspace', entityId: 'other' },
        { name: '' },
        { validUntil: 'invalid' }
    ])('rejects invalid issuance options %j before resolving a user', async (body) => {
        expect((await issueAssistant(assistantId, body)).status).toBe(400)
        expect(assertCanAuthorById).not.toHaveBeenCalled()
    })

    it('issues a usable key for the authorized Assistant', async () => {
        const issued = await issueAssistant(assistantId.toUpperCase(), { name: 'Test' })
        expect(issued.status).toBe(201)
        expect(assertCanAuthorById).toHaveBeenCalledWith(assistantId)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        const stored = await db.getRepository(ApiKey).findOneByOrFail({ userId: 'technical' })
        expect(stored).toMatchObject({
            resourceScope: { kind: 'assistant', xpertId: assistantId },
            tenantId: 'tenant-a',
            organizationId: 'org-a',
            createdById: 'manager',
            userId: 'technical'
        })
        expect(stored.token).not.toBe('client-supplied-token')
        const headers = { 'x-api-key': stored.token }
        const response = await request(headers)
        expect(response.status).toBe(200)
        expect((await response.json()).principal).toMatchObject({
            id: 'technical',
            apiKeyUserId: 'technical',
            ownerUserId: 'manager',
            resourceScope: { kind: 'assistant', xpertId: assistantId }
        })
        expect((await request(headers, 'assistant')).status).toBe(200)
        expect((await request(headers, 'assistant?xpertId=other')).status).toBe(403)
        expect((await request(headers, 'manage')).status).toBe(403)
        expect(assertCanAuthorById).toHaveBeenCalledTimes(1)
        expect((await writeKey({ userId: 'reader' }, stored.id)).status).toBe(404)
        expect((await writeKey({ resourceScope: null }, stored.id)).status).toBe(404)
    })

    it('requires the key management permission before provisioning', async () => {
        await db.getRepository(RolePermission).delete('key-grant')
        expect((await issueAssistant()).status).toBe(403)
        expect(assertCanAuthorById).not.toHaveBeenCalled()
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(await db.getRepository(ApiKey).count()).toBe(0)
    })

    it('rejects generic issuance even when a caller supplies a valid technical account', async () => {
        for (const userId of [undefined, 'technical']) {
            expect(
                (await writeKey({ resourceScope: { kind: 'assistant', xpertId: assistantId }, userId })).status
            ).toBe(404)
        }
        expect(await db.getRepository(ApiKey).count()).toBe(0)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
    })

    it('provisions only on authorized issuance and accepts a fresh non-member through the Assistant runtime', async () => {
        await db.getRepository(assistants).update(assistantId, { userId: null })
        assertCanAuthorById.mockRejectedValueOnce(new ForbiddenException())
        expect((await issueAssistant()).status).toBe(403)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(await db.getRepository(ApiKey).count()).toBe(0)

        const userId = randomUUID()
        ensureCommunicationUser.mockImplementationOnce(({ tenantId }: { tenantId: string }) =>
            db.getRepository(User).save({ id: userId, tenantId, type: UserType.COMMUNICATION })
        )
        expect((await issueAssistant()).status).toBe(201)
        expect(ensureCommunicationUser).toHaveBeenCalledWith(
            expect.objectContaining({ tenantId: 'tenant-a', thirdPartyId: 'xpert:' + assistantId })
        )
        const stored = await db.getRepository(ApiKey).findOneByOrFail({ userId })
        expect(stored.userId).toBe(userId)
        expect(await db.getRepository(UserOrganization).countBy({ userId })).toBe(0)
        const headers = { 'x-api-key': stored.token }
        const response = await fetch(origin + '/assistants/' + assistantId, { headers })
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ assistant_id: assistantId })
        expect((await request(headers, 'assistant')).status).toBe(403)
        expect(await db.getRepository(UserOrganization).countBy({ userId })).toBe(0)
    })

    it('requires an exact tenant-level Assistant when issuing without an organization', async () => {
        const issue = () => issueAssistant(assistantId, {}, null)
        expect((await issue()).status).toBe(403)
        await db.getRepository(assistants).update(assistantId, { organizationId: null })
        expect((await issue()).status).toBe(201)
        expect(await db.getRepository(ApiKey).findOneByOrFail({ userId: 'technical' })).toMatchObject({
            organizationId: null,
            userId: 'technical'
        })
    })

    it.each(['absent', '8d9e719109594c4ebdac10a781a28d04'])(
        'rejects a malformed Assistant id %p before looking up authoring access',
        async (entityId) => {
            expect((await issueAssistant(entityId)).status).toBe(406)
            expect(assertCanAuthorById).not.toHaveBeenCalled()
            expect(await db.getRepository(ApiKey).count()).toBe(0)
        }
    )

    it('preserves a 404 from the authoring lookup for a missing Assistant UUID', async () => {
        const entityId = randomUUID()
        assertCanAuthorById.mockRejectedValueOnce(new NotFoundException())
        expect((await issueAssistant(entityId)).status).toBe(404)
        expect(assertCanAuthorById).toHaveBeenCalledWith(entityId)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(await db.getRepository(ApiKey).count()).toBe(0)
    })

    it('does not issue a key for an out-of-scope or disabled account', async () => {
        await db.getRepository(assistants).update(assistantId, { organizationId: 'org-other' })
        expect((await issueAssistant()).status).toBe(403)
        await db.getRepository(assistants).update(assistantId, { organizationId: 'org-a' })
        await db.getRepository(User).update('technical', { isActive: false })
        expect((await issueAssistant()).status).toBe(403)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(await db.getRepository(ApiKey).count()).toBe(0)
    })

    it.each([{ tenantId: 'tenant-b' }, { active: false }, { userId: 'reader' }, { userId: 'foreign' }])(
        'refuses issuance for an invalid Assistant binding %j',
        async (change) => {
            await db.getRepository(assistants).update(assistantId, change)
            expect((await issueAssistant()).status).toBe(403)
            expect(ensureCommunicationUser).not.toHaveBeenCalled()
            expect(await db.getRepository(ApiKey).count()).toBe(0)
        }
    )

    it('authenticates a bound key without loading the Assistant and rechecks the technical user', async () => {
        await key({ userId: 'technical' })
        const lookup = jest.spyOn(db.getRepository(assistants), 'findOne')
        try {
            expect((await request()).status).toBe(200)
            await db.getRepository(User).update('technical', { isActive: false })
            expect((await request()).status).toBe(401)
            expect((await request({ 'x-principal-user-id': 'reader' })).status).toBe(401)
            expect(lookup).not.toHaveBeenCalled()
        } finally {
            lookup.mockRestore()
        }
    })

    it('lists and revokes only keys for the managed Assistant', async () => {
        const issued = await issueAssistant()
        const { id } = await issued.json()
        const other = await key({ id: randomUUID(), resourceScope: { kind: 'workspace', workspaceId: assistantId } })
        const path = origin + '/' + assistantId + '/api-keys'
        const headers = { 'organization-id': 'org-a' }
        expect(await (await fetch(path, { headers })).json()).toEqual([expect.objectContaining({ id })])
        const revoke = (keyId: string) => fetch(path + '/' + keyId, { method: 'DELETE', headers })
        expect((await revoke(other.id)).status).toBe(404)
        expect((await revoke(id)).status).toBe(204)
        expect(await (await fetch(path, { headers })).json()).toEqual([])
    })

    it('rejects damaged scopes without converting them to service credentials', async () => {
        await key({ resourceScope: { kind: 'assistant', xpertId: '' } })
        expect((await request()).status).toBe(401)
    })

    it('keeps explicit-user permissions separate from the key owner and preserves resource audiences', async () => {
        await key({ userId: 'technical' })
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
        expect((await request({ 'organization-id': 'org-other' }, 'assistant')).status).toBe(401)
    })

    it.each([
        { kind: 'workspace', workspaceId: 'workspace' },
        { kind: 'knowledgebase', knowledgebaseId: 'kb' }
    ] as const)('keeps a human $kind key bound to the issuer', async (resourceScope) => {
        await key({ userId: 'reader', resourceScope })
        expect((await request({ 'x-principal-user-id': 'manager' })).status).toBe(401)
    })

    it('confines a knowledge base key to its own operations and live grants', async () => {
        await key({ userId: 'reader', resourceScope: { kind: 'knowledgebase', knowledgebaseId: 'kb' } })
        expect((await request({}, 'library/kb')).status).toBe(200)
        expect((await request({}, 'library/other')).status).toBe(403)
        expect((await request()).status).toBe(403)
        await db.getRepository(RolePermission).update('chat-grant', { enabled: false })
        expect((await request({}, 'library/kb')).status).toBe(403)
    })

    it('observes current grant revocation, empty grants and restoration on the same key', async () => {
        await key({ userId: 'reader', resourceScope: { kind: 'workspace', workspaceId: 'workspace' } })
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
            await key({ createdById: 'reader', userId: 'technical' })
            await db.getRepository(User).update('technical', deleted ? { deletedAt: new Date() } : { isActive: false })
            expect((await request()).status).toBe(401)
        }
    )

    it('rejects cross-tenant bound/requested users and tenant/organization overrides', async () => {
        await key({ userId: 'technical' })
        expect((await request({ 'tenant-id': 'tenant-b' })).status).toBe(403)
        for (const organizationId of ['org-other', 'org-foreign'])
            expect((await request({ 'organization-id': organizationId })).status).toBe(401)
        expect((await request({ 'x-principal-user-id': 'foreign' })).status).toBe(401)
        await db.getRepository(ApiKey).update('key', { userId: 'foreign' })
        expect((await request()).status).toBe(401)
    })

    it('rechecks organization membership and ignores grants from another tenant or role', async () => {
        await key({ userId: 'reader', resourceScope: { kind: 'workspace', workspaceId: 'workspace' } })
        await db.getRepository(UserOrganization).update('reader', { isActive: false })
        expect((await request()).status).toBe(403)
        await db.getRepository(UserOrganization).update('reader', { isActive: true })
        await db.getRepository(RolePermission).update('chat-grant', { tenantId: 'tenant-b' })
        expect((await request()).status).toBe(403)
        await db.getRepository(RolePermission).update('chat-grant', { tenantId: 'tenant-a', roleId: 'manager-role' })
        expect((await request()).status).toBe(403)
    })

    it.each(['expired', 'revoked'])('rejects %s credentials before endpoint execution', async (state) => {
        await key({
            userId: 'technical',
            ...(state === 'expired' ? { validUntil: new Date(0) } : { revokedAt: new Date() })
        })
        expect((await request()).status).toBe(401)
    })

    it('admits an Assistant key to ChatKit but refuses personal and knowledge base keys', async () => {
        const session = (token: string) =>
            fetch(origin + '/v1/chatkit/sessions', {
                method: 'POST',
                headers: { 'x-api-key': token, 'organization-id': 'org-a', 'content-type': 'application/json' },
                body: '{}'
            })
        const assistant = await key()
        expect((await session(assistant.token)).status).toBe(201)
        expect(secretTokens.createHashed).toHaveBeenCalledWith(
            expect.objectContaining({
                entityId: assistant.id,
                type: SecretTokenBindingType.API_KEY,
                tenantId: 'tenant-a',
                organizationId: 'org-a'
            })
        )
        const library = await key({
            id: 'kb-key',
            token: 'sk-x-' + 'k'.repeat(100),
            userId: 'reader',
            resourceScope: { kind: 'knowledgebase', knowledgebaseId: 'kb' }
        })
        expect((await session(library.token)).status).toBe(403)
        await key({
            id: 'personal',
            token: hashPersonalApiKey(personalToken),
            prefix: personalToken.slice(0, 16),
            userId: 'reader',
            organizationId: null,
            resourceScope: null
        })
        expect((await session(personalToken)).status).toBe(403)
        expect(secretTokens.createHashed).toHaveBeenCalledTimes(1)
    })

    it('preserves fixed personal identities with current permission and credential checks', async () => {
        await key({
            resourceScope: null,
            prefix: personalToken.slice(0, 16),
            token: hashPersonalApiKey(personalToken),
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
        await db.getRepository(ApiKey).update('key', { resourceScope: { kind: 'workspace', workspaceId: 'workspace' } })
        expect((await request()).status).toBe(403)
    })

    it('uses a persisted service account without provisioning during authentication', async () => {
        await key({ resourceScope: null })
        const record = await handler.execute(new UseApiKeyQuery('sk-x-' + 'r'.repeat(100)))
        const principal = await service.resolvePrincipal(record)
        expect(principal).toMatchObject({ id: 'technical', type: UserType.COMMUNICATION })
        expect(principal.resourceScope).toBeUndefined()
        expect((await request()).status).toBe(403)
    })

    it('retains the technical identity for an Assistant session issued from a bound key', async () => {
        await key({ createdById: 'manager', userId: 'technical' })
        secretTokens.findBySecret.mockResolvedValue({
            id: 'secret',
            tenantId: 'tenant-a',
            organizationId: 'org-a',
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

    it('preserves the delegated client-secret user and observes revocation on a bound key', async () => {
        await key({ userId: 'technical' })
        secretTokens.findBySecret.mockResolvedValue({
            id: 'secret',
            tenantId: 'tenant-a',
            organizationId: 'org-a',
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
