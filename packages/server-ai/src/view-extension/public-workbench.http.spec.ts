import { aiAuthorization } from '../authorization/ai-authorization'
import { ForbiddenException, type ExecutionContext, type INestApplication } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { BUILTIN_GLOBAL_SCOPE, RequestContextMiddleware as PluginContextMiddleware } from '@xpert-ai/plugin-sdk'
import {
    AGENT_WORKBENCH_SLOT,
    AIPermissionsEnum,
    SecretTokenBindingType,
    UserType,
    XpertTypeEnum,
    WORKBENCH_CONTENT_DRAFT_COMMAND,
    type IApiPrincipal,
    type XpertExtensionViewManifest
} from '@xpert-ai/contracts'
import { RequestContextMiddleware } from '../../../server/src/core/context/request-context.middleware'
import { ApiKeyOrClientSecretAuthGuard } from '../../../server/src/shared/guards/api-key-or-client-secret.guard'
import { EndpointPermissionInterceptor } from '../../../server/src/shared/guards/endpoint-permission.interceptor'
import { ViewExtensionController } from '../../../server/src/view-extension/view-extension.controller'
import { ViewExtensionService } from '../../../server/src/view-extension/view-extension.service'
import { ViewExtensionPermissionService } from '../../../server/src/view-extension/view-extension.permission.service'
import { ViewExtensionCacheService } from '../../../server/src/view-extension/view-extension.cache.service'
import { AgentViewHostDefinition } from './hosts/agent-view-host.definition'
import { PublishedXpertAccessService } from '../xpert/published-access/index'
import type { Xpert } from '../xpert/xpert.entity'
import type { ChatConversation } from '../chat-conversation/conversation.entity'
import type { Request } from 'express'

