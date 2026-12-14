import { INestApplication, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { PublicSessionModule } from '../authorization/public-session/public-session.module'
import { SecretTokenService, SecretTokenModule, UserModule, UserService, RedisModule } from '@xpert-ai/server-core'
import {
    PublicSessionRateLimitExceeded,
    PublicSessionRateLimitService
} from '../authorization/public-session/public-session-rate-limit.service'
import { ProjectSessionController } from './project-session.controller'
import { XpertProjectAccessService } from './services/project-access.service'

describe('Public project session HTTP boundary', () => {
    const projectId = '00000000-0000-4000-8000-000000000002'
    const findPublicProject = jest.fn()
    const ensureCommunicationUser = jest.fn()
    const createHashed = jest.fn()
    const limits = { assertIpAllowed: jest.fn(), assertResourceAllowed: jest.fn() }
    let app: INestApplication
    let base: string

    beforeAll(async () => {
        @Module({
            providers: [{ provide: UserService, useValue: { ensureCommunicationUser } }],
            exports: [UserService]
        })
        class TestUsers {}
        @Module({
            providers: [{ provide: SecretTokenService, useValue: { createHashed } }],
            exports: [SecretTokenService]
        })
        class TestTokens {}
        @Module({})
        class TestRedis {}
        const module = await Test.createTestingModule({
            imports: [PublicSessionModule],
            controllers: [ProjectSessionController],
            providers: [{ provide: XpertProjectAccessService, useValue: { findPublicProject } }]
        })
            .overrideModule(UserModule)
            .useModule(TestUsers)
            .overrideModule(SecretTokenModule)
            .useModule(TestTokens)
            .overrideModule(RedisModule)
            .useModule(TestRedis)
            .overrideProvider(PublicSessionRateLimitService)
            .useValue(limits)
            .compile()
        app = module.createNestApplication()
        await app.listen(0, '127.0.0.1')
        base = await app.getUrl()
    })
    afterAll(async () => {
        await app.close()
    })
    beforeEach(() => {
        jest.clearAllMocks()
        findPublicProject.mockResolvedValue({
            tenantId: 'tenant',
            organizationId: 'org',
            projectId,
            ownerId: 'owner'
        })
        ensureCommunicationUser.mockResolvedValue({ id: 'visitor', tenantId: 'tenant', type: UserType.COMMUNICATION })
    })
    const open = (body: object = {}, key = projectId) =>
        fetch(base + '/' + key + '/session', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })

    it('scopes a ten-minute secret to the project ID with no business data in the response', async () => {
        const start = Date.now()
        const response = await open()
        expect(response.status).toBe(201)
        expect(response.headers.get('cache-control')).toBe('no-store')
        const data = await response.json()
        expect(data).toEqual({
            client_secret: expect.stringMatching(/^cs-x-[0-9a-f]{64}$/),
            expires_at: expect.any(String)
        })
        expect(findPublicProject).toHaveBeenCalledWith(projectId)
        expect(limits.assertIpAllowed).toHaveBeenCalledWith(expect.any(String), 'project')
        expect(limits.assertResourceAllowed).toHaveBeenCalledWith('project', 'tenant', projectId)
        expect(ensureCommunicationUser).toHaveBeenCalledWith({
            tenantId: 'tenant',
            thirdPartyId: 'public-project:' + projectId,
            username: 'public-project-' + projectId
        })
        expect(createHashed).toHaveBeenCalledWith({
            token: data.client_secret,
            validUntil: new Date(data.expires_at),
            createdById: 'visitor',
            entityId: projectId,
            tenantId: 'tenant',
            organizationId: 'org',
            type: SecretTokenBindingType.PUBLIC
        })
        const issuedAt = Date.parse(data.expires_at) - 600000
        expect(issuedAt).toBeGreaterThanOrEqual(start)
        expect(issuedAt).toBeLessThanOrEqual(Date.now())
    })
    it.each([
        { projectId },
        { kind: 'assistant' },
        { expires_after: 3600 },
        { organizationId: 'different' },
        { type: 'public_xpert' },
        { viewKey: 'files' },
        { conversationId: 'private' },
        { draft: true },
        { permissions: ['manage'] }
    ])('rejects caller scope #%# before resolving a project', async (body) => {
        expect((await open(body)).status).toBe(400)
        expect(findPublicProject).not.toHaveBeenCalled()
        expect(createHashed).not.toHaveBeenCalled()
    })
    it('never creates an actor for an invalid or private project', async () => {
        expect((await open({}, 'invalid')).status).toBe(400)
        findPublicProject.mockResolvedValueOnce(null)
        expect((await open()).status).toBe(404)
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(createHashed).not.toHaveBeenCalled()
    })
    it.each([
        { projectId: 'other', tenantId: 'tenant', organizationId: 'org' },
        { projectId, tenantId: '', organizationId: 'org' },
        { projectId, tenantId: 'tenant', organizationId: null }
    ])('rejects inconsistent resource scope before creating a visitor %#', async (project) => {
        findPublicProject.mockResolvedValueOnce(project)
        const response = await open()
        expect(response.status).toBe(404)
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(limits.assertResourceAllowed).not.toHaveBeenCalled()
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(createHashed).not.toHaveBeenCalled()
    })
    it.each([{ type: UserType.USER }, { tenantId: 'another' }, { id: '' }, { isActive: false }])(
        'does not issue credentials for an invalid communication user %#',
        async (invalid) => {
            ensureCommunicationUser.mockResolvedValueOnce({
                id: 'visitor',
                tenantId: 'tenant',
                type: UserType.COMMUNICATION,
                ...invalid
            })
            expect((await open()).status).toBe(403)
            expect(createHashed).not.toHaveBeenCalled()
        }
    )
    it('rechecks publication on renewal without accepting roles or a previous credential', async () => {
        const response = await open()
        expect(response.status).toBe(201)
        findPublicProject.mockResolvedValueOnce(null)
        const next = await fetch(base + '/' + projectId + '/session', {
            method: 'POST',
            headers: {
                Authorization: 'Bearer ' + (await response.json()).client_secret,
                'tenant-id': 'another',
                'organization-id': 'another'
            }
        })
        expect(next.status).toBe(404)
        expect(createHashed).toHaveBeenCalledTimes(1)
    })
    it.each(['ip', 'resource'])('reports the %s limit before creating credentials', async (key) => {
        const counter = key === 'ip' ? limits.assertIpAllowed : limits.assertResourceAllowed
        counter.mockRejectedValueOnce(new PublicSessionRateLimitExceeded(15))
        const response = await open()
        expect(response.status).toBe(429)
        expect(response.headers.get('retry-after')).toBe('15')
        expect(response.headers.get('cache-control')).toBe('no-store')
        if (key === 'ip') expect(findPublicProject).not.toHaveBeenCalled()
        expect(ensureCommunicationUser).not.toHaveBeenCalled()
        expect(createHashed).not.toHaveBeenCalled()
    })
})
