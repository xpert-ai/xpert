import { QueryBus } from '@nestjs/cqrs'
import { AssertUserXpertGrantQuery } from '../../secret-token/assert-user-xpert-grant.query'
import { ExecutionContext, ForbiddenException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { IApiPrincipal, SecretTokenBindingType } from '@xpert-ai/contracts'
import {
	ALLOWED_CLIENT_SECRET_BINDINGS_METADATA,
	AllowClientSecretBindings
} from '../decorators/allowed-client-secret-bindings.decorator'
import { ApiKeyOrClientSecretAuthGuard } from './api-key-or-client-secret.guard'

describe('ApiKeyOrClientSecretAuthGuard', () => {
	const reflector = new Reflector()
	const queries = { execute: jest.fn() }
	beforeEach(() => queries.execute.mockReset())

	function context(principal: IApiPrincipal, allowEnterprise = false) {
		class TestController {
			handle() {
				return undefined
			}
		}

		if (allowEnterprise) {
			AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT)(
				TestController.prototype,
				'handle',
				Object.getOwnPropertyDescriptor(TestController.prototype, 'handle')!
			)
		}

		const request = {
			headers: { authorization: 'Bearer cs-x-test' },
			user: principal
		}

		return {
			context: {
				getClass: () => TestController,
				getHandler: () => TestController.prototype.handle,
				switchToHttp: () => ({
					getRequest: () => request,
					getResponse: () => ({ headersSent: false, setHeader: jest.fn() })
				})
			} as unknown as ExecutionContext,
			request
		}
	}

	class TestGuard extends ApiKeyOrClientSecretAuthGuard {
		protected override authenticateClientSecret() {
			return true
		}
	}

	function principal(bindingType: SecretTokenBindingType): IApiPrincipal {
		return {
			id: 'user-1',
			principalType: 'client_secret',
			clientSecretBindingType: bindingType
		} as IApiPrincipal
	}

	it('denies enterprise Xpert secrets on controllers without explicit authorization', async () => {
		const guard = new TestGuard(reflector, queries as unknown as QueryBus)
		const { context: executionContext } = context(principal(SecretTokenBindingType.ENTERPRISE_XPERT))

		await expect(guard.canActivate(executionContext)).rejects.toBeInstanceOf(ForbiddenException)
	})

	it('allows enterprise Xpert secrets only on explicitly authorized controllers', async () => {
		const guard = new TestGuard(reflector, queries as unknown as QueryBus)
		const { context: executionContext } = context(principal(SecretTokenBindingType.ENTERPRISE_XPERT), true)

		await expect(guard.canActivate(executionContext)).resolves.toBe(true)
	})

	it.each([
		SecretTokenBindingType.PUBLIC,
		SecretTokenBindingType.PUBLIC_XPERT,
		SecretTokenBindingType.PUBLIC_WORKBENCH
	])('denies %s without an explicit route declaration', async (binding) => {
		const guard = new TestGuard(reflector, queries as unknown as QueryBus)
		const { context: executionContext } = context(principal(binding))

		await expect(guard.canActivate(executionContext)).rejects.toBeInstanceOf(ForbiddenException)
	})

	it('stores the allowed binding metadata on the decorated handler', () => {
		const { context: executionContext } = context(principal(SecretTokenBindingType.ENTERPRISE_XPERT), true)

		expect(
			reflector.get<SecretTokenBindingType[]>(
				ALLOWED_CLIENT_SECRET_BINDINGS_METADATA,
				executionContext.getHandler()
			)
		).toEqual([SecretTokenBindingType.ENTERPRISE_XPERT])
	})
	it('denies conversation grants on unannotated routes, including session issuance', async () => {
		const { context: request } = context(principal(SecretTokenBindingType.USER_CONVERSATION))
		await expect(
			new TestGuard(reflector, queries as unknown as QueryBus).canActivate(request)
		).rejects.toBeInstanceOf(ForbiddenException)
	})
	it('accepts conversation grants only on explicitly opted-in routes', async () => {
		const { context: request } = context(principal(SecretTokenBindingType.USER_CONVERSATION))
		Reflect.defineMetadata(
			ALLOWED_CLIENT_SECRET_BINDINGS_METADATA,
			[SecretTokenBindingType.USER_CONVERSATION],
			request.getHandler()
		)
		await expect(new TestGuard(reflector, queries as unknown as QueryBus).canActivate(request)).resolves.toBe(true)
	})
	it('checks a live delegated grant before allowing the route and propagates revocation', async () => {
		const guard = new TestGuard(reflector, queries as unknown as QueryBus)
		const { context: request } = context(principal(SecretTokenBindingType.USER_XPERT))
		await expect(guard.canActivate(request)).resolves.toBe(true)
		expect(queries.execute).toHaveBeenCalledWith(new AssertUserXpertGrantQuery())
		queries.execute.mockRejectedValueOnce(new ForbiddenException())
		await expect(guard.canActivate(request)).rejects.toBeInstanceOf(ForbiddenException)
	})
})
