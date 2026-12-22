import {
	Controller,
	Delete,
	ForbiddenException,
	Get,
	Header,
	HttpCode,
	NotFoundException,
	Param,
	Post
} from '@nestjs/common'
import { PermissionsEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApiKeyBody, type ApiKeyOptions } from '../api-key/api-key-options.schema'
import { ApiKeyService } from '../api-key/api-key.service'
import { Permissions } from '../shared/decorators/permissions'
import { UUIDValidationPipe } from '../shared/pipes'
import { IntegrationService } from './integration.service'

@Controller()
@Permissions(PermissionsEnum.CHANGE_ROLES_PERMISSIONS)
export class IntegrationApiKeyController {
	constructor(
		private readonly integrations: IntegrationService,
		private readonly apiKeys: ApiKeyService
	) {}

	private async managedIntegration(id: string) {
		if (!RequestContext.hasPermission(PermissionsEnum.INTEGRATION_EDIT)) throw new ForbiddenException()
		const integration = await this.integrations.findOne(id)
		if (
			integration.tenantId !== RequestContext.currentTenantId() ||
			(integration.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null)
		)
			throw new ForbiddenException()
		return integration
	}

	@Post(':id/api-keys')
	@Header('Cache-Control', 'no-store')
	async create(@Param('id', UUIDValidationPipe) id: string, @ApiKeyBody() options: ApiKeyOptions) {
		const integration = await this.managedIntegration(id)
		const user = await this.integrations.ensurePrincipalUser({
			...integration,
			id: integration.id,
			tenantId: integration.tenantId
		})
		return this.apiKeys.create({ ...options, userId: user.id, resourceScope: null })
	}

	@Get(':id/api-keys')
	@Header('Cache-Control', 'no-store')
	async list(@Param('id', UUIDValidationPipe) id: string) {
		const { userId } = await this.managedIntegration(id)
		return userId ? this.apiKeys.list({ userId, resourceScope: null }) : []
	}

	@Delete(':id/api-keys/:keyId')
	@HttpCode(204)
	async revoke(@Param('id', UUIDValidationPipe) id: string, @Param('keyId', UUIDValidationPipe) keyId: string) {
		const { userId } = await this.managedIntegration(id)
		if (!userId) throw new NotFoundException()
		await this.apiKeys.revoke({ userId, resourceScope: null }, keyId)
	}
}