// Authentication is a fixture; the real HTTP permission interceptor, View service,
// published-access checks, Agent host and provider permission checks all run together.
describe('public Workbench HTTP authorization', () => {
    let app: INestApplication, origin: string, publication: Partial<Xpert>
    const conversations = new Map<string, Partial<ChatConversation>>()
    const cache = new Map<string, unknown>()
    const provider = {
        supports: () => true,
        getViewManifests: (_context: unknown, slot: string): XpertExtensionViewManifest[] => {
            const manifests: XpertExtensionViewManifest[] =
                slot === AGENT_WORKBENCH_SLOT
                    ? [
                          {
                              key: 'content',
                              title: { en_US: 'Visitor content' },
                              slot,
                              hostType: 'agent',
                              source: { provider: 'fixture' },
                              dataSource: { mode: 'platform', cache: { enabled: true, ttlMs: 30000 } },
                              permissions: [AIPermissionsEnum.CHAT_VIEW],
                              activation: { requiredFeatures: ['platform.event-inbox'] },
                              view: {
                                  type: 'remote_component',
                                  runtime: 'react',
                                  protocolVersion: 1,
                                  component: { isolation: 'iframe', entry: 'content' },
                                  dataSource: { mode: 'platform' }
                              },
                              clientCommands: [
                                  { key: WORKBENCH_CONTENT_DRAFT_COMMAND, label: { en_US: 'Draft' }, required: false }
                              ],
                              actions: [
                                  {
                                      key: 'read',
                                      label: { en_US: 'Read' },
                                      actionType: 'invoke',
                                      permissions: [AIPermissionsEnum.CHAT_VIEW]
                                  },
                                  {
                                      key: 'manage',
                                      label: { en_US: 'Manage' },
                                      actionType: 'invoke',
                                      permissions: [AIPermissionsEnum.XPERT_EDIT]
                                  }
                              ]
                          },
                          {
                              key: 'private',
                              title: { en_US: 'Authoring' },
                              slot,
                              hostType: 'agent',
                              source: { provider: 'fixture' },
                              dataSource: { mode: 'platform', cache: { enabled: true, ttlMs: 30000 } },
                              permissions: [AIPermissionsEnum.XPERT_EDIT],
                              activation: { requiredFeatures: ['platform.event-inbox'] },
                              view: { type: 'raw_json' }
                          }
                      ]
                    : []
            return manifests.length
                ? [
                      ...manifests,
                      {
                          ...manifests[0],
                          key: 'restricted',
                          permissions: [],
                          access: { publicVisitor: 'deny' }
                      }
                  ]
                : []
        },
        getViewParameterOptions: jest.fn(async () => ({ items: [] })),
        executeViewFileAction: jest.fn(async () => ({ success: true })),
        getViewData: jest.fn(async (context: { userId: string }) => ({ item: { owner: context.userId } })),
        executeViewAction: jest.fn(async () => ({ success: true })),
        getRemoteComponentEntry: jest.fn(async () => ({ html: '<html>public view</html>' })),
        authorizeLocalDraftResource: jest.fn(async (context: { userId: string }, _key: string, resourceId: string) => {
            if (resourceId !== `draft-${context.userId}`) throw new ForbiddenException()
            return resourceId
        })
    }
    const conversationRepository = {
        findOne: jest.fn(async ({ where }: { where: { id: string; createdById?: string; projectId?: unknown } }) => {
            const row = conversations.get(where.id)
            if (
                !row ||
                (where.createdById && row.createdById !== where.createdById) ||
                (where.projectId && row.projectId)
            )
                return null
            return row
        })
    }
    const authoring = { findOneByIdWithinTenant: jest.fn(), assertCanAuthorById: jest.fn() }
    beforeAll(async () => {
        const published = new PublishedXpertAccessService({
            findOne: async () => ({ ...publication })
        } as never)
        const host = new AgentViewHostDefinition(
            authoring as never,
            published,
            {} as never,
            conversationRepository as never,
            { assertCanReadXpert: jest.fn(), assertCanUseXpert: jest.fn() } as never,
            { isSameXpert: (left: { id: string }, right: { id: string }) => left.id === right.id } as never,
            {} as never,
            {
                resolve: async () => ({ instanceId: 'assistant', currentId: 'assistant', versionIds: ['assistant'] })
            } as never,
            { resolveInstallation: async () => null } as never,
            { evaluateMany: jest.fn() },
            { execute: jest.fn().mockResolvedValue([]) }
        )
        const cacheService = new ViewExtensionCacheService(
            {
                get: async (key: string) => cache.get(key),
                set: async (key: string, value: unknown) => {
                    cache.set(key, value)
                },
                del: async (key: string) => {
                    cache.delete(key)
                }
            } as never,
            {} as never
        )
        const service = new ViewExtensionService(
            {
                listEntries: () => [{ providerKey: 'fixture', provider }],
                get: () => provider,
                getSource: () => ({ kind: 'builtin', scopeKey: BUILTIN_GLOBAL_SCOPE })
            } as never,
            { get: () => host } as never,
            new ViewExtensionPermissionService(),
            cacheService
        )
        class FixtureAuthGuard extends ApiKeyOrClientSecretAuthGuard {
            protected override authenticateClientSecret(context: ExecutionContext) {
                const request = context.switchToHttp().getRequest<Request>()
                const actor = request.headers.authorization?.replace('Bearer cs-x-', '')
                if (!actor || !['visitor-a', 'visitor-b', 'other-org', 'visitor-with-grants'].includes(actor))
                    return false
                const principal: IApiPrincipal = {
                    id: actor,
                    tenantId: 'tenant',
                    type: UserType.COMMUNICATION,
                    principalType: 'client_secret',
                    clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
                    clientSecretId: 'fixture-session',
                    resourceScope: { kind: 'assistant', xpertId: 'assistant' },
                    requestedOrganizationId: actor === 'other-org' ? 'other' : 'org'
                }
                if (actor === 'visitor-with-grants')
                    principal.role = {
                        name: 'Fixture grants',
                        rolePermissions: [AIPermissionsEnum.XPERT_EDIT, AIPermissionsEnum.KNOWLEDGEBASE_EDIT].map(
                            (permission) => ({
                                permission,
                                enabled: true,
                                roleId: 'fixture-role',
                                role: { name: 'Fixture grants' },
                                tenantId: 'tenant'
                            })
                        )
                    }
                request.user = principal
                request.headers['organization-id'] = principal.requestedOrganizationId
                request.headers['x-scope-level'] = 'organization'
                return true
            }
        }
        const module = await Test.createTestingModule({
            imports: [aiAuthorization],
            controllers: [ViewExtensionController],
            providers: [
                { provide: ViewExtensionService, useValue: service },
                { provide: QueryBus, useValue: { execute: jest.fn() } }
            ]
        })
            .overrideGuard(ApiKeyOrClientSecretAuthGuard)
            .useClass(FixtureAuthGuard)
            .compile()
        app = module.createNestApplication({ logger: false })
        const plugin = new PluginContextMiddleware(),
            legacy = new RequestContextMiddleware()
        app.use(plugin.use.bind(plugin))
        app.use(legacy.use.bind(legacy))
        app.useGlobalInterceptors(new EndpointPermissionInterceptor(module.get(Reflector)))
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => {
        jest.clearAllMocks()
        cache.clear()
        conversations.clear()
        publication = {
            id: 'assistant',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'workspace',
            type: XpertTypeEnum.Agent,
            latest: true,
            active: true,
            publishAt: new Date(),
            app: { enabled: true, public: true },
            workspaceDataScope: 'shared',
            name: 'Public assistant'
        }
        for (const [id, createdById, projectId] of [
            ['own', 'visitor-a', null],
            ['other', 'visitor-b', null],
            ['owner', 'administrator', null],
            ['project', 'visitor-a', 'private-project']
        ])
            conversations.set(id, { id, createdById, projectId, xpert: { id: 'assistant' } as Xpert })
    })
    afterAll(async () => app?.close())
    const request = (
        path: string,
        options: { actor?: string; conversation?: string; project?: string; body?: unknown; file?: FormData } = {}
    ) =>
        fetch(origin + path, {
            method: options.body === undefined && !options.file ? 'GET' : 'POST',
            headers: {
                Authorization: `Bearer cs-x-${options.actor ?? 'visitor-a'}`,
                ...(options.file ? {} : { 'Content-Type': 'application/json' }),
                ...(options.conversation ? { 'x-xpert-view-conversation-id': options.conversation } : {}),
                ...(options.project ? { 'x-xpert-view-project-id': options.project } : {})
            },
            ...(options.file
                ? { body: options.file }
                : options.body === undefined
                  ? {}
                  : { body: JSON.stringify(options.body) })
        })
    const list = '/agent/assistant/slots/agent.workbench.fixed/views'
    const view = '/agent/assistant/views/fixture__content'

    it('loads only published Workbench manifests without giving authoring permission', async () => {
        const response = await request(list)
        expect(response.status).toBe(200)
        const views = await response.json()
        expect(views.map((item: { key: string }) => item.key)).toEqual(['fixture__content'])
        expect(views[0].actions.map((item: { key: string }) => item.key)).toEqual(['read'])
        expect(authoring.findOneByIdWithinTenant).not.toHaveBeenCalled()
        expect(authoring.assertCanAuthorById).not.toHaveBeenCalled()
    })

    it.each(['visitor-a', 'visitor-with-grants'])(
        'enforces declared visitor denial at every HTTP entry for %s',
        async (actor) => {
            const denied = '/agent/assistant/views/fixture__restricted'
            for (let attempt = 0; attempt < 2; attempt++) {
                const manifests = await (await request(list, { actor })).json()
                expect(manifests.map((manifest: { key: string }) => manifest.key)).toEqual(['fixture__content'])
            }
            for (const suffix of [
                '/manifest',
                '/data',
                '/remote-component/entry',
                '/parameters/source/options',
                '/local-draft-binding?resourceId=draft-visitor-a'
            ]) {
                expect((await request(denied + suffix, { actor })).status).toBe(403)
            }
            expect((await request(denied + '/actions/read', { actor, body: {} })).status).toBe(403)
            const file = new FormData()
            file.set('input', '{}')
            file.set('file', new Blob(['fixture']), 'fixture.txt')
            expect((await request(denied + '/actions/upload/file', { actor, file })).status).toBe(403)
            for (const handler of [
                provider.getViewData,
                provider.getRemoteComponentEntry,
                provider.getViewParameterOptions,
                provider.authorizeLocalDraftResource,
                provider.executeViewAction,
                provider.executeViewFileAction
            ])
                expect(handler).not.toHaveBeenCalled()
        }
    )
    it('allows the visitor’s own conversation and keeps the visitor identity in providers', async () => {
        const response = await request(view + '/data', { conversation: 'own' })
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ item: { owner: 'visitor-a' } })
        expect(conversationRepository.findOne).toHaveBeenCalledWith(
            expect.objectContaining({ where: expect.objectContaining({ createdById: 'visitor-a' }) })
        )
        expect(provider.getViewData.mock.calls[0][0]).toMatchObject({
            runtimeScope: { workspaceFiles: { catalog: 'user-xperts', userId: 'visitor-a' } }
        })
    })
    it('retains permitted Workbench actions and both legacy slot aliases', async () => {
        for (const slot of ['agent.workbench', 'agent.workbench.main', 'agent.workbench.fixed']) {
            expect((await request('/agent/assistant/slots/' + slot + '/views')).status).toBe(200)
        }
        const response = await request(view + '/actions/read', { body: {} })
        expect(response.status).toBe(201)
        expect(provider.executeViewAction).toHaveBeenCalledTimes(1)
    })
    it('isolates cached data across visitors', async () => {
        expect(await (await request(view + '/data')).json()).toMatchObject({ item: { owner: 'visitor-a' } })
        expect(await (await request(view + '/data', { actor: 'visitor-b' })).json()).toMatchObject({
            item: { owner: 'visitor-b' }
        })
    })
    it.each(['other', 'owner', 'project'])(
        'denies private conversation %s before loading a provider',
        async (conversation) => {
            for (const suffix of [
                '/data',
                '/manifest',
                '/remote-component/entry',
                '/local-draft-binding?resourceId=draft-visitor-a'
            ]) {
                expect((await request(view + suffix, { conversation })).status).toBe(404)
            }
            expect((await request(view + '/actions/read', { conversation, body: {} })).status).toBe(404)
            expect(provider.getViewData).not.toHaveBeenCalled()
            expect(provider.executeViewAction).not.toHaveBeenCalled()
            expect(provider.getRemoteComponentEntry).not.toHaveBeenCalled()
            expect(provider.authorizeLocalDraftResource).not.toHaveBeenCalled()
        }
    )
    it.each(['/project/private/slots/main/views', '/agent/other/slots/agent.workbench/views', list + '?isDraft=true'])(
        'rejects scope escalation: %s',
        async (path) => {
            expect((await request(path)).status).toBe(403)
        }
    )
    it('does not admit Project scope or a different organization', async () => {
        expect((await request(list, { project: 'private-project' })).status).toBe(403)
        expect((await request(list, { actor: 'other-org' })).status).toBe(403)
    })
    it('does not expose profile/Studio slots or protected view actions', async () => {
        expect((await request('/agent/assistant/slots/agent.profile.tabs/views')).status).toBe(404)
        expect((await request('/agent/assistant/views/fixture__private/data')).status).toBe(403)
        expect((await request(view + '/actions/manage', { body: {} })).status).toBe(403)
        expect(provider.executeViewAction).not.toHaveBeenCalled()
    })
    it('retains provider resource authorization for existing drafts', async () => {
        expect((await request(view + '/local-draft-binding?resourceId=draft-administrator')).status).toBe(403)
        expect((await request(view + '/local-draft-binding?resourceId=draft-visitor-a')).status).toBe(200)
    })
    it.each(['public', 'enabled', 'active', 'latest', 'publishAt', 'deletedAt'])(
        'rechecks %s before using cached manifests',
        async (field) => {
            expect((await request(list)).status).toBe(200)
            if (field === 'public' || field === 'enabled') publication.app[field] = false
            else if (field === 'publishAt') publication.publishAt = null
            else if (field === 'deletedAt') publication.deletedAt = new Date()
            else if (field === 'active') publication.active = false
            else publication.latest = false
            expect((await request(list)).status).toBe(403)
            expect((await request(view + '/actions/read', { body: {} })).status).toBe(403)
        }
    )
})
