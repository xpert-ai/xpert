jest.mock('../../user/user.service', () => ({ UserService: class UserService {} }))
jest.mock('../../user/factory-reset/factory-reset.service', () => ({
	FactoryResetService: class FactoryResetService {}
}))

import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import { CACHE_MANAGER } from '@nestjs/cache-manager'
import { Test } from '@nestjs/testing'
import { RequestContext, RequestContextMiddleware } from '@xpert-ai/plugin-sdk'
import { IUser, UserType } from '@xpert-ai/contracts'
import { IncomingMessage } from 'node:http'
import { Strategy } from 'passport'
import { PassportStrategy } from '@nestjs/passport'
import { FindOneOptions } from 'typeorm'
import { Public } from '../../shared/decorators/public.decorator'
import { AuthGuard } from '../../shared/guards/auth.guard'
import { PermissionGuard } from '../../shared/guards/permission.guard'
import { Permissions } from '../../shared/decorators/permissions'
import { RequestContextMiddleware as LegacyRequestContextMiddleware } from '../../core/context/request-context.middleware'
import { ApiKeyOrClientSecretAuthGuard } from '../../shared/guards/api-key-or-client-secret.guard'
import { PersonalApiKeyController } from './personal-api-key.controller'
import { ApiKeyService } from '../api-key.service'
import { ApiKeyStrategy } from '../api-key.strategy'
import { ApiKey } from '../api-key.entity'
import { UseApiKeyHandler } from '../queries/handlers/api-key.use.handler'
import { UseApiKeyQuery } from '../queries/api-key.use.query'
import { UserController } from '../../user/user.controller'
import { FactoryResetService } from '../../user/factory-reset/factory-reset.service'
import { UserService } from '../../user/user.service'
import { ExecutionUserLoader } from '../../user/execution-identity/execution-user-loader'
import { hashPersonalApiKey } from './personal-api-key-token'

const owner: IUser = {
	id: 'owner',
	tenantId: 'tenant',
	type: UserType.USER,
	roleId: 'role',
	role: { id: 'role', name: 'TEST', rolePermissions: [] }
}
const token = `sk-user-${'a'.repeat(43)}`

@Controller('user')
class CurrentUserController extends UserController {}

@Controller('identity')
class IdentityController {
	@Get()
	me() {
		return {
			user: RequestContext.currentUser(),
			principal: RequestContext.currentApiPrincipal(),
			scope: RequestContext.getScope()
		}
	}

	@Public()
	@UseGuards(ApiKeyOrClientSecretAuthGuard)
	@Get('ai')
	ai() {
		return this.me()
	}

	@Get('protected')
	@Public()
	@UseGuards(ApiKeyOrClientSecretAuthGuard, PermissionGuard)
	@Permissions('personal-key-test-permission')
	protectedResource() {
		return this.me()
	}
}

/** Sentinel strategies check existing guard fallback ordering without depending on JWT signing configuration. */
class ExistingStrategy extends Strategy {
	constructor(private readonly family: string) {
		super()
	}
	authenticate(req: IncomingMessage) {
		if (req.headers.authorization === `${this.family} existing`) return this.success(owner)
		this.fail(401)
	}
}

