import { ForbiddenException } from '@nestjs/common'
import { request as expressRequest, type Request } from 'express'
import { LanguagesEnum } from '@xpert-ai/contracts'

jest.mock('@xpert-ai/server-config', () => ({ environment: { deploymentTarget: 'local' } }))
jest.mock('./auth.service', () => ({ AuthService: class {} }))
jest.mock('../user/user.entity', () => ({ User: class {} }))
jest.mock('./commands', () => ({
	AuthTrialCommand: class {
		constructor(readonly input: unknown) {}
	}
}))
jest.mock('../core/context', () => ({ RequestContext: {} }))
jest.mock('./../shared/decorators', () => ({ CurrentUser: () => () => {}, Public: () => () => {} }))
jest.mock('./../shared/decorators/permissions', () => ({ Permissions: () => () => {} }))
jest.mock('../shared/pipes', () => ({ UseValidationPipe: () => () => {} }))
jest.mock('../user/dto', () => ({ RegisterUserDTO: class {} }))
jest.mock('../password-reset/dto', () => ({ ChangePasswordRequestDTO: class {}, ResetPasswordRequestDTO: class {} }))

import { environment } from '@xpert-ai/server-config'
import { CommandBus } from '@nestjs/cqrs'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'

// The public UI policy and the signup execution boundary must agree for each deployment.
describe('anonymous authentication options', () => {
	const originalTarget = environment.deploymentTarget
	afterEach(() => {
		environment.deploymentTarget = originalTarget
	})

	it.each(['local', 'cloud', 'customer-onprem'] as const)(
		'keeps signup discovery and enforcement aligned for %s',
		async (target) => {
			environment.deploymentTarget = target
			const commandBus: CommandBus = Object.create(CommandBus.prototype)
			const execute = jest.spyOn(commandBus, 'execute').mockResolvedValue(undefined)
			const controller = new AuthController(Object.create(AuthService.prototype), commandBus)
			const request: Request = Object.create(expressRequest)
			request.headers = { origin: 'https://desktop.example.test' }
			const registration = {
				user: { email: 'person@example.test' },
				password: 'password',
				confirmPassword: 'password'
			}
			expect(controller.authOptions()).toEqual({ publicSignup: target !== 'customer-onprem' })
			const signup = controller.signup(registration, request, LanguagesEnum.English)
			if (target === 'customer-onprem') {
				await expect(signup).rejects.toBeInstanceOf(ForbiddenException)
				expect(execute).not.toHaveBeenCalled()
			} else {
				await expect(signup).resolves.toBeUndefined()
				expect(execute).toHaveBeenCalledTimes(1)
			}
		}
	)
})
