import { OfficialPluginCatalogService } from './official-plugin-catalog.service'
import { PluginMarketplaceController } from './plugin-marketplace.controller'
import { PluginMarketplacePublicController } from './plugin-marketplace-public.controller'
import { PluginMarketplaceRegistryItem } from './plugin-marketplace-registry-item.entity'
import { PluginMarketplaceSnapshot } from './plugin-marketplace-snapshot.entity'
import { PluginMarketplaceSource } from './plugin-marketplace-source.entity'
import { PluginMarketplaceSharedCache } from './plugin-marketplace-shared-cache'
import { PluginMarketplaceService } from './plugin-marketplace.service'

export const MARKETPLACE_ENTITIES = [PluginMarketplaceSource, PluginMarketplaceRegistryItem, PluginMarketplaceSnapshot]
export const MARKETPLACE_PROVIDERS = [
	PluginMarketplaceService,
	PluginMarketplaceSharedCache,
	OfficialPluginCatalogService
]
export const MARKETPLACE_CONTROLLERS = [PluginMarketplacePublicController, PluginMarketplaceController]
