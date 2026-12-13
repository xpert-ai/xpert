import { aiAuthorization } from '../../authorization/ai-authorization'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { type INestApplication } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { DataSource, EntitySchema, IsNull, type FindManyOptions } from 'typeorm'
import passport, { Strategy } from 'passport'
import type { Request } from 'express'
import { RequestContext, RequestContextMiddleware } from '@xpert-ai/plugin-sdk'
import { SecretTokenBindingType, UserType, XpertTypeEnum, type IApiPrincipal } from '@xpert-ai/contracts'
import { AuthGuard } from '../../../../server/src/shared/guards/auth.guard'
import { EndpointPermissionInterceptor } from '../../../../server/src/shared/guards/endpoint-permission.interceptor'
import { RequestContextMiddleware as LegacyContextMiddleware } from '../../../../server/src/core/context/request-context.middleware'
import {
    ChatConversationService,
    ChatConversationGoalService,
    ChatConversationThreadService,
    AssertChatConversationAccessQuery
} from '../../chat-conversation'
import type { ChatConversation } from '../../chat-conversation/conversation.entity'
import { ChatConversationSidebarService } from '../../chat-conversation/conversation-sidebar.service'
import { ChatTaskSummaryService } from '../../chat-conversation/task-summary.service'
import { ChatMessageService } from '../../chat-message/chat-message.service'
import { ChatMessageFeedbackService } from '../../chat-message-feedback/feedback.service'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { XpertService } from '../../xpert/xpert.service'
import type { Xpert } from '../../xpert/xpert.entity'
import { RedisSseStreamService } from '../../shared/stream'
import { AiService } from '../ai.service'
import { ThreadsController } from '../thread.controller'
import { ConversationsController } from '../conversation.controller'
import { ConversationSidebarController } from './sidebar.controller'
import { SearchThreadsHandler } from '../queries/handlers/thread-search.handler'
import { SearchThreadsQuery } from '../queries/thread-search.query'
import { FindChatConversationQuery } from '../../chat-conversation/queries/conversation-find.query'

const url = process.env.XPERT_PUBLIC_CHAT_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const assistantId = '11111111-1111-4111-8111-111111111111'
const previousId = '22222222-2222-4222-8222-222222222222'
const draftId = '33333333-3333-4333-8333-333333333333'
const otherAssistantId = '44444444-4444-4444-8444-444444444444'
const conversationId = '55555555-5555-4555-8555-555555555555'
type WorkspaceFixture = { id: string; members: MemberFixture[] }
type MemberFixture = { id: string; workspace: WorkspaceFixture }

