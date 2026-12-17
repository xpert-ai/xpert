import { BadRequestException, Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { Permissions } from '../../../shared/decorators/permissions'
import { TenantScopeGuard } from '../../../shared/guards/tenant-scope.guard'
import { ZodValidationPipe } from '../../../shared/pipes/zod-validation.pipe'
import { marketplaceApplicationIdentity, marketplaceApplicationsQuery } from './marketplace-applications.schema'
import { MarketplaceApplicationsService } from './marketplace-applications.service'

const invalidApplication = () => new BadRequestException(t('server-ai:Error.SetupApplicationDefinitionUnavailable'))

@Controller('plugin/marketplace/applications')
@UseGuards(TenantScopeGuard)
@Permissions(AIPermissionsEnum.APPLICATION_INSTALL)
export class MarketplaceApplicationsController {
	constructor(private readonly applications: MarketplaceApplicationsService) {}

	@Get('catalog')
	list(
		@Query(new ZodValidationPipe(marketplaceApplicationsQuery, invalidApplication))
		_query: z.output<typeof marketplaceApplicationsQuery>
	) {
		return this.applications.list()
	}

	@Post('ensure-plugin')
	install(
		@Body(new ZodValidationPipe(marketplaceApplicationIdentity, invalidApplication))
		input: z.output<typeof marketplaceApplicationIdentity>
	) {
		return this.applications.install(input.pluginName, input.appName)
	}
}
