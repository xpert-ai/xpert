// Exercise the common Guard, request context, permission interceptor and conversation ACL together.
// Credential decoding and persistence/model execution are fixtures; authorization is not mocked.
import { aiAuthorization } from '../authorization/ai-authorization'
import path from 'node:path'
import { of } from 'rxjs'
import { randomUUID } from 'node:crypto'
import { ForbiddenException, NotFoundException, type INestApplication } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import passport, { Strategy } from 'passport'
import type { Request } from 'express'
import { RequestContext, RequestContextMiddleware } from '@xpert-ai/plugin-sdk'
import {
    AIPermissionsEnum,
    ChatThreadPurpose,
    SecretTokenBindingType,
    UserType,
    type IApiPrincipal
} from '@xpert-ai/contracts'
import { AssertUserXpertGrantQuery } from '@xpert-ai/server-core'
import { AuthGuard } from '../../../server/src/shared/guards/auth.guard'
import { EndpointPermissionInterceptor } from '../../../server/src/shared/guards/endpoint-permission.interceptor'
import { RequestContextMiddleware as LegacyContextMiddleware } from '../../../server/src/core/context/request-context.middleware'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { ChatConversationService } from '../chat-conversation/conversation.service'
import { ChatConversationThread } from '../chat-conversation/conversation-thread.entity'
import { ChatConversationThreadService } from '../chat-conversation/conversation-thread.service'
import { ChatConversationReadState } from '../chat-conversation/conversation-read-state.entity'
import { AssertChatConversationAccessQuery } from '../chat-conversation/queries/conversation-assert-access.query'
import type { CopyConversationThreadInput } from '../chat-conversation/thread-copy.schema'
import { ChatMessageService } from '../chat-message/chat-message.service'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { IsPublishedXpertInFamilyQuery } from '../xpert/queries'
import { VOLUME_CLIENT } from '../shared/volume'
import { RedisSseStreamService } from '../shared/stream'
import { ThreadsController } from './thread.controller'
import { RunCreateStreamCommand, ThreadDeleteCommand } from './commands/index'
import { AiService } from './ai.service'

const assistantId = '11111111-1111-4111-8111-111111111111'
const forkInput = { mode: 'latest-sealed-reply', requestId: 'fork-request' }

