import { AssistantThreadScopeGuard } from './assistant-thread-scope.guard'
import { AssistantsController } from './assistant.controller'
import { aiAuthorization } from '../authorization/ai-authorization'
import { XpertProjectFeatureGuard } from '../xpert-project/guards/project-feature.guard'
import 'reflect-metadata'
import { ForbiddenException, INestApplication, Module, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { Reflector, RouterModule } from '@nestjs/core'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import { PassportStrategy } from '@nestjs/passport'
import { Strategy, ExtractJwt } from 'passport-jwt'
import { sign } from 'jsonwebtoken'
import type { DataSource } from 'typeorm'
import {
    AIPermissionsEnum,
    RolesEnum,
    ApiKeyBindingType,
    IApiKey,
    ISecretToken,
    IUser,
    UserType,
    SecretTokenBindingType
} from '@xpert-ai/contracts'
import { RequestContext, RequestContextMiddleware } from '@xpert-ai/plugin-sdk'
import { I18nService } from 'nestjs-i18n'
import { EndpointPermissionInterceptor } from '../../../server/src/shared/guards/endpoint-permission.interceptor'
import { AuthGuard } from '../../../server/src/shared/guards/auth.guard'
import { SecretTokenStrategy } from '../../../server/src/secret-token/secret-token.strategy'
import { SecretTokenService } from '../../../server/src/secret-token/secret-token.service'
import type { ApiKeyService } from '../../../server/src/api-key/api-key.service'
import { ApiKeyStrategy } from '../../../server/src/api-key/api-key.strategy'
import { buildApiKeyPrincipal } from '../../../server/src/api-key/api-key-principal'
import { UseApiKeyQuery } from '../../../server/src/api-key/queries'
import { clientSecretQueries } from './client-secret.test-fixture'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../chat-conversation/conversation-thread.entity'
import { SuperAdminOrganizationScopeService } from '../shared/super-admin-organization-scope.service'
import { WorkspacePathMapperFactory } from '../shared/volume/workspace-path-mapper.factory'
import { VOLUME_CLIENT } from '../shared/volume/volume'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { SandboxController } from '../sandbox/sandbox.controller'
import { AIV1Controller } from './ai-v1.controller'
import { KnowledgebaseService } from '../knowledgebase'
import { KnowledgeDocumentService } from '../knowledge-document'
import { AssistantModelSelectionService, PublishedXpertAccessService } from '../xpert'
import { WorkbenchAssistantConversationNavigationService } from '../chat-conversation/workbench-assistant-conversation-navigation.service'
import { SandboxRuntimeController } from './sandbox-runtime.controller'
import { SandboxManagedServiceError } from '../sandbox/sandbox-managed-service.error'
import { SandboxManagedServiceErrorCode } from '@xpert-ai/contracts'
import { SandboxConversationContextService } from '../sandbox/sandbox-conversation-context.service'
import { SandboxManagedServiceService } from '../sandbox/sandbox-managed-service.service'
import { SandboxPreviewSessionService } from '../sandbox/sandbox-preview-session.service'

jest.mock('../../../server/src/secret-token/secret-token.service', () => ({ SecretTokenService: class {} }))
jest.mock('../../../server/src/api-key/api-key.service', () => ({ ApiKeyService: class {} }))

// Use production HTTP guards and token validation; only persistence and sandbox operations are fixtures.
describe('AI sandbox runtime HTTP authentication', () => {
    const signingSecret = 'sandbox-auth-test-only'
    const actor = {
        id: 'user',
        tenantId: 'tenant',
        roleId: 'role',
        role: { id: 'role', rolePermissions: [] }
    } as IUser
    const tokens = new Map<string, ISecretToken>()
    const apiKeys = new Map<string, IApiKey>()
    const threads = { findOne: jest.fn() }
    const conversations = { findOneBy: jest.fn() }
    const createHashed = jest.fn()
    const publicPublication = {
        select: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn()
    }
    const services = { listByThreadId: jest.fn(), stopByThreadId: jest.fn(), listByConversationId: jest.fn() }
    let app: INestApplication
    let origin: string

    class TestJwtStrategy extends PassportStrategy(Strategy, 'jwt') {
        constructor() {
            super({ jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(), secretOrKey: signingSecret })
        }
        validate() {
            return actor
        }
    }
    class TestBasicStrategy extends PassportStrategy(Strategy, 'basic') {
        constructor() {
            super({ jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(), secretOrKey: signingSecret })
        }
        validate() {
            throw new UnauthorizedException()
        }
    }

    beforeAll(async () => {
        const secretTokens = {
            findBySecret: jest.fn(async (token: string) => tokens.get(token)),
            createHashed
        }
        const users = { findOneByIdWithinTenant: jest.fn().mockResolvedValue(actor) }
        const apiKeyService = {
            findOneOrFailByIdString: jest.fn(async () => ({ record: apiKeys.get('sk-x-valid') })),
            recordUse: jest.fn(),
            resolvePersonalUser: jest.fn(() => actor),
            resolvePrincipal: jest.fn(
                async (apiKey: IApiKey, options: Parameters<ApiKeyService['resolvePrincipal']>[1]) =>
                    buildApiKeyPrincipal(apiKey, {
                        ...options,
                        actingUser: actor,
                        requestedOrganizationId: options?.requestedOrganizationId ?? apiKey.organizationId
                    })
            )
        }
        const apiKeyQueries = {
            execute: jest.fn(async (query: UseApiKeyQuery) => {
                const apiKey = apiKeys.get(query.token)
                if (!apiKey) throw new UnauthorizedException()
                return apiKey
            })
        }
        const providers = [
            { provide: XpertProjectFeatureGuard, useValue: { isEnabled: async () => true } },
            { provide: I18nService, useValue: {} },
            AssistantThreadScopeGuard,
            { provide: AssistantModelSelectionService, useValue: {} },
            { provide: CommandBus, useValue: { execute: jest.fn(async () => ({ skills: [], plugins: [] })) } },
            { provide: QueryBus, useValue: { execute: jest.fn(async () => undefined) } },
            { provide: getRepositoryToken(ChatConversation), useValue: conversations },
            { provide: getRepositoryToken(ChatConversationThread), useValue: threads },
            { provide: SandboxConversationContextService, useValue: {} },
            { provide: SandboxManagedServiceService, useValue: services },
            { provide: SandboxPreviewSessionService, useValue: {} },
            {
                provide: SuperAdminOrganizationScopeService,
                useValue: { run: (_org: string, work: () => unknown) => work() }
            },
            { provide: WorkspacePathMapperFactory, useValue: {} },
            { provide: XpertProjectAccessService, useValue: {} },
            { provide: VOLUME_CLIENT, useValue: {} },
            { provide: KnowledgebaseService, useValue: {} },
            { provide: KnowledgeDocumentService, useValue: {} },
            { provide: SecretTokenService, useValue: secretTokens },
            {
                provide: PublishedXpertAccessService,
                useValue: { getAccessiblePublishedXpert: jest.fn(async () => ({ id: 'assistant' })) }
            },
            { provide: WorkbenchAssistantConversationNavigationService, useValue: {} },
            TestJwtStrategy,
            TestBasicStrategy,
            {
                provide: ApiKeyStrategy,
                useFactory: () =>
                    new ApiKeyStrategy(apiKeyQueries as unknown as QueryBus, apiKeyService as unknown as ApiKeyService)
            },
            {
                provide: SecretTokenStrategy,
                useFactory: () =>
                    new SecretTokenStrategy(
                        secretTokens as unknown as SecretTokenService,
                        apiKeyService as unknown as ApiKeyService,
                        clientSecretQueries(users, {
                            createQueryBuilder: () => publicPublication
                        } as unknown as DataSource)
                    )
            }
        ]
        @Module({ controllers: [SandboxRuntimeController, AIV1Controller, AssistantsController], providers })
        class RuntimeModule {}
        @Module({ controllers: [SandboxController], providers })
        class ManagementModule {}
        const module = await Test.createTestingModule({
            imports: [
                aiAuthorization,
                RuntimeModule,
                ManagementModule,
                RouterModule.register([
                    { path: 'ai', module: RuntimeModule },
                    { path: 'sandbox', module: ManagementModule }
                ])
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        app.setGlobalPrefix('api')
        const context = new RequestContextMiddleware()
        app.use(context.use.bind(context))
        app.useGlobalGuards(new AuthGuard(app.get(Reflector)))
        app.useGlobalInterceptors(new EndpointPermissionInterceptor(app.get(Reflector)))
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })

    afterAll(async () => {
        await app?.close()
    })

    beforeEach(() => {
        jest.clearAllMocks()
        publicPublication.getRawOne.mockResolvedValue({ id: 'assistant' })
        actor.type = UserType.USER
        actor.role.name = RolesEnum.ADMIN
        actor.role.rolePermissions = [
            AIPermissionsEnum.XPERT_PROJECT_CREATE,
            AIPermissionsEnum.CHAT_VIEW,
            AIPermissionsEnum.XPERT_VIEW,
            AIPermissionsEnum.XPERT_EDIT
        ].map((permission) => ({
            permission,
            enabled: true,
            tenantId: 'tenant',
            roleId: 'role',
            role: { id: 'role', name: RolesEnum.ADMIN }
        }))
        tokens.clear()
        apiKeys.clear()
        apiKeys.set('sk-x-valid', {
            id: 'api-key',
            token: 'sk-x-valid',
            type: ApiKeyBindingType.ASSISTANT,
            entityId: 'assistant',
            tenantId: 'tenant',
            organizationId: 'org',
            createdById: actor.id,
            createdBy: actor
        })
        tokens.set('cs-x-valid', {
            id: 'session',
            type: SecretTokenBindingType.USER_XPERT,
            entityId: 'assistant',
            createdById: 'user',
            tenantId: 'tenant',
            organizationId: 'org',
            validUntil: new Date(Date.now() + 60_000),
            expired: false
        } as ISecretToken)
        tokens.set('cs-x-expired', { ...tokens.get('cs-x-valid')!, validUntil: new Date(0) })
        threads.findOne.mockResolvedValue({
            conversation: {
                id: 'conversation',
                xpertId: 'assistant',
                tenantId: 'tenant',
                organizationId: 'org',
                createdById: actor.id
            }
        })
        conversations.findOneBy.mockResolvedValue(null)
        services.listByThreadId.mockImplementation(async () => [
            {
                actor: RequestContext.currentUserId(),
                canCreate: RequestContext.hasPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE)
            }
        ])
        services.stopByThreadId.mockResolvedValue({ id: 'service', status: 'stopped' })
    })

    function request(path = 'threads/thread/services', token = 'cs-x-valid', method = 'GET') {
        return fetch(`${origin}/api/ai/sandbox/${path}`, {
            method,
            headers: token ? { Authorization: `Bearer ${token}` } : {}
        })
    }

    async function actions(token = 'cs-x-valid') {
        const response = await fetch(origin + '/api/ai/assistants/assistant/runtime-capabilities', {
            headers: { Authorization: 'Bearer ' + token }
        })
        expect(response.status).toBe(200)
        return (await response.json()).allowedActions
    }

    it('shares the role ceiling with the capability response and keeps stop separate from listing', async () => {
        expect(await actions()).toEqual([
            'sandbox.service.read',
            'sandbox.service.start',
            'sandbox.service.stop',
            'sandbox.service.restart',
            'sandbox.service.logs.read'
        ])
        actor.role.rolePermissions = actor.role.rolePermissions.filter(
            (grant) => grant.permission === AIPermissionsEnum.CHAT_VIEW
        )
        expect(await actions()).toEqual(['sandbox.service.read'])
        expect((await request()).status).toBe(200)
        expect((await request('threads/thread/services/service/stop', 'cs-x-valid', 'POST')).status).toBe(403)
        expect(services.stopByThreadId).not.toHaveBeenCalled()
    })

    it('advertises no sandbox actions for public ChatKit, even on its own thread', async () => {
        tokens.get('cs-x-valid')!.type = SecretTokenBindingType.PUBLIC_XPERT
        actor.type = UserType.COMMUNICATION
        actor.role.rolePermissions = []
        expect(await actions()).toEqual(['assistant.project.directory.read'])
        expect((await request()).status).toBe(403)
        expect(threads.findOne).not.toHaveBeenCalled()
    })

    it('projects member actions from the authenticated role and follows revocation', async () => {
        const permissions = actor.role.rolePermissions
        permissions.push({ ...permissions[0], permission: AIPermissionsEnum.XPERT_PROJECT_VIEW })
        const read = ['assistant.project.directory.read', 'project.detail.read', 'project.types.read']
        expect(await actions()).toEqual(expect.arrayContaining([...read, 'project.create']))
        actor.role.rolePermissions = permissions.filter(
            (grant) => grant.permission !== AIPermissionsEnum.XPERT_PROJECT_CREATE
        )
        const readOnly = await actions()
        expect(readOnly).toEqual(expect.arrayContaining(read))
        expect(readOnly).not.toContain('project.create')
    })

    it('accepts the AI SDK route and restores user permissions from a real client-secret strategy', async () => {
        const response = await request('threads/thread/services?organizationId=org')
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual([{ actor: 'user', canCreate: true }])
        expect(services.listByThreadId).toHaveBeenCalledWith('thread')
    })

    it.each(['', 'cs-x-invalid', 'cs-x-expired'])('rejects missing/invalid/expired tokens (%s)', async (token) => {
        expect((await request(undefined, token)).status).toBe(401)
        expect(services.listByThreadId).not.toHaveBeenCalled()
    })

    it('accepts an Assistant-bound API key', async () => {
        expect((await request(undefined, 'sk-x-valid')).status).toBe(200)
        expect(services.listByThreadId).toHaveBeenCalledWith('thread')
    })
    it.each(['key', 'secret'])('accepts a bound technical %s without any role grants', async (kind) => {
        actor.type = UserType.COMMUNICATION
        actor.role.rolePermissions = []
        apiKeys.get('sk-x-valid')!.userId = actor.id
        if (kind === 'secret')
            Object.assign(tokens.get('cs-x-valid')!, {
                type: SecretTokenBindingType.API_KEY,
                entityId: 'api-key'
            })
        expect(await actions(kind === 'key' ? 'sk-x-valid' : 'cs-x-valid')).toEqual(['sandbox.service.read'])
        expect((await request(undefined, kind === 'key' ? 'sk-x-valid' : 'cs-x-valid')).status).toBe(200)
        expect(services.listByThreadId).toHaveBeenCalledWith('thread')
    })

    it('accepts a personal key on the AI route as its human owner, while denying management routes', async () => {
        const personalToken = `sk-user-${'p'.repeat(43)}`
        apiKeys.set(personalToken, {
            id: 'personal',
            token: 'stored-personal-digest',
            type: ApiKeyBindingType.USER,
            entityId: actor.id,
            userId: actor.id,
            tenantId: actor.tenantId
        })
        const response = await request(undefined, personalToken)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual([{ actor: actor.id, canCreate: true }])
        expect(
            (
                await fetch(`${origin}/api/sandbox/threads/thread/services`, {
                    headers: { Authorization: `Bearer ${personalToken}` }
                })
            ).status
        ).toBe(401)
        services.listByThreadId.mockRejectedValueOnce(new ForbiddenException())
        expect((await request(undefined, personalToken)).status).toBe(403)
    })

    it.each(['authorization', 'x-api-key'])(
        'uses the existing ChatKit issuance path as the human owner with %s',
        async (header) => {
            const personalToken = `sk-user-${'p'.repeat(43)}`
            apiKeys.set(personalToken, {
                id: 'personal',
                token: 'stored-personal-digest',
                type: ApiKeyBindingType.USER,
                entityId: actor.id,
                userId: actor.id,
                tenantId: actor.tenantId
            })
            const response = await fetch(`${origin}/api/ai/v1/chatkit/sessions`, {
                method: 'POST',
                headers: {
                    [header]: header === 'authorization' ? `Bearer ${personalToken}` : personalToken,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ assistant: { id: 'assistant' } })
            })
            expect(response.status).toBe(201)
            expect(createHashed).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: SecretTokenBindingType.USER_XPERT,
                    entityId: 'assistant',
                    createdById: actor.id,
                    tenantId: actor.tenantId
                })
            )
        }
    )

    it('preserves JWT and resource-key ChatKit session issuance', async () => {
        for (const token of [sign({ id: actor.id }, signingSecret), 'sk-x-valid']) {
            const response = await fetch(`${origin}/api/ai/v1/chatkit/sessions`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ assistant: { id: 'assistant' } })
            })
            expect(response.status).toBe(201)
        }
        expect(createHashed).toHaveBeenCalledTimes(2)
    })

    it('accepts a client secret backed by an Assistant API key', async () => {
        Object.assign(tokens.get('cs-x-valid')!, { type: SecretTokenBindingType.API_KEY, entityId: 'api-key' })
        expect((await request()).status).toBe(200)
    })

    it.each([
        { entityId: 'other-assistant' },
        { tenantId: 'other-tenant' },
        { organizationId: 'other-org' },
        { type: ApiKeyBindingType.WORKSPACE },
        { type: ApiKeyBindingType.INTEGRATION },
        { type: ApiKeyBindingType.CLIENT },
        { type: undefined }
    ])('rejects API keys without the matching Assistant scope (%p)', async (override) => {
        Object.assign(apiKeys.get('sk-x-valid')!, override)
        expect((await request(undefined, 'sk-x-valid')).status).toBe(403)
        expect(services.listByThreadId).not.toHaveBeenCalled()
    })

    it.each([{ xpertId: 'other-assistant' }, { tenantId: 'other-tenant' }, { organizationId: 'other-org' }])(
        'rejects sessions outside the binding scope (%p)',
        async (override) => {
            threads.findOne.mockResolvedValue({
                conversation: { xpertId: 'assistant', tenantId: 'tenant', organizationId: 'org', ...override }
            })
            expect((await request()).status).toBe(403)
            expect(services.listByThreadId).not.toHaveBeenCalled()
        }
    )

    it('keeps sandbox routes closed to public sessions even for their own Assistant conversation', async () => {
        tokens.get('cs-x-valid')!.type = SecretTokenBindingType.PUBLIC_XPERT
        actor.type = UserType.COMMUNICATION
        actor.role.rolePermissions = []
        // CHAT_VIEW alone does not admit public credentials at the common authentication boundary.
        const response = await request()
        expect(response.status).toBe(403)
        expect(publicPublication.getRawOne).toHaveBeenCalled()
        expect(threads.findOne).not.toHaveBeenCalled()
        expect(services.listByThreadId).not.toHaveBeenCalled()
    })

    it('rejects a still-unexpired public session over HTTP once its publication is unavailable', async () => {
        tokens.get('cs-x-valid')!.type = SecretTokenBindingType.PUBLIC_XPERT
        actor.type = UserType.COMMUNICATION
        actor.role.rolePermissions = []
        publicPublication.getRawOne.mockResolvedValue(null)
        expect((await request()).status).toBe(401)
        expect(threads.findOne).not.toHaveBeenCalled()
        expect(services.listByThreadId).not.toHaveBeenCalled()
    })

    it("rejects public sessions accessing another user's conversation", async () => {
        tokens.get('cs-x-valid')!.type = SecretTokenBindingType.PUBLIC_XPERT
        actor.type = UserType.COMMUNICATION
        actor.role.rolePermissions = []
        threads.findOne.mockResolvedValue({
            conversation: { xpertId: 'assistant', tenantId: 'tenant', organizationId: 'org', createdById: 'other-user' }
        })
        expect((await request()).status).toBe(403)
        expect(services.listByThreadId).not.toHaveBeenCalled()
    })

    it('rejects API key organization header overrides', async () => {
        const response = await fetch(`${origin}/api/ai/sandbox/threads/thread/services`, {
            headers: { Authorization: 'Bearer sk-x-valid', 'organization-id': 'other-org' }
        })
        expect(response.status).toBe(403)
        expect(services.listByThreadId).not.toHaveBeenCalled()
    })

    it('rejects organization overrides even for an otherwise valid session', async () => {
        expect((await request('threads/thread/services?organizationId=other-org')).status).toBe(403)
        expect(services.listByThreadId).not.toHaveBeenCalled()
    })

    it('supports legacy root threads without a thread record', async () => {
        const { conversation } = await threads.findOne()
        threads.findOne.mockResolvedValue(null)
        conversations.findOneBy.mockResolvedValue(conversation)
        expect((await request()).status).toBe(200)
    })

    it('preserves downstream workspace access rejection', async () => {
        services.listByThreadId.mockRejectedValueOnce(new ForbiddenException())
        expect((await request()).status).toBe(403)
    })

    it('allows application users to read preview status without commands, while denying service administration', async () => {
        actor.role.name = RolesEnum.APP_USER
        actor.role.rolePermissions = actor.role.rolePermissions.filter(
            (grant) =>
                ![AIPermissionsEnum.XPERT_VIEW, AIPermissionsEnum.XPERT_EDIT].includes(
                    grant.permission as AIPermissionsEnum
                )
        )
        services.listByThreadId.mockResolvedValue([
            {
                id: 'service',
                conversationId: 'conversation',
                name: 'Preview',
                status: 'running',
                command: 'private command',
                metadata: { environment: 'private' },
                runtimeRef: 'private-runtime'
            }
        ])
        const response = await request()
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual([
            { id: 'service', conversationId: 'conversation', name: 'Preview', status: 'running' }
        ])
        expect((await request('threads/thread/services/service/stop', 'cs-x-valid', 'POST')).status).toBe(403)
        expect(services.stopByThreadId).not.toHaveBeenCalled()
    })

    it('authenticates service stop operations too', async () => {
        expect((await request('threads/thread/services/service/stop', 'cs-x-valid', 'POST')).status).toBe(201)
        expect(services.stopByThreadId).toHaveBeenCalledWith('thread', 'service')
    })

    it('keeps ordinary platform JWT access working on both APIs', async () => {
        const token = sign({ id: 'user' }, signingSecret)
        expect(await actions(token)).toContain('sandbox.service.stop')
        expect((await request(undefined, token)).status).toBe(200)
        const response = await fetch(`${origin}/api/sandbox/threads/thread/services`, {
            headers: { Authorization: `Bearer ${token}` }
        })
        expect(response.status).toBe(200)
    })

    it('preserves managed-service error codes and HTTP statuses', async () => {
        services.listByThreadId.mockRejectedValueOnce(
            new SandboxManagedServiceError(SandboxManagedServiceErrorCode.ServiceNotFound, 'Missing service', 404)
        )
        const response = await request()
        expect(response.status).toBe(404)
        expect(await response.json()).toMatchObject({ code: SandboxManagedServiceErrorCode.ServiceNotFound })
    })

    it('does not open other sandbox routes to ChatKit credentials', async () => {
        const headers = { Authorization: 'Bearer cs-x-valid' }
        expect((await fetch(`${origin}/api/sandbox/threads/thread/services`, { headers })).status).toBe(401)
        expect((await fetch(`${origin}/api/sandbox/conversations/conversation/services`, { headers })).status).toBe(401)
        expect(services.listByThreadId).not.toHaveBeenCalled()
        expect(services.listByConversationId).not.toHaveBeenCalled()
    })
})