describe('Personal API key HTTP authentication and validation', () => {
	let app: INestApplication
	let origin: string
	let keys: ApiKeyService
	let handler: UseApiKeyHandler
	const repository = {
		find: jest.fn(),
		findOne: jest.fn(),
		findAndCount: jest.fn(),
		count: jest.fn(),
		create: jest.fn(),
		save: jest.fn(),
		update: jest.fn(),
		delete: jest.fn(),
		softRemove: jest.fn(),
		recover: jest.fn()
	}
	const authorization = { execute: jest.fn() }
	const users = { findCurrentUser: jest.fn() }

	beforeAll(async () => {
		for (const [name, family] of [
			['jwt', 'Bearer'],
			['basic', 'Basic']
		]) {
			class RegisteredStrategy extends PassportStrategy(ExistingStrategy, name) {
				validate() {
					return owner
				}
			}
			new RegisteredStrategy(family)
		}
		const module = await Test.createTestingModule({
			controllers: [PersonalApiKeyController, IdentityController, CurrentUserController],
			providers: [
				ApiKeyStrategy,
				ApiKeyService,
				UseApiKeyHandler,
				{ provide: getRepositoryToken(ApiKey), useValue: repository },
				{ provide: UserService, useValue: users },
				{ provide: FactoryResetService, useValue: {} },
				{
					provide: ExecutionUserLoader,
					useValue: {
						load: async (id: string, tenantId: string) => ({ id, tenantId, type: UserType.COMMUNICATION })
					}
				},
				{ provide: QueryBus, useValue: { execute: (query: UseApiKeyQuery) => handler.execute(query) } },
				{ provide: CACHE_MANAGER, useValue: { get: async () => null, set: async () => undefined } },
				{ provide: CommandBus, useValue: authorization }
			]
		}).compile()
		keys = module.get(ApiKeyService)
		handler = module.get(UseApiKeyHandler)
		app = module.createNestApplication({ logger: false })
		app.setGlobalPrefix('api-key')
		const middleware = new RequestContextMiddleware()
		const legacyMiddleware = new LegacyRequestContextMiddleware()
		app.use(legacyMiddleware.use.bind(legacyMiddleware))
		app.use(middleware.use.bind(middleware))
		app.useGlobalGuards(new AuthGuard(app.get(Reflector)))
		await app.listen(0, '127.0.0.1')
		origin = (await app.getUrl()) + '/api-key'
	})
	afterAll(() => app?.close())
	beforeEach(() => {
		jest.restoreAllMocks()
		jest.resetAllMocks()
		users.findCurrentUser.mockResolvedValue(owner)
		const personalKey = Object.assign(new ApiKey(), {
			id: 'key',
			prefix: token.slice(0, 16),
			resourceScope: null,
			token: hashPersonalApiKey(token),

			userId: owner.id,
			tenantId: owner.tenantId,
			user: { ...owner }
		})
		repository.findOne.mockImplementation(async (options: FindOneOptions<ApiKey>) =>
			!Array.isArray(options.where) && options.where?.token === personalKey.token ? personalKey : null
		)
		repository.find.mockResolvedValue([])
		repository.findAndCount.mockResolvedValue([[], 0])
		repository.count.mockResolvedValue(0)
		repository.update.mockResolvedValue({ affected: 1 })
	})

	it.each(['authorization', 'x-api-key'])(
		'denies personal %s credentials on ordinary management APIs',
		async (header) => {
			const headers = {
				[header]: header === 'authorization' ? `Bearer ${token}` : token,
				'content-type': 'application/json'
			}
			for (const [method, path] of [
				['GET', '/identity'],
				['GET', '/personal'],
				['POST', '/personal'],
				['DELETE', '/personal/9becdf78-75b7-412f-8e25-190cc7e72bc3']
			]) {
				const response = await fetch(origin + path, {
					method,
					headers,
					...(method === 'POST' ? { body: JSON.stringify({ name: 'not allowed' }) } : {})
				})
				expect({ method, path, status: response.status }).toEqual({ method, path, status: 401 })
			}
			expect(repository.save).not.toHaveBeenCalled()
			expect(repository.update).not.toHaveBeenCalled()
		}
	)

	it.each(['authorization', 'x-api-key'])('uses the existing API-key user endpoint with %s', async (header) => {
		const response = await fetch(origin + '/user/me', {
			headers: { [header]: header === 'authorization' ? `Bearer ${token}` : token }
		})
		expect(response.status).toBe(200)
		expect(await response.json()).toEqual(owner)
		expect(users.findCurrentUser).toHaveBeenCalledWith(owner.id, undefined, undefined)
	})

	it.each(['/identity/ai'])('authenticates as the human through %s', async (path) => {
		const response = await fetch(origin + path, {
			headers: { authorization: `Bearer ${token}`, 'organization-id': 'org', 'x-scope-level': 'organization' }
		})
		expect(response.status).toBe(200)
		expect(await response.json()).toMatchObject({
			user: owner,
			principal: null,
			scope: { tenantId: owner.tenantId, organizationId: 'org' }
		})
		expect(repository.findOne).toHaveBeenCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({ prefix: token.slice(0, 16), token: hashPersonalApiKey(token) })
			})
		)
	})

	it('accepts x-api-key without replacing tenant identity from untrusted headers', async () => {
		const response = await fetch(origin + '/identity/ai', {
			headers: { 'x-api-key': token, 'tenant-id': 'foreign' }
		})
		expect(response.status).toBe(200)
		expect(await response.json()).toMatchObject({
			user: owner,
			principal: null,
			scope: { tenantId: owner.tenantId }
		})
	})

	it('denies personal-key principals with no grants without another policy lookup', async () => {
		const headers = { authorization: `Bearer ${token}` }
		authorization.execute.mockResolvedValue(true)
		expect((await fetch(origin + '/identity/protected', { headers })).status).toBe(403)
		expect(authorization.execute).not.toHaveBeenCalled()
	})

	it('reuses freshly loaded personal-key permissions and observes revocation without an extra policy lookup', async () => {
		let enabled = true
		repository.findOne.mockImplementation(async (options: FindOneOptions<ApiKey>) =>
			!Array.isArray(options.where) && options.where?.token === hashPersonalApiKey(token)
				? Object.assign(new ApiKey(), {
						id: 'key',
						prefix: token.slice(0, 16),
						resourceScope: null,
						token: hashPersonalApiKey(token),

						userId: owner.id,
						tenantId: owner.tenantId,
						user: {
							...owner,
							role: {
								rolePermissions: [
									{
										tenantId: owner.tenantId,
										roleId: owner.roleId,
										permission: 'personal-key-test-permission',
										enabled
									}
								]
							}
						}
					})
				: null
		)
		for (const granted of [true, false, true]) {
			enabled = granted
			const response = await fetch(origin + '/identity/protected', {
				headers: { authorization: `Bearer ${token}` }
			})
			expect(response.status).toBe(granted ? 200 : 403)
		}
		expect(repository.findOne).toHaveBeenCalledTimes(3)
		expect(repository.findOne).toHaveBeenLastCalledWith(
			expect.objectContaining({
				relations: ['user', 'user.role', 'user.role.rolePermissions', 'user.employee']
			})
		)
		expect(authorization.execute).not.toHaveBeenCalled()
	})

	it('rejects identity overrides and expired/revoked authentication failures', async () => {
		const headers = { authorization: `Bearer ${token}`, 'x-principal-user-id': 'someone-else' }
		expect((await fetch(origin + '/identity/ai', { headers })).status).toBe(401)
		repository.update.mockResolvedValue({ affected: 0 })
		expect((await fetch(origin + '/identity/ai', { headers: { 'x-api-key': token } })).status).toBe(401)
	})

	it('preserves existing JWT/basic strategy paths and denies technical keys on normal management APIs', async () => {
		for (const authorization of ['Bearer existing', 'Basic existing']) {
			for (const path of ['/identity', '/identity/ai', '/user/me'])
				expect((await fetch(origin + path, { headers: { authorization } })).status).toBe(200)
		}
		expect((await fetch(origin + '/identity', { headers: { authorization: 'Resource existing' } })).status).toBe(
			401
		)
		expect((await fetch(origin + '/personal')).status).toBe(401)
	})

	it('parses and defaults create input at the HTTP boundary, and never caches the secret response', async () => {
		const create = jest.spyOn(keys, 'createPersonal').mockResolvedValue({ token: 'one-time-secret', key: null })
		const response = await fetch(origin + '/personal', {
			method: 'POST',
			headers: { authorization: 'Bearer existing', 'content-type': 'application/json' },
			body: JSON.stringify({ name: ' CLI ' })
		})
		expect(response.status).toBe(201)
		expect(response.headers.get('cache-control')).toBe('no-store')
		expect(create).toHaveBeenCalledWith({ name: 'CLI', lifetime: '90' })
	})

	it.each([
		{ name: ' ' },
		{ name: 'x', lifetime: 'invalid' },
		{ name: 'x', userId: 'foreign' },
		{ name: 'x', token: 'sensitive-value' }
	])('rejects invalid input and ownership overrides', async (body) => {
		const response = await fetch(origin + '/personal', {
			method: 'POST',
			headers: { authorization: 'Bearer existing', 'content-type': 'application/json' },
			body: JSON.stringify(body)
		})
		expect(response.status).toBe(400)
		expect(await response.text()).not.toContain('sensitive-value')
		expect(repository.save).not.toHaveBeenCalled()
	})

	it('validates key IDs and returns no body after revoke', async () => {
		const revoke = jest.spyOn(keys, 'revokePersonal').mockResolvedValue(undefined)
		const headers = { authorization: 'Bearer existing' }
		expect((await fetch(origin + '/personal/not-uuid', { method: 'DELETE', headers })).status).toBe(400)
		expect(revoke).not.toHaveBeenCalled()
		const id = '9becdf78-75b7-412f-8e25-190cc7e72bc3'
		expect((await fetch(origin + '/personal/' + id, { method: 'DELETE', headers })).status).toBe(204)
		expect(revoke).toHaveBeenCalledWith(id)
	})

	it.each(['assistant', 'workspace'])(
		'keeps %s keys on resource APIs without granting management access',
		async (type) => {
			const technical: IUser = { id: 'technical', tenantId: owner.tenantId, type: UserType.COMMUNICATION }
			repository.findOne.mockResolvedValue(
				Object.assign(new ApiKey(), {
					id: 'resource-key',
					token: 'sk-x-' + 'x'.repeat(100),
					tenantId: owner.tenantId,
					resourceScope:
						type === 'assistant'
							? { kind: type, xpertId: 'resource' }
							: { kind: type, workspaceId: 'resource' },
					createdBy: owner,
					createdById: owner.id,
					user: technical,
					userId: technical.id
				})
			)
			const headers = { authorization: 'Bearer sk-x-' + 'x'.repeat(100) }
			const response = await fetch(origin + '/identity/ai', { headers })
			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({
				principal: {
					id: technical.id,
					principalType: 'api_key',
					resourceScope:
						type === 'assistant'
							? { kind: 'assistant', xpertId: 'resource' }
							: { kind: 'workspace', workspaceId: 'resource' }
				}
			})
			expect((await fetch(origin + '/identity', { headers })).status).toBe(401)
			expect((await fetch(origin + '/personal', { headers })).status).toBe(401)
		}
	)

	it('does not fall back to a plaintext resource row when a personal key has been revoked', async () => {
		const collision = Object.assign(new ApiKey(), {
			id: 'legacy',
			token,
			resourceScope: { kind: 'assistant', xpertId: 'assistant' },
			createdBy: owner
		})
		repository.findOne.mockImplementation(async (options: FindOneOptions<ApiKey>) =>
			!Array.isArray(options.where) && options.where.token === token ? collision : null
		)
		for (const path of ['/identity', '/identity/ai', '/user/me']) {
			expect((await fetch(origin + path, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401)
		}
		expect(repository.update).not.toHaveBeenCalled()
	})

	it.each(['GET', 'POST', 'PUT', 'DELETE'])('removes the generic %s endpoint', async (method) => {
		const response = await fetch(origin + (['PUT', 'DELETE'].includes(method) ? '/key' : ''), {
			method,
			headers: { authorization: 'Bearer existing' }
		})
		expect(response.status).toBe(404)
	})

	it('rejects the next request after the personal key is revoked through its management route', async () => {
		const id = '9becdf78-75b7-412f-8e25-190cc7e72bc3'
		const row = Object.assign(new ApiKey(), {
			id,
			prefix: token.slice(0, 16),
			resourceScope: null,
			token: hashPersonalApiKey(token),

			userId: owner.id,
			tenantId: owner.tenantId,
			user: owner
		})
		repository.findOne.mockResolvedValue(row)
		repository.update.mockImplementation(async (_criteria: unknown, patch: Partial<ApiKey>) => {
			Object.assign(row, patch)
			return { affected: 1 }
		})
		const headers = { authorization: `Bearer ${token}` }
		expect((await fetch(origin + '/identity/ai', { headers })).status).toBe(200)
		expect(
			(
				await fetch(origin + '/personal/' + id, {
					method: 'DELETE',
					headers: { authorization: 'Bearer existing' }
				})
			).status
		).toBe(204)
		for (const path of ['/identity', '/identity/ai', '/user/me'])
			expect((await fetch(origin + path, { headers })).status).toBe(401)
	})

	it.each([{ validUntil: new Date(0) }, { revokedAt: new Date() }])(
		'rejects expired or revoked rows before recording usage: %j',
		async (change) => {
			repository.findOne.mockResolvedValue(
				Object.assign(new ApiKey(), {
					prefix: token.slice(0, 16),
					resourceScope: null,

					userId: owner.id,
					tenantId: owner.tenantId,
					user: owner,
					...change
				})
			)
			for (const path of ['/identity', '/identity/ai', '/user/me'])
				expect((await fetch(origin + path, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401)
			expect(repository.update).not.toHaveBeenCalled()
		}
	)
})