describe('public side-chat HTTP authorization', () => {
    let app: INestApplication, origin: string, conversations: ChatConversationService
    const identities = new Map<string, IApiPrincipal>()
    const rows = new Map<string, ChatConversationThread>()
    const grant = jest.fn()
    const copy = jest.fn(async (id: string, _input: CopyConversationThreadInput) => {
        const source = rows.get(id)
        const child = Object.assign(new ChatConversationThread(), source, {
            id: randomUUID(),
            threadId: 'new-side-chat',
            parentThreadId: id,
            createdById: RequestContext.currentUserId(),
            metadata: { purpose: ChatThreadPurpose.SideChat, primary: false }
        })
        rows.set(child.threadId, child)
        return child
    })
    const rename = jest.fn(async (id: string, title: string) => {
        const thread = rows.get(id)
        thread.metadata = { ...thread.metadata, title }
        return thread
    })
    const archive = jest.fn(async (id: string, archived: boolean) => {
        const thread = rows.get(id)
        thread.metadata = { ...thread.metadata, archived }
        return thread
    })
    const run = jest.fn(async (_command: RunCreateStreamCommand, _actor: IApiPrincipal) => ({
        execution: { id: 'run-1' },
        streamTransport: 'direct',
        stream: of(
            { id: '1-0', type: 'message', data: { type: 'message', data: 'Hello from the assistant' } },
            { id: '2-0', type: 'complete', data: { type: 'complete' } }
        )
    }))
    const remove = jest.fn(async (command: ThreadDeleteCommand) => {
        rows.delete(command.id)
    })
    const authenticators = new Set([
        passport,
        jest.requireActual(
            require.resolve('passport', { paths: [path.resolve(__dirname, '../../../server')] })
        ) as typeof passport
    ])
    class CredentialFixture extends Strategy {
        constructor(readonly name: string) {
            super()
        }
        authenticate(request: Request) {
            const actor = identities.get(request.headers.authorization?.replace(/^Bearer /, '') ?? '')
            if (this.name !== 'client-secret' || !actor) return this.fail(401)
            this.success(actor)
        }
    }
    beforeAll(async () => {
        const queries = {
            execute: async (query: object) => {
                if (query instanceof AssertUserXpertGrantQuery) return grant()
                if (query instanceof IsPublishedXpertInFamilyQuery) return false
                if (query instanceof AssertChatConversationAccessQuery) {
                    const conversation = rows.get(String(query.where.threadId))?.conversation
                    if (
                        !conversation ||
                        conversation.tenantId !== RequestContext.currentTenantId() ||
                        conversation.organizationId !== RequestContext.getOrganizationId()
                    )
                        throw new NotFoundException()
                    return conversations.assertAccess(conversation, query.operation)
                }
                throw new Error('Unexpected query')
            }
        }
        for (const name of ['jwt', 'basic', 'oidc', 'api-key', 'client-secret'])
            for (const authenticator of authenticators) authenticator.use(name, new CredentialFixture(name))
        const module = await Test.createTestingModule({
            imports: [aiAuthorization],
            controllers: [ThreadsController],
            providers: [
                ChatConversationService,
                { provide: QueryBus, useValue: queries },
                {
                    provide: CommandBus,
                    useValue: {
                        execute: (command: RunCreateStreamCommand | ThreadDeleteCommand) =>
                            command instanceof RunCreateStreamCommand
                                ? run(command, RequestContext.currentApiPrincipal())
                                : remove(command)
                    }
                },
                { provide: getRepositoryToken(ChatConversation), useValue: {} },
                { provide: getRepositoryToken(ChatConversationReadState), useValue: {} },
                { provide: ChatMessageService, useValue: {} },
                { provide: VOLUME_CLIENT, useValue: {} },
                // Even a Project membership must not expand a public visitor's scope.
                { provide: XpertProjectAccessService, useValue: { assertCanUse: async () => ({ role: 'owner' }) } },
                {
                    provide: ChatConversationThreadService,
                    useValue: {
                        copyThread: copy,
                        renameThread: rename,
                        archiveSideChat: archive,
                        requireByThreadId: async (id: string) => rows.get(id)
                    }
                },
                { provide: AiService, useValue: {} },
                { provide: RedisSseStreamService, useValue: {} }
            ]
        }).compile()
        conversations = module.get(ChatConversationService)
        app = module.createNestApplication({ logger: false })
        app.setGlobalPrefix('api/ai')
        const sdk = new RequestContextMiddleware(),
            legacy = new LegacyContextMiddleware()
        app.use(sdk.use.bind(sdk))
        app.use(legacy.use.bind(legacy))
        app.useGlobalGuards(new AuthGuard(module.get(Reflector)))
        app.useGlobalInterceptors(new EndpointPermissionInterceptor(module.get(Reflector)))
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => {
        jest.clearAllMocks()
        grant.mockReset()
        rows.clear()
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
        for (const name of [
            'own',
            'other-visitor',
            'administrator',
            'project',
            'group',
            'other-assistant',
            'draft',
            'unbound',
            'foreign-tenant',
            'foreign-org'
        ]) {
            const conversation = Object.assign(new ChatConversation(), {
                id: randomUUID(),
                threadId: name,
                tenantId: 'tenant',
                organizationId: 'org',
                createdById: 'visitor-a',
                xpertId: assistantId,
                purpose: 'private',
                status: 'idle',
                xpert: { id: assistantId, createdById: 'studio-owner', userId: 'technical-user' },
                ...(name === 'other-visitor' ? { createdById: 'visitor-b' } : {}),
                ...(name === 'administrator' ? { createdById: 'administrator' } : {}),
                ...(name === 'project' ? { projectId: 'existing-project' } : {}),
                ...(name === 'group' ? { purpose: 'group' } : {}),
                ...(['other-assistant', 'draft'].includes(name) ? { xpertId: randomUUID() } : {}),
                ...(name === 'unbound' ? { xpertId: null } : {}),
                ...(name === 'foreign-tenant' ? { tenantId: 'foreign' } : {}),
                ...(name === 'foreign-org' ? { organizationId: 'foreign' } : {})
            })
            const primary = Object.assign(new ChatConversationThread(), {
                id: randomUUID(),
                threadId: name,
                conversationId: conversation.id,
                conversation,
                tenantId: conversation.tenantId,
                organizationId: conversation.organizationId,
                createdById: conversation.createdById,
                metadata: { primary: true },
                status: 'idle'
            })
            rows.set(name, primary)
            rows.set(
                name + '-side',
                Object.assign(new ChatConversationThread(), primary, {
                    id: randomUUID(),
                    threadId: name + '-side',
                    parentThreadId: name,
                    metadata: { primary: false, purpose: ChatThreadPurpose.SideChat }
                })
            )
        }
    })
    afterAll(async () => {
        await app?.close()
        for (const name of ['jwt', 'basic', 'oidc', 'api-key', 'client-secret'])
            for (const authenticator of authenticators) authenticator.unuse(name)
    })
    const request = (id: string, method: string, body?: object, token = 'cs-x-visitor-a') =>
        fetch(origin + '/api/ai/threads/' + id, {
            method,
            headers: {
                authorization: 'Bearer ' + token,
                'Content-Type': 'application/json',
                'organization-id': 'org',
                'x-scope-level': 'organization'
            },
            ...(body ? { body: JSON.stringify(body) } : {})
        })
    const prompt = { assistant_id: assistantId, input: { input: 'Hello' } }
    it.each([SecretTokenBindingType.PUBLIC, SecretTokenBindingType.PUBLIC_XPERT])(
        'streams replies as the same visitor for %s',
        async (binding) => {
            const actor = identities.get('cs-x-visitor-a')
            actor.clientSecretBindingType = binding
            const response = await request('own/runs/stream', 'POST', prompt)
            expect(response.status).toBe(201)
            expect(response.headers.get('Content-Location')).toBe('/api/ai/threads/own/runs/run-1')
            expect(response.headers.get('Content-Type')).toContain('text/event-stream')
            const body = await response.text()
            expect(body).toContain('Hello from the assistant')
            expect(body).toContain('event: complete')
            expect(run).toHaveBeenCalledWith(expect.objectContaining({ threadId: 'own', runCreate: prompt }), {
                ...actor,
                clientSecretBindingType: SecretTokenBindingType.PUBLIC
            })
            expect(actor.clientSecretBindingType).toBe(binding)
        }
    )
    it('rejects a project visitor before starting a chat run', async () => {
        identities.set('cs-x-project', {
            ...identities.get('cs-x-visitor-a'),
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            resourceScope: { kind: 'project', projectId: 'existing-project' }
        })
        expect((await request('own/runs/stream', 'POST', prompt, 'cs-x-project')).status).toBe(403)
        expect(run).not.toHaveBeenCalled()
    })
    it.each([SecretTokenBindingType.PUBLIC, SecretTokenBindingType.PUBLIC_XPERT])(
        'creates and manages only the current visitor side chat (%s)',
        async (binding) => {
            identities.get('cs-x-visitor-a').clientSecretBindingType = binding
            const response = await request('own/copy', 'POST', forkInput)
            expect(response.status).toBe(201)
            expect(rows.get('new-side-chat')).toMatchObject({
                conversationId: rows.get('own').conversationId,
                createdById: 'visitor-a'
            })
            expect((await request('new-side-chat', 'PATCH', { metadata: { title: 'Side chat' } })).status).toBe(200)
            for (const archived of [true, false])
                expect((await request('new-side-chat', 'PATCH', { metadata: { archived } })).status).toBe(200)
            expect((await request('new-side-chat', 'DELETE')).status).toBe(202)
            expect(rows.has('new-side-chat')).toBe(false)
            expect(rows.has('own')).toBe(true)
        }
    )
    it.each([
        'other-visitor',
        'administrator',
        'project',
        'group',
        'other-assistant',
        'draft',
        'unbound',
        'foreign-tenant',
        'foreign-org'
    ])('rejects creation and mutation of %s resources before any write', async (name) => {
        expect([403, 404]).toContain((await request(name + '/copy', 'POST', forkInput)).status)
        expect([403, 404]).toContain((await request(name + '-side', 'PATCH', { metadata: { title: 'No' } })).status)
        expect([403, 404]).toContain((await request(name + '-side', 'DELETE')).status)
        expect(copy).not.toHaveBeenCalled()
        expect(rename).not.toHaveBeenCalled()
        expect(remove).not.toHaveBeenCalled()
    })
    it('rejects another visitor even after the first visitor creates the side chat', async () => {
        expect((await request('own/copy', 'POST', forkInput)).status).toBe(201)
        expect((await request('new-side-chat/copy', 'POST', forkInput, 'cs-x-visitor-b')).status).toBe(403)
        expect(
            (await request('new-side-chat', 'PATCH', { metadata: { archived: true } }, 'cs-x-visitor-b')).status
        ).toBe(403)
        expect((await request('new-side-chat', 'DELETE', undefined, 'cs-x-visitor-b')).status).toBe(403)
    })
    it.each([
        {},
        { beforeMessageId: 'private-message', requestId: 'edit' },
        { ...forkInput, metadata: { primary: true } }
    ])('does not open legacy copying, edit branches or caller-supplied metadata to visitors: %j', async (body) => {
        expect((await request('own/copy', 'POST', body)).status).toBe(403)
        expect(copy).not.toHaveBeenCalled()
    })
    it('does not allow a visitor to rename or delete the primary thread', async () => {
        expect((await request('own', 'PATCH', { metadata: { title: 'No' } })).status).toBe(403)
        expect((await request('own', 'DELETE')).status).toBe(403)
        expect(rename).not.toHaveBeenCalled()
        expect(remove).not.toHaveBeenCalled()
    })
    it.each([{ tenantId: 'other' }, { organizationId: 'other' }, { conversationId: 'other' }, { threadId: 'other' }])(
        'rejects mismatched persisted thread scope %j',
        async (change) => {
            Object.assign(rows.get('own-side'), change)
            expect((await request('own-side', 'PATCH', { metadata: { title: 'No' } })).status).toBe(403)
            expect((await request('own-side', 'DELETE')).status).toBe(403)
            expect(rename).not.toHaveBeenCalled()
            expect(remove).not.toHaveBeenCalled()
        }
    )
    it('rejects foreign-owned and non-side branches even within the visitor conversation', async () => {
        const thread = rows.get('own-side')
        thread.createdById = 'visitor-b'
        expect((await request('own-side', 'DELETE')).status).toBe(403)
        thread.createdById = 'visitor-a'
        thread.metadata = { primary: false }
        expect((await request('own-side', 'PATCH', { metadata: { title: 'No' } })).status).toBe(403)
        expect(remove).not.toHaveBeenCalled()
        expect(rename).not.toHaveBeenCalled()
    })
    it('validates fork requests and rejects invalid credentials', async () => {
        expect((await request('own/copy', 'POST', { mode: 'latest-sealed-reply' })).status).toBe(400)
        expect((await request('own/copy', 'POST', forkInput, 'cs-x-invalid')).status).toBe(401)
    })
    it.each([SecretTokenBindingType.API_KEY, SecretTokenBindingType.USER_XPERT])(
        'retains legacy copy semantics for %s without expanding binding admission rules',
        async (binding) => {
            identities.set('cs-x-legacy', {
                id: 'visitor-a',
                tenantId: 'tenant',
                type: UserType.USER,
                isActive: true,
                principalType: 'client_secret',
                clientSecretBindingType: binding,
                requestedOrganizationId: 'org',
                resourceScope: { kind: 'assistant', xpertId: assistantId },
                roleId: 'reader',
                role: {
                    id: 'reader',
                    name: 'Reader',
                    rolePermissions: [
                        {
                            roleId: 'reader',
                            role: { name: 'Reader' },
                            tenantId: 'tenant',
                            enabled: true,
                            permission: AIPermissionsEnum.CHAT_VIEW
                        }
                    ]
                }
            })
            expect((await request('own/copy', 'POST', {}, 'cs-x-legacy')).status).toBe(201)
            expect(
                (await request('own', 'PATCH', { metadata: { title: 'Existing behavior' } }, 'cs-x-legacy')).status
            ).toBe(200)
            if (binding === SecretTokenBindingType.USER_XPERT) {
                grant.mockRejectedValueOnce(new ForbiddenException())
                expect((await request('own/copy', 'POST', {}, 'cs-x-legacy')).status).toBe(403)
            } else expect(grant).not.toHaveBeenCalled()
        }
    )
})
