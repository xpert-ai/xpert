import { Test } from '@nestjs/testing'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApiKeyService } from './api-key.service'
import { UserService } from '../user/user.service'
import { ClientApiKeyService } from '../client/client-api-key.service'
import { IntegrationApiKeyController } from '../integration/integration-api-key.controller'
import { IntegrationService } from '../integration/integration.service'
import { IntegrationDelHandler } from '../integration/commands/handlers/delete.handler'
import { IntegrationDelCommand } from '../integration/commands/delete.command'

describe('Service account key issuance', () => {
	const integration = { id: 'integration', organizationId: 'org', tenantId: 'tenant', userId: 'service' }
	const integrations = {
		findOne: jest.fn().mockResolvedValue(integration),
		ensurePrincipalUser: jest.fn().mockResolvedValue({ id: 'service' }),
		runStrategyDeleteHook: jest.fn(),
		delete: jest.fn()
	}
	const users = { ensureCommunicationUser: jest.fn().mockResolvedValue({ id: 'client-user' }) }
	const keys = { create: jest.fn(), list: jest.fn(), revoke: jest.fn(), revokeServiceKeys: jest.fn() }
	async function setup() {
		jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
		jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
		return Test.createTestingModule({
			controllers: [IntegrationApiKeyController],
			providers: [
				IntegrationDelHandler,
				ClientApiKeyService,
				{ provide: ApiKeyService, useValue: keys },
				{ provide: UserService, useValue: users },
				{ provide: IntegrationService, useValue: integrations }
			]
		}).compile()
	}
	afterEach(() => {
		jest.clearAllMocks()
		jest.restoreAllMocks()
	})

	it('manages service keys in the owning integration and revokes on removal', async () => {
		const module = await setup()
		const controller = module.get(IntegrationApiKeyController)
		await controller.create(integration.id, {})
		expect(integrations.ensurePrincipalUser).toHaveBeenCalledWith(integration)
		const binding = { userId: integration.userId, resourceScope: null }
		expect(keys.create).toHaveBeenCalledWith(binding)
		await controller.list(integration.id)
		expect(keys.list).toHaveBeenCalledWith(binding)
		await controller.revoke(integration.id, 'key')
		expect(keys.revoke).toHaveBeenCalledWith(binding, 'key')
		await module.get(IntegrationDelHandler).execute(new IntegrationDelCommand(integration.id))
		expect(keys.revokeServiceKeys).toHaveBeenCalledWith(integration.userId)
		expect(keys.revokeServiceKeys.mock.invocationCallOrder[0]).toBeLessThan(
			integrations.delete.mock.invocationCallOrder[0]
		)
		await module.close()
	})

	it('rejects another organization before creating any identity', async () => {
		const module = await setup()
		jest.mocked(RequestContext.getOrganizationId).mockReturnValue('another')
		await expect(module.get(IntegrationApiKeyController).create(integration.id, {})).rejects.toMatchObject({
			status: 403
		})
		expect(integrations.ensurePrincipalUser).not.toHaveBeenCalled()
		await module.close()
	})

	it('resolves a trusted client registration before storing its key', async () => {
		const module = await setup()
		await module.get(ClientApiKeyService).create('acme', { name: 'Acme' })
		expect(users.ensureCommunicationUser).toHaveBeenCalledWith({
			tenantId: 'tenant',
			thirdPartyId: 'client:acme',
			username: 'Acme'
		})
		expect(keys.create).toHaveBeenCalledWith({ name: 'Acme', userId: 'client-user', resourceScope: null })
		await module.close()
	})
})
