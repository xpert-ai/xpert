import { DEFAULT_PLUGIN_MARKETPLACE_OPTIONS, getConfig } from '@xpert-ai/server-config'

export function marketplaceConfig() {
	return { ...DEFAULT_PLUGIN_MARKETPLACE_OPTIONS, ...getConfig().pluginMarketplaceOptions }
}
