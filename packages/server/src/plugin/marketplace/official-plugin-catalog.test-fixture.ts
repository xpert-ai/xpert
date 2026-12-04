import { EntityManager, Repository } from 'typeorm'
import { OfficialPluginCatalogService } from './official-plugin-catalog.service'
import { PluginMarketplaceSnapshot } from './plugin-marketplace-snapshot.entity'
import { NormalizedMarketplaceCatalog } from './plugin-marketplace.types'
import { marketplaceConfig } from './plugin-marketplace-config'

export function mockOfficialCatalog(
	catalog: NormalizedMarketplaceCatalog = { updatedAt: null, total: 0, plugins: [] }
) {
	const service = new OfficialPluginCatalogService(
		new Repository(PluginMarketplaceSnapshot, {} as EntityManager),
		undefined
	)
	jest.spyOn(service, 'read').mockResolvedValue(catalog)
	jest.spyOn(service, 'refresh').mockResolvedValue(catalog)
	jest.spyOn(service, 'source').mockResolvedValue({
		id: 'builtin-default',
		name: 'Xpert Plugin Registry',
		type: 'url',
		builtin: true,
		url: marketplaceConfig().url,
		enabled: true,
		priority: 0,
		lastIndexStatus: 'success'
	})
	return service
}