// Only credential lookup and infrastructure adapters are fixtures. Real Passport
// guards, request contexts, permission interception, controllers, publication ACLs
// and search handlers run together against an isolated PostgreSQL schema.
integration('public ChatKit history HTTP authorization / PostgreSQL', () => {
    let app: INestApplication, origin: string, database: DataSource
    const schema = `public_history_${randomUUID().replace(/-/g, '')}`
    const identities = new Map<string, IApiPrincipal>()
    const sidebar = { list: jest.fn(), read: jest.fn(), update: jest.fn() }
    const authoring = { findOneInOrganizationOrTenant: jest.fn() }
    const authenticators = new Set([
        passport,
        jest.requireActual(
            require.resolve('passport', { paths: [path.resolve(__dirname, '../../../../server')] })
        ) as typeof passport
    ])
    class CredentialFixture extends Strategy {
        constructor(readonly name: string) {
            super()
        }
        authenticate(request: Request) {
            const token = request.headers.authorization?.replace(/^Bearer /, '')
            const actor = token && identities.get(token)
            if (this.name !== 'client-secret' || !actor) return this.fail(401)
            this.success(actor)
        }
    }
    const assistants = new EntitySchema<Xpert>({
        name: 'HistoryAssistant',
        tableName: 'assistant',
        relations: {
            workspace: { type: 'many-to-one', target: 'HistoryWorkspace', joinColumn: { name: 'workspaceId' } },
            userGroups: { type: 'many-to-many', target: 'HistoryGroup', joinTable: true }
        },
        columns: {
            id: { type: 'uuid', primary: true },
            tenantId: { type: 'text' },
            organizationId: { type: 'text', nullable: true },
            workspaceId: { type: 'text', nullable: true },
            slug: { type: 'text' },
            type: { type: 'text' },
            latest: { type: 'boolean' },
            active: { type: 'boolean' },
            publishAt: { type: 'timestamptz', nullable: true },
            deletedAt: { type: 'timestamptz', nullable: true },
            app: { type: 'jsonb' }
        }
    })
    const conversations = new EntitySchema<ChatConversation>({
        name: 'HistoryConversation',
        tableName: 'conversation',
        columns: {
            id: { type: 'uuid', primary: true },
            threadId: { type: 'text' },
            tenantId: { type: 'text' },
            organizationId: { type: 'text', nullable: true },
            createdById: { type: 'text' },
            xpertId: { type: 'uuid' },
            projectId: { type: 'text', nullable: true },
            purpose: { type: 'text' },
            title: { type: 'text' },
            status: { type: 'text' },
            updatedAt: { type: 'timestamptz' }
        }
    })
    const workspaces = new EntitySchema<WorkspaceFixture>({
        name: 'HistoryWorkspace',
        columns: { id: { type: 'text', primary: true } },
        relations: { members: { type: 'one-to-many', target: 'HistoryMember', inverseSide: 'workspace' } }
    })
    const members = new EntitySchema<MemberFixture>({
        name: 'HistoryMember',
        columns: { id: { type: 'text', primary: true } },
        relations: { workspace: { type: 'many-to-one', target: 'HistoryWorkspace', joinColumn: true } }
    })
    const groups = new EntitySchema({ name: 'HistoryGroup', columns: { id: { type: 'text', primary: true } } })
    async function list(options: FindManyOptions<ChatConversation>) {
        // Match the tenant/organization boundary of the normal persistence adapter;
        // actor, Assistant and purpose conditions come from the real route/handler.
        const [items, total] = await database.getRepository(conversations).findAndCount({
            ...options,
            where: {
                ...options.where,
                tenantId: RequestContext.currentTenantId(),
                organizationId: RequestContext.getOrganizationId() ?? IsNull()
            }
        })
        return { items, total }
    }
    beforeAll(async () => {
        database = new DataSource({
            type: 'postgres',
            url,
            schema,
            entities: [assistants, conversations, workspaces, members, groups]
        })
        await database.initialize()
        await database.query(`CREATE SCHEMA "${schema}"`)
        await database.synchronize()
        await database.getRepository(workspaces).save({ id: 'workspace' })
        await database.getRepository(assistants).save(
            [
                { id: assistantId, latest: true },
                { id: previousId, latest: false },
                { id: draftId, latest: false, publishAt: null },
                { id: otherAssistantId, latest: true, slug: 'other' }
            ].map((row) => ({
                tenantId: 'tenant',
                organizationId: 'org',
                workspaceId: 'workspace',
                slug: 'public',
                type: XpertTypeEnum.Agent,
                active: true,
                publishAt: new Date(),
                app: { enabled: true, public: true },
                ...row
            }))
        )
        await database.getRepository(conversations).save(
            [
                { id: conversationId, threadId: 'own' },
                { threadId: 'own-previous', xpertId: previousId },
                { threadId: 'other-visitor', createdById: 'visitor-b' },
                { threadId: 'administrator-private', createdById: 'administrator' },
                { threadId: 'technical-private', createdById: 'assistant-service' },
                { threadId: 'private-project', createdById: 'administrator', projectId: 'private-project' },
                { threadId: 'studio-draft', xpertId: draftId },
                { threadId: 'other-assistant', xpertId: otherAssistantId },
                { threadId: 'foreign-tenant', tenantId: 'foreign' },
                { threadId: 'foreign-org', organizationId: 'foreign' },
                { threadId: 'group', purpose: 'group' as const },
                { threadId: 'group-runtime', purpose: 'group_assistant_runtime' as const }
            ].map((row) => ({
                id: randomUUID(),
                tenantId: 'tenant',
                organizationId: 'org',
                createdById: 'visitor-a',
                xpertId: assistantId,
                purpose: 'private' as const,
                title: `History ${row.threadId}`,
                status: 'idle' as const,
                updatedAt: new Date(),
                ...row
            }))
        )
        const published = new PublishedXpertAccessService(database.getRepository(assistants))
        let search: SearchThreadsHandler
        const queries = {
            execute: async (query: object) => {
                if (query instanceof SearchThreadsQuery) return search.execute(query)
                if (query instanceof FindChatConversationQuery)
                    return list({ ...query.options, where: query.conditions })
                if (query instanceof AssertChatConversationAccessQuery) {
                    return database.getRepository(conversations).findOneByOrFail({
                        ...query.where,
                        createdById: RequestContext.currentUserId(),
                        tenantId: RequestContext.currentTenantId(),
                        organizationId: RequestContext.getOrganizationId()
                    })
                }
                throw new Error('Unexpected query')
            }
        }
        search = new SearchThreadsHandler(queries as unknown as QueryBus, published)
        for (const name of ['jwt', 'basic', 'oidc', 'api-key', 'client-secret'])
            for (const authenticator of authenticators) authenticator.use(name, new CredentialFixture(name))
        const module = await Test.createTestingModule({
            imports: [aiAuthorization],
            controllers: [ConversationSidebarController, ConversationsController, ThreadsController],
            providers: [
                { provide: QueryBus, useValue: queries },
                {
                    provide: ChatConversationThreadService,
                    useValue: {
                        // The visitor owns the primary thread. Only a side chat may be renamed or deleted.
                        requireByThreadId: async (threadId: string) => ({
                            threadId,
                            conversationId,
                            createdById: RequestContext.currentUserId()
                        })
                    }
                },
                { provide: CommandBus, useValue: { execute: jest.fn() } },
                { provide: PublishedXpertAccessService, useValue: published },
                { provide: ChatConversationSidebarService, useValue: sidebar },
                { provide: ChatConversationService, useValue: { findAllInOrganizationOrTenant: list } },
                { provide: XpertService, useValue: authoring },
                ...[
                    AiService,
                    RedisSseStreamService,
                    ChatConversationGoalService,
                    ChatTaskSummaryService,
                    ChatMessageService,
                    ChatMessageFeedbackService
                ].map((provide) => ({ provide, useValue: {} }))
            ]
        }).compile()
        app = module.createNestApplication({ logger: ['error'] })
        app.setGlobalPrefix('api/ai')
        const sdk = new RequestContextMiddleware(),
            legacy = new LegacyContextMiddleware()
        app.use(sdk.use.bind(sdk))
        app.use(legacy.use.bind(legacy))
        app.useGlobalGuards(new AuthGuard(module.get(Reflector)))
        app.useGlobalInterceptors(new EndpointPermissionInterceptor(module.get(Reflector)))
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    }, 30000)
    beforeEach(() => {
        jest.clearAllMocks()
        identities.clear()
        for (const id of ['visitor-a', 'visitor-b'])
            identities.set(`cs-x-${id}`, {
                id,
                tenantId: 'tenant',
                type: UserType.COMMUNICATION,
                isActive: true,
                principalType: 'client_secret',
                clientSecretId: `session-${id}`,
                clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
                requestedOrganizationId: 'org',
                resourceScope: { kind: 'assistant', xpertId: assistantId }
            })
    })
    afterAll(async () => {
        await app?.close()
        for (const name of ['jwt', 'basic', 'oidc', 'api-key', 'client-secret'])
            for (const authenticator of authenticators) authenticator.unuse(name)
        if (database?.isInitialized) {
            try {
                await database.query(`DROP SCHEMA "${schema}" CASCADE`)
            } finally {
                await database.destroy()
            }
        }
    })
    const send = (route: string, body?: unknown, token = 'cs-x-visitor-a', method = 'POST') =>
        fetch(`${origin}/api/ai/${route}`, {
            method,
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'organization-id': 'org' },
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        })
    const searchHistory = (where: object = {}, token?: string) =>
        send(
            'conversations/search',
            {
                where: { xpertId: assistantId, ...where },
                limit: 50,
                offset: 0,
                order: { updatedAt: 'DESC', id: 'DESC' }
            },
            token
        )

    it('returns the capability 501 through real authorization, then loads the visitor’s history via fallback', async () => {
        const response = await send('conversations/sidebar/search', {
            assistantId,
            archived: false,
            limit: 50,
            offset: 0
        })
        expect(response.status).toBe(501)
        const fallback = await searchHistory()
        expect(fallback.status).toBe(200)
        const page = await fallback.json()
        expect(page.items.map((item: ChatConversation) => item.threadId).sort()).toEqual(['own', 'own-previous'])
        expect(page.total).toBe(2)
        expect(sidebar.list).not.toHaveBeenCalled()
        expect(authoring.findOneInOrganizationOrTenant).not.toHaveBeenCalled()
    })
    it('searches threads within the credential Assistant and visitor despite forged metadata', async () => {
        const response = await send('threads/search', {
            metadata: { assistant_id: otherAssistantId, createdById: 'administrator', isDraft: true },
            limit: 50
        })
        expect(response.status).toBe(200)
        expect((await response.json()).map((item: { thread_id: string }) => item.thread_id).sort()).toEqual([
            'own',
            'own-previous'
        ])
    })
    it('does not inherit another visitor, owner, technical account, Project, group or draft history', async () => {
        const response = await searchHistory({ createdById: 'administrator', xpertId: draftId, purpose: 'group' })
        expect(response.status).toBe(200)
        expect((await response.json()).items.map((item: ChatConversation) => item.threadId).sort()).toEqual([
            'own',
            'own-previous'
        ])
        const project = await searchHistory({ projectId: 'private-project', createdById: 'administrator' })
        expect(project.status).toBe(200)
        expect((await project.json()).items).toEqual([])
        const second = await searchHistory({}, 'cs-x-visitor-b')
        expect((await second.json()).items.map((item: ChatConversation) => item.threadId)).toEqual(['other-visitor'])
        const secondThreads = await send('threads/search', { limit: 50 }, 'cs-x-visitor-b')
        expect((await secondThreads.json()).map((item: { thread_id: string }) => item.thread_id)).toEqual([
            'other-visitor'
        ])
    })
    it('keeps search, no-project filters and pagination within the visitor result set', async () => {
        const page = await send('conversations/search', {
            where: { xpertId: assistantId, projectId: null },
            search: 'HISTORY OWN',
            limit: 1,
            offset: 1
        })
        expect(page.status).toBe(200)
        expect(await page.json()).toMatchObject({
            total: 2,
            items: [expect.objectContaining({ title: expect.stringContaining('History own') })]
        })
        const threads = await send('threads/search', { status: 'idle', limit: 1, offset: 1 })
        expect(threads.status).toBe(200)
        expect(await threads.json()).toHaveLength(1)
    })
    it.each(['conversations/sidebar/search', 'conversations/search', 'threads/search'])(
        'rejects missing, invalid and revoked credentials at %s',
        async (route) => {
            expect((await send(route, { assistantId }, '')).status).toBe(401)
            expect((await send(route, { assistantId }, 'cs-x-invalid')).status).toBe(401)
            identities.delete('cs-x-visitor-a')
            expect((await send(route, { assistantId })).status).toBe(401)
        }
    )
    it('does not treat an unbound or human-shaped public credential as a verified visitor', async () => {
        const principal = identities.get('cs-x-visitor-a')!
        principal.type = UserType.USER
        expect((await send('threads/search', {})).status).toBe(403)
        principal.type = UserType.COMMUNICATION
        principal.resourceScope = undefined
        expect((await send('conversations/sidebar/search', { assistantId })).status).toBe(403)
    })
    it('leaves sidebar writes, thread mutation and Studio checkpoint reads closed', async () => {
        for (const [route, method, body] of [
            [`conversations/${conversationId}/sidebar`, 'PATCH', { pinned: true }],
            [`conversations/${conversationId}/sidebar`, 'GET', undefined],
            ['threads/own', 'PATCH', { metadata: { title: 'changed' } }],
            ['threads/own', 'DELETE', undefined],
            ['threads/own/state', 'GET', undefined],
            ['threads/own/history', 'POST', { limit: 10 }]
        ] as const)
            expect((await send(route, body, 'cs-x-visitor-a', method)).status).toBe(403)
        expect(sidebar.update).not.toHaveBeenCalled()
        expect(await database.getRepository(conversations).count()).toBe(12)
    })
    it('rechecks publication revocation before either history query', async () => {
        await database.getRepository(assistants).update(assistantId, { app: { enabled: true, public: false } })
        try {
            expect((await searchHistory()).status).toBe(403)
            expect((await send('threads/search', {})).status).toBe(403)
        } finally {
            await database.getRepository(assistants).update(assistantId, { app: { enabled: true, public: true } })
        }
    })
})
