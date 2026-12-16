import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { BadRequestException } from '@nestjs/common'
import type { SetupApplicationCatalogItem } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { ListSetupApplicationIdentitiesQuery, ListSetupApplicationsQuery } from '../list-setup-applications.query'
import { PluginManagementService } from '../../plugin-management.service'
import { PluginInstanceService } from '../../plugin-instance.service'
import { normalizePluginName } from '../../types'
import { assertSetupApplicationAccess } from '../../setup-applications/setup-application-access'
import { SetupApplicationCatalog } from '../../setup-applications/setup-application-catalog'
import { SetupApplicationMarketplace } from '../../setup-applications/setup-application-marketplace.service'

@QueryHandler(ListSetupApplicationsQuery)
export class ListSetupApplicationsHandler implements IQueryHandler<ListSetupApplicationsQuery> {
	constructor(
		private readonly catalog: SetupApplicationCatalog,
		private readonly marketplace: SetupApplicationMarketplace,
		private readonly management: PluginManagementService,
		private readonly instances: PluginInstanceService
	) {}

	async execute({ availableIds }: ListSetupApplicationsQuery): Promise<SetupApplicationCatalogItem[]> {
		const organizationId = assertSetupApplicationAccess()
		const instances = await this.instances.findVisibleInOrganization(organizationId)
		return Promise.all(
			this.catalog
				.getAll()
				.filter((item) => !availableIds.includes(`${item.pluginName}:${item.appName}`))
				.map(async (entry) => {
					const item = { ...entry, id: `${entry.pluginName}:${entry.appName}` }
					const installed = instances.find(
						(instance) =>
							normalizePluginName(instance.packageName ?? instance.pluginName) === entry.pluginName
					)
					if (installed?.pendingRestart) return { ...item, availability: 'activating' as const }
					if (installed || this.management.findLoadedPlugin(entry.pluginName, organizationId, true)) {
						return {
							...item,
							availability: 'unavailable' as const,
							errorMessage: t('server-ai:Error.SetupApplicationRuntimeUnavailable')
						}
					}
					try {
						const contribution = await this.marketplace.getContribution(entry.pluginName, entry.appName)
						return {
							...item,
							displayName: contribution.displayName ?? entry.displayName,
							description: contribution.description,
							icon: contribution.icon,
							availability: 'installable' as const
						}
					} catch (error) {
						return {
							...item,
							availability: 'unavailable' as const,
							errorMessage:
								error instanceof BadRequestException
									? error.message
									: t('server-ai:Error.SetupApplicationCatalogUnavailable')
						}
					}
				})
		)
	}
}

@QueryHandler(ListSetupApplicationIdentitiesQuery)
export class ListSetupApplicationIdentitiesHandler implements IQueryHandler<ListSetupApplicationIdentitiesQuery> {
	constructor(private readonly catalog: SetupApplicationCatalog) {}

	async execute() {
		assertSetupApplicationAccess()
		return this.catalog.getAll().map(({ pluginName, appName }) => ({ pluginName, appName }))
	}
}
