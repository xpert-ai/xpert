jest.mock('../../xpert-project/guards/project-feature.guard', () => ({
    XpertProjectFeatureGuard: class XpertProjectFeatureGuard {}
}))
jest.mock('../xpert.service', () => ({ XpertService: class XpertService {} }))
jest.mock('../../xpert-project/services/project-access.service', () => ({
    XpertProjectAccessService: class XpertProjectAccessService {}
}))
jest.mock('@xpert-ai/server-core', () => ({
    ...jest.requireActual('../../../../server/src/shared/decorators/public.decorator'),
    UserService: class UserService {},
    SecretTokenService: class SecretTokenService {},
    REDIS_CLIENT: 'REDIS_CLIENT'
}))

import { Controller, Get, INestApplication, NotFoundException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { AIPermissionsEnum, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { PublicSessionService } from '../../authorization/public-session/public-session.service'
import { SecretTokenService, UserService } from '@xpert-ai/server-core'
import type { NextFunction, Request, Response } from 'express'
import passport from 'passport'
import { Strategy } from 'passport-strategy'
import { AuthGuard } from '../../../../server/src/shared/guards/auth.guard'
import { EndpointPermissionInterceptor } from '../../../../server/src/shared/guards/endpoint-permission.interceptor'
import { Permissions } from '../../../../server/src/shared/decorators/permissions'
import { XpertService } from '../xpert.service'
import { XpertProjectFeatureGuard } from '../../xpert-project/guards/project-feature.guard'
import { ChatAppController } from './chat-app.controller'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import {
    PublicSessionRateLimitExceeded,
    PublicSessionRateLimitService
} from '../../authorization/public-session/public-session-rate-limit.service'
import { SecretTokenService as CredentialStore } from '../../../../server/src/secret-token/secret-token.service'
import { createHash } from 'node:crypto'
import { ServiceUnavailableException } from '@nestjs/common'

@Controller('management')
@Permissions(AIPermissionsEnum.XPERT_EDIT)
class ManagementFixture {
    @Get('draft') read() {
        return { draft: 'private' }
    }
}

describe('public ChatKit bootstrap HTTP boundary', () => {
    let app: INestApplication
    let origin: string
    const published = {
        id: 'assistant',
        slug: 'studio',
        name: 'Studio',
        organizationId: 'org',
        tenantId: 'tenant',
        active: true,
        publishAt: new Date(),
        app: { enabled: true, public: true },
        features: { opener: { enabled: true, message: 'Hello', questions: ['Start'] } },
        draft: { private: 'draft' },
        graph: { private: 'graph' },
        options: { private: 'options' },
        user: { id: 'owner', password: 'private' },
        createdBy: { id: 'owner' },
        projects: [{ id: 'existing-project' }],
        conversations: [{ id: 'existing-conversation' }]
    }
    const xperts = { findBySlug: jest.fn(), findPublicChatAppXpert: jest.fn() }
    const feature = { isEnabled: jest.fn() }
    const projects = { findPublicAssistantProject: jest.fn() }
    const users = { ensureCommunicationUser: jest.fn() }
    const tokens = new CredentialStore({} as never)
    const persist = jest.spyOn(tokens, 'create').mockResolvedValue({} as never)
    const limits = { assertIpAllowed: jest.fn(), assertResourceAllowed: jest.fn() }

    beforeAll(async () => {
        passport.use(
            'jwt',
            new (class extends Strategy {
                authenticate(request: Request) {
                    if (request.headers.authorization !== 'Bearer account') return this.fail(401)
                    this.success({
                        id: 'account',
                        tenantId: 'tenant',
                        roleId: 'role',
                        role: { id: 'role', rolePermissions: [] }
                    })
                }
            })()
        )
        passport.use(
            'basic',
            new (class extends Strategy {
                authenticate() {
                    this.fail(401)
                }
            })()
        )
        const module = await Test.createTestingModule({
            controllers: [ChatAppController, ManagementFixture],
            providers: [
                PublicSessionService,
                { provide: XpertProjectFeatureGuard, useValue: feature },
                { provide: XpertService, useValue: xperts },
                { provide: XpertProjectAccessService, useValue: projects },
                { provide: UserService, useValue: users },
                { provide: SecretTokenService, useValue: tokens },
                { provide: PublicSessionRateLimitService, useValue: limits }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        app.use((request: Request, _response: Response, next: NextFunction) => {
            request.cookies = Object.fromEntries(
                (request.headers.cookie ?? '')
                    .split(';')
                    .filter(Boolean)
                    .map((cookie) => {
                        const [key, ...value] = cookie.trim().split('=')
                        return [key, value.join('=')]
                    })
            )
            next()
        })
        app.useGlobalGuards(new AuthGuard(module.get(Reflector)))
        app.useGlobalInterceptors(new EndpointPermissionInterceptor(module.get(Reflector)))
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => {
        jest.clearAllMocks()
        feature.isEnabled.mockResolvedValue(true)
        limits.assertIpAllowed.mockResolvedValue(undefined)
        limits.assertResourceAllowed.mockResolvedValue(undefined)
        xperts.findBySlug.mockResolvedValue(published)
        xperts.findPublicChatAppXpert.mockResolvedValue(published)
        users.ensureCommunicationUser.mockImplementation(async ({ thirdPartyId }: { thirdPartyId: string }) => ({
            id: thirdPartyId,
            tenantId: 'tenant',
            type: UserType.COMMUNICATION
        }))
    })
    afterAll(async () => {
        await app?.close()
        passport.unuse('jwt')
        passport.unuse('basic')
    })

    const session = (body: unknown = {}, cookie?: string) =>
        fetch(`${origin}/studio/chatkit-session`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
            body: JSON.stringify(body)
        })

    it('requires member authentication at the bare URL and never issues anonymous chat for a read-only Assistant', async () => {
        const readOnly = { ...published, app: { ...published.app, publicWorkbenchOnly: true } }
        xperts.findBySlug.mockResolvedValue(readOnly)
        xperts.findPublicChatAppXpert.mockResolvedValue(readOnly)
        expect((await fetch(`${origin}/studio/app`)).status).toBe(401)
        const member = await fetch(`${origin}/studio/app`, { headers: { authorization: 'Bearer account' } })
        expect(member.status).toBe(200)
        expect((await member.json()).app).toMatchObject({ publicWorkbenchOnly: true })
        expect((await session({ publicWorkbenchOnly: false })).status).toBe(403)
        expect(persist).not.toHaveBeenCalled()
        expect(users.ensureCommunicationUser).not.toHaveBeenCalled()
    })

    const projectSession = () =>
        fetch(`${origin}/studio/chatkit-session/p/517cd74b-897b-479e-97ee-351f0d5da596`, { method: 'POST' })

    it.each([
        [429, new PublicSessionRateLimitExceeded(42)],
        [503, new ServiceUnavailableException()]
    ] as const)('checks the IP limit before any project lookup on %i', async (status, error) => {
        limits.assertIpAllowed.mockRejectedValueOnce(error)
        projects.findPublicAssistantProject.mockResolvedValue({ id: 'project', name: 'Demo' })
        const response = await projectSession()
        expect(response.status).toBe(status)
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(xperts.findBySlug).not.toHaveBeenCalled()
        expect(projects.findPublicAssistantProject).not.toHaveBeenCalled()
        expect(feature.isEnabled).not.toHaveBeenCalled()
        expect(users.ensureCommunicationUser).not.toHaveBeenCalled()
        expect(persist).not.toHaveBeenCalled()
    })

    it('charges the IP limit for a refused project without issuing a credential', async () => {
        projects.findPublicAssistantProject.mockResolvedValueOnce(null)
        expect((await projectSession()).status).toBe(403)
        expect(limits.assertIpAllowed).toHaveBeenCalledTimes(1)
        expect(limits.assertResourceAllowed).not.toHaveBeenCalled()
        expect(persist).not.toHaveBeenCalled()
    })

    it('issues only a project-bound read credential after verifying the public project again', async () => {
        const id = '517cd74b-897b-479e-97ee-351f0d5da596'
        xperts.findBySlug.mockResolvedValue({ ...published, app: { ...published.app, publicWorkbenchOnly: true } })
        projects.findPublicAssistantProject.mockResolvedValue({ id, name: 'Demo' })
        const page = await fetch(`${origin}/studio/app/p/${id}`)
        expect(page.status).toBe(200)
        expect(await page.json()).not.toHaveProperty('features')
        const issue = () =>
            fetch(`${origin}/studio/chatkit-session/p/${id}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ projectId: 'other', readOnly: false, expires_after: 3600 })
            })
        const issued = await issue()
        expect(issued.status).toBe(201)
        expect(await issued.json()).toMatchObject({
            publicProjectId: id,
            readOnly: true,
            expires_after: 600,
            assistantId: 'assistant',
            organizationId: 'org'
        })
        expect(issued.headers.get('cache-control')).toBe('no-store')
        expect(persist).toHaveBeenCalledWith(
            expect.objectContaining({
                entityId: 'assistant',
                organizationId: 'org',
                tenantId: 'tenant',
                type: SecretTokenBindingType.PUBLIC_WORKBENCH,
                grantSource: { kind: 'project', projectId: id }
            })
        )
        expect(limits.assertResourceAllowed).toHaveBeenCalledWith('assistant', 'tenant', 'assistant')
        projects.findPublicAssistantProject.mockResolvedValueOnce(null)
        expect((await issue()).status).toBe(403)
        feature.isEnabled.mockResolvedValueOnce(false)
        expect((await issue()).status).toBe(403)
        expect(persist).toHaveBeenCalledTimes(1)
    })

    it('returns just the linked public project identity and rechecks access on reload', async () => {
        const id = '517cd74b-897b-479e-97ee-351f0d5da596'
        const url = `${origin}/studio/app/p/${id}`
        projects.findPublicAssistantProject.mockResolvedValueOnce({ id, name: 'Showcase', settings: { private: true } })
        const page = await fetch(url)
        expect(page.status).toBe(200)
        expect((await page.json()).publicProject).toEqual({ id, name: 'Showcase' })
        expect(projects.findPublicAssistantProject).toHaveBeenCalledWith(id, published)
        projects.findPublicAssistantProject.mockResolvedValueOnce(null)
        expect((await fetch(url, { headers: { authorization: 'Bearer account' } })).status).toBe(403)
    })

    it('does not disclose a disabled organization project, even with an unrelated account header', async () => {
        feature.isEnabled.mockResolvedValueOnce(false)
        const id = '517cd74b-897b-479e-97ee-351f0d5da596'
        projects.findPublicAssistantProject.mockResolvedValue({ id, name: 'Must not be sent' })
        const page = await fetch(`${origin}/studio/app/p/${id}`, { headers: { 'organization-id': 'other' } })
        expect(page.status).toBe(403)
        expect(feature.isEnabled).toHaveBeenCalledWith({ tenantId: 'tenant', organizationId: 'org' })
        expect(projects.findPublicAssistantProject).not.toHaveBeenCalled()
    })

    it('never falls back to an account for a malformed project or private assistant', async () => {
        expect((await fetch(`${origin}/studio/app/p/not-a-project`)).status).toBe(403)
        xperts.findBySlug.mockResolvedValue({ ...published, app: { enabled: true, public: false } })
        const response = await fetch(`${origin}/studio/app/p/517cd74b-897b-479e-97ee-351f0d5da596`, {
            headers: { authorization: 'Bearer account' }
        })
        expect(response.status).toBe(403)
        expect(projects.findPublicAssistantProject).not.toHaveBeenCalled()
    })

    it.each([undefined, 'Bearer stale-token', 'Bearer account'])(
        'loads the public app without authoring grants (%s)',
        async (authorization) => {
            const response = await fetch(`${origin}/studio/app`, { headers: authorization ? { authorization } : {} })
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({
                id: 'assistant',
                slug: 'studio',
                name: 'Studio',
                organizationId: 'org',
                app: { enabled: true, public: true },
                features: published.features
            })
            expect(users.ensureCommunicationUser).not.toHaveBeenCalled()
            expect(persist).not.toHaveBeenCalled()
        }
    )

    it('requires an account only when the chat app is not public', async () => {
        xperts.findBySlug.mockResolvedValue({ ...published, app: { enabled: true, public: false } })
        expect((await fetch(`${origin}/studio/app`)).status).toBe(401)
        expect((await fetch(`${origin}/studio/app`, { headers: { authorization: 'Bearer account' } })).status).toBe(200)
    })

    it.each([
        [null, 404],
        [{ ...published, active: false }, 404],
        [{ ...published, app: { enabled: false, public: true } }, 403]
    ])('rejects unavailable app metadata (%s)', async (value, status) => {
        xperts.findBySlug.mockResolvedValue(value)
        expect((await fetch(`${origin}/studio/app`)).status).toBe(status)
    })

    it('keeps existing projects, conversations, credentials and authoring drafts out of the bootstrap response', async () => {
        const response = await fetch(
            `${origin}/studio/app?projectId=existing-project&conversationId=existing-conversation&draft=true`
        )
        const body = await response.json()
        for (const field of [
            'projects',
            'conversations',
            'draft',
            'graph',
            'options',
            'user',
            'createdBy',
            'workspace'
        ]) {
            expect(body).not.toHaveProperty(field)
        }
    })

    it('issues only an Assistant-bound anonymous session even when a client supplies private scope references', async () => {
        const response = await session({
            projectId: 'existing-project',
            conversationId: 'existing-conversation',
            createdById: 'owner',
            tenantId: 'other',
            organizationId: 'other',
            draft: true,
            expires_after: 7200
        })
        expect(response.status).toBe(201)
        const body = await response.json()
        expect(body).toMatchObject({
            xpertId: 'assistant',
            assistantId: 'assistant',
            organizationId: 'org',
            expires_after: 3600
        })
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(response.headers.get('set-cookie')).toMatch(/anonymous\.id=.*HttpOnly/)
        expect(persist).toHaveBeenCalledWith({
            entityId: 'assistant',
            type: SecretTokenBindingType.PUBLIC_XPERT,
            tenantId: 'tenant',
            organizationId: 'org',
            createdById: expect.stringMatching(/^public-xpert:assistant:anonymous:/),
            token: `sha256:${createHash('sha256').update(body.client_secret).digest('hex')}`,
            validUntil: expect.any(Date)
        })
        expect(xperts.findPublicChatAppXpert).toHaveBeenCalledWith('studio')
        expect(limits.assertResourceAllowed).toHaveBeenCalledWith('assistant', 'tenant', 'assistant')
        expect(persist.mock.calls[0][0].token).not.toBe(body.client_secret)
    })

    it('rejects a non-visitor account before issuing an Assistant credential', async () => {
        users.ensureCommunicationUser.mockResolvedValueOnce({ id: 'account', tenantId: 'tenant', type: UserType.USER })
        expect((await session()).status).toBe(403)
        expect(persist).not.toHaveBeenCalled()
    })
    it.each([
        [0, 600],
        [0.1, 600],
        ['120', 120],
        ['invalid', 600]
    ])('bounds the visitor lifetime for %p', async (input, expected) => {
        const response = await session({
            expires_after: input,
            kind: 'project',
            resourceScope: { kind: 'project', projectId: 'private' }
        })
        expect(response.status).toBe(201)
        expect(await response.json()).toMatchObject({ expires_after: expected, assistantId: 'assistant' })
        expect(persist).toHaveBeenCalledWith(
            expect.objectContaining({ type: SecretTokenBindingType.PUBLIC_XPERT, entityId: 'assistant' })
        )
    })

    it('reuses a visitor cookie but isolates different visitors from the owner and each other', async () => {
        await session({}, 'anonymous.id=visitor-a')
        await session({}, 'anonymous.id=visitor-a')
        await session({}, 'anonymous.id=visitor-b')
        const actors = persist.mock.calls.map(([token]) => token.createdById)
        expect(actors[0]).toBe(actors[1])
        expect(actors[0]).not.toBe(actors[2])
        expect(actors).not.toContain('owner')
    })

    it('rechecks public availability before minting or renewing a session', async () => {
        xperts.findPublicChatAppXpert.mockRejectedValue(new NotFoundException())
        const response = await session({ currentClientSecret: 'previous-public-session' }, 'anonymous.id=visitor-a')
        expect(response.status).toBe(404)
        expect(users.ensureCommunicationUser).not.toHaveBeenCalled()
        expect(persist).not.toHaveBeenCalled()
        expect(response.headers.get('set-cookie')).toBeNull()
    })

    it.each(['ip', 'assistant'])(
        'returns 429 before creating visitors or tokens when the %s limit is reached',
        async (scope) => {
            const limiter = scope === 'ip' ? limits.assertIpAllowed : limits.assertResourceAllowed
            limiter.mockRejectedValue(new PublicSessionRateLimitExceeded(42))
            const response = await session()
            expect(response.status).toBe(429)
            expect(response.headers.get('retry-after')).toBe('42')
            expect(response.headers.get('cache-control')).toBe('no-store')
            expect(response.headers.get('set-cookie')).toBeNull()
            expect(users.ensureCommunicationUser).not.toHaveBeenCalled()
            expect(persist).not.toHaveBeenCalled()
            if (scope === 'ip') expect(xperts.findPublicChatAppXpert).not.toHaveBeenCalled()
        }
    )

    it('fails closed without creating visitors or tokens when shared rate enforcement is unavailable', async () => {
        limits.assertIpAllowed.mockRejectedValue(new ServiceUnavailableException())
        const response = await session()
        expect(response.status).toBe(503)
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(users.ensureCommunicationUser).not.toHaveBeenCalled()
        expect(persist).not.toHaveBeenCalled()
    })

    it('uses the same Assistant bucket for slug and UUID requests and ignores untrusted IP headers', async () => {
        await session()
        const ip = limits.assertIpAllowed.mock.calls[0][0]
        await fetch(`${origin}/11111111-1111-4111-8111-111111111111/chatkit-session`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.200' },
            body: '{}'
        })
        expect(limits.assertIpAllowed).toHaveBeenNthCalledWith(2, ip, 'assistant')
        expect(limits.assertResourceAllowed).toHaveBeenNthCalledWith(2, 'assistant', 'tenant', 'assistant')
    })

    it('preserves authoring permissions on management endpoints', async () => {
        expect((await fetch(`${origin}/management/draft`)).status).toBe(401)
        expect(
            (await fetch(`${origin}/management/draft`, { headers: { authorization: 'Bearer account' } })).status
        ).toBe(403)
    })
})
