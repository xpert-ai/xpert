import { ForbiddenException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { Test } from '@nestjs/testing'
import { AIPermissionsEnum, type IApiPrincipal, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { Permissions } from '../decorators/permissions'
import { PermissionGuard } from './permission.guard'
import { AuthorizationModule, AuthorizationService, ResourcePolicy, ResourceAction } from '../../authorization/index'
import { ResourcePolicyRegistry } from '../../authorization/authorization.service'
import { FixturePublicPolicy } from './public-policy.test-fixture'
import { getRequestAuthorization } from './request-authorization.context'
import { authorizeResourceRequest, ResourceEndpointPermission } from './request-authorization.service'

@Permissions(AIPermissionsEnum.CHAT_VIEW)
class Controller {
	@ResourceAction('fixture.read')
	read() {}

	@ResourceAction('fixture.read')
	other() {}
}

function fixture() {
	const user: IApiPrincipal = {
		id: 'visitor',
		type: UserType.COMMUNICATION,
		tenantId: 'tenant',
		principalType: 'client_secret',
		clientSecretId: 'session',
		clientSecretBindingType: SecretTokenBindingType.PUBLIC,
		resourceScope: { kind: 'assistant', xpertId: 'bound' }
	}
	const request = {
		user,
		method: 'GET',
		params: { hostId: 'requested' },
		query: { parameters: 'private' },
		headers: { authorization: 'private' }
	}
	const context = new ExecutionContextHost([request], Controller, Controller.prototype.read)
	return { request, context }
}

describe('request resource authorization', () => {
	const reflector = new Reflector()
	const permissions = new PermissionGuard(reflector)

	it.each([
		SecretTokenBindingType.API_KEY,
		SecretTokenBindingType.USER_XPERT,
		SecretTokenBindingType.ENTERPRISE_XPERT,
		SecretTokenBindingType.USER_CONVERSATION
	])('does not turn a scope on %s into a mandatory resource grant', async (binding) => {
		const policy = new FixturePublicPolicy()
		const resolve = jest.spyOn(policy, 'resolve')
		const registry = new AuthorizationService(new ResourcePolicyRegistry(reflector, [policy]))
		const { request, context } = fixture()
		await authorizeResourceRequest(context, reflector, registry)
		expect(getRequestAuthorization(request)).toBeDefined()
		request.user.clientSecretBindingType = binding
		await authorizeResourceRequest(context, reflector, registry)
		expect(resolve).toHaveBeenCalledTimes(1)
		expect(getRequestAuthorization(request)).toBeUndefined()
		expect(permissions.canActivate(context)).toBe(false)
	})

	it('rejects a malformed restricted principal even with a matching tenant role', async () => {
		const { request, context } = fixture()
		request.user.principalType = 'api_key'
		request.user.type = UserType.USER
		request.user.roleId = 'reader'
		request.user.role = {
			id: 'reader',
			name: 'Reader',
			rolePermissions: [
				{
					roleId: 'reader',
					role: { name: 'Reader' },
					tenantId: 'tenant',
					permission: AIPermissionsEnum.CHAT_VIEW,
					enabled: true
				}
			]
		}
		await expect(authorizeResourceRequest(context, reflector)).rejects.toThrow(ForbiddenException)
		expect(permissions.canActivate(context)).toBe(false)
	})

	it('rejects a policy grant for a different resource and detects in-place scope changes', async () => {
		const policy = new FixturePublicPolicy()
		const registry = new AuthorizationService(new ResourcePolicyRegistry(reflector, [policy]))
		const { context, request } = fixture()
		jest.spyOn(policy, 'resolve').mockResolvedValueOnce({
			resourceId: 'other',
			role: 'visitor',
			permission: AIPermissionsEnum.CHAT_VIEW
		})
		await expect(authorizeResourceRequest(context, reflector, registry)).rejects.toThrow(ForbiddenException)
		expect(getRequestAuthorization(request)).toBeUndefined()
		await authorizeResourceRequest(context, reflector, registry)
		const resource = request.user.resourceScope
		if (resource?.kind !== 'assistant') throw new Error('Missing fixture assistant')
		resource.xpertId = 'other'
		expect(getRequestAuthorization(request)).toBeUndefined()
		expect(permissions.canActivate(context)).toBe(false)
	})

	it('requires an unambiguous permission and the exact decision on resource-guarded routes', async () => {
		class ResourceController {
			@ResourceAction('fixture.read')
			@ResourceEndpointPermission(AIPermissionsEnum.CHAT_VIEW)
			read() {}

			@ResourceAction('fixture.read')
			missing() {}

			@ResourceAction('fixture.read')
			@Permissions(AIPermissionsEnum.XPERT_EDIT)
			@ResourceEndpointPermission(AIPermissionsEnum.CHAT_VIEW)
			conflict() {}

			@ResourceAction('fixture.read')
			@ResourceEndpointPermission(AIPermissionsEnum.XPERT_EDIT)
			mismatch() {}
		}
		const registry = new AuthorizationService(new ResourcePolicyRegistry(reflector, [new FixturePublicPolicy()]))
		const { request } = fixture()
		const endpoint = (key: keyof ResourceController) =>
			new ExecutionContextHost([request], ResourceController, ResourceController.prototype[key])
		const read = endpoint('read')
		expect(permissions.canActivate(read)).toBe(false)
		await authorizeResourceRequest(read, reflector, registry)
		expect(permissions.canActivate(read)).toBe(true)
		for (const key of ['conflict', 'missing', 'mismatch'] as const) {
			await expect(authorizeResourceRequest(endpoint(key), reflector, registry)).rejects.toThrow(
				ForbiddenException
			)
			expect(permissions.canActivate(endpoint(key))).toBe(false)
		}
	})

	it('fails startup on duplicate resource policies or missing resource metadata', async () => {
		@ResourcePolicy('assistant')
		class Duplicate extends FixturePublicPolicy {}
		class Missing {
			resolve() {
				return undefined
			}
		}
		for (const [policy, message] of [
			[Duplicate, 'Duplicate'],
			[Missing, 'Missing']
		] as const) {
			await expect(
				Test.createTestingModule({
					imports: [AuthorizationModule.forRoot([FixturePublicPolicy, policy])]
				}).compile()
			).rejects.toThrow(message)
		}
	})

	it('ignores decorated providers outside the host list and denies access without a policy', async () => {
		const app = await Test.createTestingModule({
			imports: [AuthorizationModule.forRoot([])],
			providers: [FixturePublicPolicy]
		}).compile()
		try {
			const { context } = fixture()
			for (const registry of [undefined, app.get(AuthorizationService)]) {
				await expect(authorizeResourceRequest(context, reflector, registry)).rejects.toThrow(ForbiddenException)
				expect(permissions.canActivate(context)).toBe(false)
			}
		} finally {
			await app.close()
		}
	})

	it('uses the authenticated scope and bounded context, awaits denial and clears a previous decision', async () => {
		const policy = new FixturePublicPolicy()
		const resolve = jest.spyOn(policy, 'resolve')
		const registry = new AuthorizationService(new ResourcePolicyRegistry(reflector, [policy]))
		const { context, request } = fixture()
		await authorizeResourceRequest(context, reflector, registry)
		expect(resolve).toHaveBeenCalledWith({
			subject: request.user,
			resource: { kind: 'assistant', xpertId: 'bound' },
			action: 'fixture.read',
			context: {
				organizationId: null,
				http: {
					method: 'GET',
					endpointPermission: AIPermissionsEnum.CHAT_VIEW,
					params: { hostId: 'requested' },
					queryKeys: ['parameters'],
					headerNames: ['authorization']
				}
			}
		})
		expect(permissions.canActivate(context)).toBe(true)
		expect(resolve).toHaveBeenCalledTimes(1)
		resolve.mockResolvedValueOnce(undefined)
		await expect(authorizeResourceRequest(context, reflector, registry)).rejects.toThrow(ForbiddenException)
		expect(getRequestAuthorization(request)).toBeUndefined()
		expect(permissions.canActivate(context)).toBe(false)
	})

	it('never transfers a decision to a different request, controller, handler, scope or principal', async () => {
		const registry = new AuthorizationService(new ResourcePolicyRegistry(reflector, [new FixturePublicPolicy()]))
		const { context, request } = fixture()
		await authorizeResourceRequest(context, reflector, registry)
		expect(permissions.canActivate(context)).toBe(true)
		class Other extends Controller {}
		for (const other of [
			new ExecutionContextHost([{ ...request }], Controller, Controller.prototype.read),
			new ExecutionContextHost([request], Other, Controller.prototype.read),
			new ExecutionContextHost([request], Controller, Controller.prototype.other)
		])
			expect(permissions.canActivate(other)).toBe(false)
		request.user.resourceScope = { kind: 'assistant', xpertId: 'other' }
		expect(permissions.canActivate(context)).toBe(false)
		await authorizeResourceRequest(context, reflector, registry)
		request.user = { ...request.user }
		expect(permissions.canActivate(context)).toBe(false)
	})
})
