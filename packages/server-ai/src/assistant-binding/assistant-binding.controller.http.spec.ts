jest.mock('../../../server/src/auth/auth.service', () => ({ AuthService: class AuthService {} }))

import { ForbiddenException, INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import {
    AIPermissionsEnum,
    AssistantBindingScope,
    AssistantCode,
    IUser,
    PermissionsEnum,
    XpertTypeEnum
} from '@xpert-ai/contracts'
import { sign } from 'jsonwebtoken'
import { DataSource, DeepPartial } from 'typeorm'
import { RequestContextMiddleware } from '@xpert-ai/plugin-sdk'
import { AuthService } from '../../../server/src/auth/auth.service'
import { JwtStrategy } from '../../../server/src/auth/strategies/jwt.strategy'
import { BasicStrategy } from '../../../server/src/auth/strategies/basic.strategy'
import { RequestContextMiddleware as LegacyContextMiddleware } from '../../../server/src/core/context/request-context.middleware'
import { AuthGuard } from '../../../server/src/shared/guards/auth.guard'
import { EndpointPermissionInterceptor } from '../../../server/src/shared/guards/endpoint-permission.interceptor'
import { PublishedXpertAccessService } from '../xpert/published-xpert-access.service'
import { Xpert } from '../xpert/xpert.entity'
import { AssistantBinding } from './assistant-binding.entity'
import { AssistantBindingUserPreference } from './assistant-binding-user-preference.entity'
import { AssistantBindingController } from './assistant-binding.controller'
import { AssistantBindingService } from './assistant-binding.service'

const secret = 'assistant-binding-http-test-secret'
const personal = AssistantBindingScope.USER
const code = AssistantCode.BOSI
const systemCode = AssistantCode.CHAT_COMMON

describe('personal Assistant bindings through default authentication and endpoint permissions', () => {
    let app: INestApplication
    let origin: string
    let grants: string[]
    const authenticatedUser = jest.fn()
    const binding = {
        find: jest.fn(),
        findOne: jest.fn(),
        create: jest.fn((value: DeepPartial<AssistantBinding>) => Object.assign(new AssistantBinding(), value)),
        save: jest.fn(async (value: AssistantBinding) => Object.assign(value, { id: value.id ?? 'binding' })),
        delete: jest.fn(async () => ({ affected: 1 }))
    }
    const preference = {
        findOne: jest.fn(),
        create: jest.fn((value: DeepPartial<AssistantBindingUserPreference>) =>
            Object.assign(new AssistantBindingUserPreference(), value)
        ),
        save: jest.fn(async (value: AssistantBindingUserPreference) => value)
    }
    const xperts = { findOne: jest.fn() }
    const access = { getAccessiblePublishedXpert: jest.fn() }
    const jwt = (id = 'chat-user') => sign({ id, permissions: grants }, secret, { expiresIn: '1h' })
    const request = (path: string, method = 'GET', body?: object, token: string | null = jwt()) =>
        fetch(`${origin}/${path}`, {
            method,
            headers: {
                'Content-Type': 'application/json',
                'Organization-Id': 'org',
                ...(token ? { authorization: `Bearer ${token}` } : {})
            },
            ...(body ? { body: JSON.stringify(body) } : {})
        })
    const ownBinding = () =>
        Object.assign(new AssistantBinding(), {
            id: 'binding',
            code,
            scope: personal,
            assistantId: 'published',
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'chat-user'
        })

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [AssistantBindingController],
            providers: [
                AssistantBindingService,
                JwtStrategy,
                BasicStrategy,
                {
                    provide: AuthService,
                    useValue: { getAuthenticatedUser: authenticatedUser, validateUser: jest.fn() }
                },
                { provide: ConfigService, useValue: { get: () => secret } },
                { provide: getRepositoryToken(AssistantBinding), useValue: binding },
                { provide: getRepositoryToken(AssistantBindingUserPreference), useValue: preference },
                { provide: getRepositoryToken(Xpert), useValue: xperts },
                { provide: DataSource, useValue: { query: jest.fn(async () => []) } },
                { provide: PublishedXpertAccessService, useValue: access }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        for (const middleware of [new LegacyContextMiddleware(), new RequestContextMiddleware()]) {
            app.use(middleware.use.bind(middleware))
        }
        app.useGlobalGuards(new AuthGuard(module.get(Reflector)))
        app.useGlobalInterceptors(new EndpointPermissionInterceptor(module.get(Reflector)))
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })

    afterAll(() => app?.close())

    beforeEach(() => {
        jest.clearAllMocks()
        grants = [AIPermissionsEnum.CHAT_VIEW]
        authenticatedUser.mockImplementation(
            async (id: string) =>
                ({
                    id,
                    tenantId: 'tenant',
                    roleId: 'role',
                    role: {
                        id: 'role',
                        name: 'TEST_ROLE',
                        rolePermissions: grants.map((permission) => ({
                            tenantId: 'tenant',
                            roleId: 'role',
                            permission,
                            enabled: true
                        }))
                    }
                }) as IUser
        )
        binding.find.mockResolvedValue([])
        binding.findOne.mockResolvedValue(null)
        preference.findOne.mockResolvedValue(null)
        access.getAccessiblePublishedXpert.mockResolvedValue({
            id: 'published',
            type: XpertTypeEnum.Agent,
            latest: true
        })
        xperts.findOne.mockResolvedValue({ id: 'published', type: XpertTypeEnum.Agent, latest: true })
    })

    it.each([AssistantCode.BOSI, AssistantCode.CLAWXPERT])(
        'preserves the requested %s identity without exposing the bootstrap checkpoint',
        async (requestedCode) => {
            binding.findOne.mockImplementation(async () =>
                Object.assign(ownBinding(), {
                    desktopBootstrap: { phase: 'installing', draftId: 'private-draft' }
                })
            )
            const response = await request(`${requestedCode}?scope=user`)
            expect(response.status).toBe(200)
            const body = await response.json()
            expect(body).toMatchObject({ id: 'binding', code: requestedCode, assistantId: 'published' })
            expect(body).not.toHaveProperty('desktopBootstrap')
            expect(JSON.stringify(body)).not.toContain('private-draft')
        }
    )

    it('lets a chat user select, read, customize and remove their own binding without accepting owner overrides', async () => {
        const forged = { tenantId: 'other-tenant', organizationId: 'other-org', userId: 'other-user' }
        const saved = await request('', 'POST', { code, scope: personal, assistantId: 'published', ...forged })
        expect(saved.status).toBe(201)
        expect(await saved.json()).toMatchObject({
            assistantId: 'published',
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'chat-user'
        })
        expect(access.getAccessiblePublishedXpert).toHaveBeenCalledWith('published')
        binding.findOne.mockResolvedValue(ownBinding())
        expect((await request(`${code}?scope=user&userId=other-user`)).status).toBe(200)
        expect(binding.findOne).toHaveBeenLastCalledWith({
            where: {
                code,
                scope: personal,
                tenantId: 'tenant',
                organizationId: 'org',
                userId: 'chat-user'
            }
        })

        const preferences = await request(`${code}/preference`, 'POST', {
            scope: personal,
            soul: 'Respond concisely',
            ...forged
        })
        expect(preferences.status).toBe(201)
        expect(preference.save).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant',
                organizationId: 'org',
                userId: 'chat-user',
                assistantBindingId: 'binding',
                soul: 'Respond concisely'
            })
        )
        expect((await request(`${code}/preference`)).status).toBe(200)
        expect(preference.findOne).toHaveBeenLastCalledWith({
            where: {
                tenantId: 'tenant',
                organizationId: 'org',
                userId: 'chat-user',
                assistantBindingId: 'binding'
            }
        })

        expect((await request(`${code}?scope=user&userId=other-user`, 'DELETE')).status).toBe(200)
        expect(binding.delete).toHaveBeenCalledWith({
            code,
            scope: personal,
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'chat-user'
        })
    })

    it('scopes consecutive users to their own authenticated identity', async () => {
        for (const userId of ['user-a', 'user-b']) {
            expect((await request(`${code}?scope=user&userId=other-user`, 'GET', undefined, jwt(userId))).status).toBe(
                200
            )
            expect(binding.findOne).toHaveBeenLastCalledWith({
                where: {
                    code,
                    scope: personal,
                    tenantId: 'tenant',
                    organizationId: 'org',
                    userId
                }
            })
        }
    })

    it('rejects anonymous requests and observes revoked chat permission with the same token', async () => {
        expect((await request(`${code}?scope=user`, 'GET', undefined, null)).status).toBe(401)
        const token = jwt()
        grants = []
        expect((await request(`${code}?scope=user`, 'GET', undefined, token)).status).toBe(403)
        expect(binding.findOne).not.toHaveBeenCalled()
        grants = [AIPermissionsEnum.CHAT_VIEW]
        expect((await request(`${code}?scope=user`, 'GET', undefined, token)).status).toBe(200)
    })

    it.each([AssistantBindingScope.ORGANIZATION, AssistantBindingScope.TENANT])(
        'rejects chat-only reads, writes and deletes for %s bindings before persistence',
        async (scope) => {
            expect((await request(`${systemCode}?scope=${scope}`)).status).toBe(403)
            expect(
                (await request('', 'POST', { code: systemCode, scope, assistantId: 'published', enabled: true })).status
            ).toBe(403)
            expect((await request(`${systemCode}?scope=${scope}`, 'DELETE')).status).toBe(403)
            expect(binding.findOne).not.toHaveBeenCalled()
            expect(binding.save).not.toHaveBeenCalled()
            expect(binding.delete).not.toHaveBeenCalled()
            expect(xperts.findOne).not.toHaveBeenCalled()
        }
    )

    it('keeps management listing and effective binding details restricted and preserves the default organization scope', async () => {
        for (const path of ['', `effective/${systemCode}`, systemCode]) {
            expect((await request(path)).status).toBe(403)
        }
        expect((await request(systemCode, 'DELETE')).status).toBe(403)
        expect(binding.find).not.toHaveBeenCalled()
        expect(binding.findOne).not.toHaveBeenCalled()
        expect(binding.delete).not.toHaveBeenCalled()
    })

    it('rejects system assistant codes in personal scope and preferences outside personal scope', async () => {
        expect((await request(`${systemCode}?scope=user`)).status).toBe(400)
        expect(
            (await request('', 'POST', { code: systemCode, scope: personal, assistantId: 'published' })).status
        ).toBe(400)
        expect((await request(`${code}/preference?scope=organization`)).status).toBe(400)
        expect((await request(`${code}/preference`, 'POST', { scope: 'tenant', soul: 'override' })).status).toBe(400)
        expect(binding.findOne).not.toHaveBeenCalled()
        expect(binding.save).not.toHaveBeenCalled()
        expect(preference.save).not.toHaveBeenCalled()
    })

    it('retains the published Assistant access check when saving a personal selection', async () => {
        access.getAccessiblePublishedXpert.mockRejectedValueOnce(new ForbiddenException())
        expect((await request('', 'POST', { code, scope: personal, assistantId: 'inaccessible' })).status).toBe(403)
        expect(access.getAccessiblePublishedXpert).toHaveBeenCalledWith('inaccessible')
        expect(binding.save).not.toHaveBeenCalled()
        access.getAccessiblePublishedXpert.mockResolvedValueOnce({ type: XpertTypeEnum.Agent, latest: false })
        expect((await request('', 'POST', { code, scope: personal, assistantId: 'draft' })).status).toBe(400)
        expect(binding.save).not.toHaveBeenCalled()
    })

    it.each([
        [AssistantBindingScope.ORGANIZATION, PermissionsEnum.ALL_ORG_EDIT],
        [AssistantBindingScope.TENANT, PermissionsEnum.SUPER_ADMIN_EDIT]
    ])('retains both authoring and administrative requirements for %s writes', async (scope, permission) => {
        const body = { code: systemCode, scope, assistantId: 'published', enabled: true }
        grants = [AIPermissionsEnum.XPERT_EDIT]
        expect((await request('', 'POST', body)).status).toBe(403)
        expect(binding.save).not.toHaveBeenCalled()
        grants = [AIPermissionsEnum.CHAT_VIEW, permission]
        expect((await request('', 'POST', body)).status).toBe(403)
        expect(binding.save).not.toHaveBeenCalled()
        grants = [AIPermissionsEnum.XPERT_EDIT, permission]
        expect((await request('', 'POST', body)).status).toBe(201)
        expect(binding.save).toHaveBeenCalledTimes(1)
    })
})
