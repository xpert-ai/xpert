import { Controller, ForbiddenException, Get, type INestApplication, UseGuards } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import {
	AIPermissionsEnum,
	SecretTokenBindingType,
	UserType,
	type IUser,
	type IApiPrincipal
} from '@xpert-ai/contracts'
import passport, { Strategy } from 'passport'
import { PassportStrategy } from '@nestjs/passport'
import type { Request } from 'express'
import { ApiKeyOrClientSecretAuthGuard } from './api-key-or-client-secret.guard'
import { EndpointPermissionInterceptor } from './endpoint-permission.interceptor'
import { AllowClientSecretBindings } from '../decorators/allowed-client-secret-bindings.decorator'
import { Permissions } from '../decorators/permissions'

@Controller('binding')
@UseGuards(ApiKeyOrClientSecretAuthGuard)
@AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT)
class BindingController {
	@Get('public')
	@AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC_XPERT)
	@Permissions(AIPermissionsEnum.CHAT_VIEW)
	publicChat() {
		return { ok: true }
	}

	@Get('closed')
	@Permissions(AIPermissionsEnum.CHAT_VIEW)
	closedChat() {
		return { ok: true }
	}

	@Get('identity')
	identity() {
		return { ok: true }
	}

	@Get('missing-permissions')
	@AllowClientSecretBindings(SecretTokenBindingType.PUBLIC_XPERT)
	missingPermissions() {
		return { ok: true }
	}

	@Get('empty-permissions')
	@AllowClientSecretBindings(SecretTokenBindingType.PUBLIC_XPERT)
	@Permissions()
	emptyPermissions() {
		return { ok: true }
	}

	@Get('mixed-permissions')
	@AllowClientSecretBindings(SecretTokenBindingType.PUBLIC_XPERT)
	@Permissions(AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.XPERT_EDIT)
	mixedPermissions() {
		return { ok: true }
	}

	@Get('management')
	@AllowClientSecretBindings(SecretTokenBindingType.PUBLIC_XPERT)
	@Permissions(AIPermissionsEnum.XPERT_EDIT)
	management() {
		return { ok: true }
	}
}

@Controller('inherited')
@UseGuards(ApiKeyOrClientSecretAuthGuard)
@AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC_XPERT)
@Permissions(AIPermissionsEnum.CHAT_VIEW)
class InheritedController {
	@Get() read() {
		return { ok: true }
	}
	@Get('empty')
	@AllowClientSecretBindings()
	empty() {
		return { ok: true }
	}
	@Get('enterprise')
	@AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT)
	enterprise() {
		return { ok: true }
	}
}

@Controller('unannotated')
@UseGuards(ApiKeyOrClientSecretAuthGuard)
@Permissions(AIPermissionsEnum.CHAT_VIEW)
class UnannotatedController {
	@Get() read() {
		return { ok: true }
	}
}

// Only credential decoding is a fixture. The common Guard and permission interceptor are real.
describe('explicit public client-secret admission over HTTP', () => {
	let app: INestApplication, origin: string
	let publicActor: IApiPrincipal
	const calls = new Map<string, number>()
	const grantQuery = jest.fn()
	function regularActor(): IUser {
		return {
			id: 'user',
			tenantId: 'tenant',
			type: UserType.USER,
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
		}
	}
	function credentialFixture(name: string) {
		return new (class extends PassportStrategy(Strategy, name) {
			validate() {
				return null
			}
			authenticate(request: Request) {
				calls.set(name, (calls.get(name) ?? 0) + 1)
				const token =
					request.headers['x-client-secret'] ?? request.headers.authorization?.replace('Bearer ', '')
				if (name === 'client-secret') {
					if (token === 'cs-x-public') return this.success(publicActor)
					const binding =
						token === 'cs-x-enterprise'
							? SecretTokenBindingType.ENTERPRISE_XPERT
							: token === 'cs-x-user'
								? SecretTokenBindingType.USER_XPERT
								: token === 'cs-x-conversation'
									? SecretTokenBindingType.USER_CONVERSATION
									: token === 'cs-x-api-key'
										? SecretTokenBindingType.API_KEY
										: null
					if (binding)
						return this.success({
							...regularActor(),
							principalType: 'client_secret',
							clientSecretBindingType: binding
						})
				}
				if (
					(name === 'api-key' && token === 'sk-x-fixture') ||
					(name === 'jwt' && token === 'jwt-fixture') ||
					(name === 'basic' && token === 'Basic fixture')
				)
					return this.success(regularActor())
				this.fail(401)
			}
		})()
	}
	beforeAll(async () => {
		for (const name of ['client-secret', 'api-key', 'jwt', 'basic']) credentialFixture(name)
		const module = await Test.createTestingModule({
			controllers: [BindingController, InheritedController, UnannotatedController],
			providers: [{ provide: QueryBus, useValue: { execute: grantQuery } }]
		}).compile()
		app = module.createNestApplication({ logger: false })
		app.useGlobalInterceptors(new EndpointPermissionInterceptor(module.get(Reflector)))
		await app.listen(0, '127.0.0.1')
		origin = await app.getUrl()
	})
	beforeEach(() => {
		calls.clear()
		grantQuery.mockReset()
		publicActor = {
			id: 'visitor',
			tenantId: 'tenant',
			type: UserType.COMMUNICATION,
			principalType: 'client_secret',
			clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
			clientSecretId: 'session',
			resourceScope: { kind: 'assistant', xpertId: 'assistant' }
		}
	})
	afterAll(async () => {
		await app?.close()
		for (const name of ['client-secret', 'api-key', 'jwt', 'basic']) passport.unuse(name)
	})
	const request = (path: string, token = 'cs-x-public') =>
		fetch(origin + path, { headers: { authorization: token.startsWith('Basic ') ? token : `Bearer ${token}` } })

	it('admits public credentials only after authentication and the explicit declaration', async () => {
		expect((await request('/binding/public')).status).toBe(200)
		expect((await request('/binding/public', 'cs-x-invalid')).status).toBe(401)
		expect((await fetch(origin + '/binding/public')).status).toBe(401)
		expect(
			(await fetch(origin + '/binding/public', { headers: { 'x-client-secret': 'cs-x-public' } })).status
		).toBe(200)
	})
	it.each(['closed', 'identity', 'missing-permissions', 'empty-permissions', 'mixed-permissions', 'management'])(
		'denies public access to %s even when the account has unrelated role grants',
		async (route) => {
			publicActor.role = regularActor().role
			expect((await request('/binding/' + route)).status).toBe(403)
			expect(calls.get('api-key')).toBeUndefined()
			expect(calls.get('jwt')).toBeUndefined()
		}
	)
	it('honors handler replacement of controller binding declarations', async () => {
		expect((await request('/inherited')).status).toBe(200)
		expect((await request('/inherited/empty')).status).toBe(403)
		expect((await request('/inherited/enterprise')).status).toBe(403)
		expect((await request('/inherited/enterprise', 'cs-x-enterprise')).status).toBe(200)
	})
	it.each<Partial<IApiPrincipal>>([
		{ id: '' },
		{ tenantId: '' },
		{ type: UserType.USER },
		{ isActive: false },
		{ clientSecretId: '' },
		{ resourceScope: { kind: 'assistant', xpertId: ' ' } },
		{ resourceScope: { kind: 'workspace', workspaceId: 'workspace' } }
	])('rejects malformed public identity before issuing a permission grant: %j', async (change) => {
		Object.assign(publicActor, change)
		expect((await request('/binding/public')).status).toBe(403)
	})
	it.each(['cs-x-enterprise', 'cs-x-user', 'cs-x-api-key', 'sk-x-fixture', 'jwt-fixture', 'Basic fixture'])(
		'preserves existing access for %s',
		async (token) => {
			expect((await request('/binding/public', token)).status).toBe(200)
			expect((await request('/binding/closed', token)).status).toBe(200)
		}
	)
	it.each(['cs-x-user', 'cs-x-api-key'])(
		'preserves legacy binding admission and endpoint permissions for %s',
		async (token) => {
			expect((await request('/unannotated', token)).status).toBe(200)
			expect((await request('/inherited/empty', token)).status).toBe(200)
			expect((await request('/binding/management', token)).status).toBe(403)
			expect(grantQuery).toHaveBeenCalledTimes(token === 'cs-x-user' ? 3 : 0)
			expect(calls.get('api-key')).toBeUndefined()
			expect(calls.get('jwt')).toBeUndefined()
		}
	)
	it('retains delegated grant revocation and conversation credential rejection', async () => {
		grantQuery.mockRejectedValueOnce(new ForbiddenException())
		expect((await request('/binding/public', 'cs-x-user')).status).toBe(403)
		expect((await request('/binding/public', 'cs-x-conversation')).status).toBe(403)
	})
})
