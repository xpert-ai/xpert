import { BadRequestException, Injectable } from '@nestjs/common'
import {
	getPluginApplicationScopes,
	type PluginMarketplaceContribution,
	type PluginMarketplaceItem,
	type PluginMarketplaceResponse
} from '@xpert-ai/contracts'
import { GLOBAL_ORGANIZATION_SCOPE, RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { ApplicationPluginInstaller } from '../../application-dependencies/application-plugin-installer.service'
import { PluginInstanceService } from '../../plugin-instance.service'
import { canManageSystemPlugins, canManageTenantPlugins } from '../../plugin-update.utils'
import { assertSetupApplicationAccess } from '../../setup-applications/setup-application-access'
import { SetupApplicationCatalog } from '../../setup-applications/setup-application-catalog'
import { PluginMarketplaceService } from '../plugin-marketplace.service'
import { BUILTIN_SOURCE_ID, PLATFORM_REGISTRY_SOURCE_ID } from '../plugin-marketplace.types'

function organizationApp(item: PluginMarketplaceContribution) {
	return (
		item.type === 'app' &&
		!!item.appConfig &&
		getPluginApplicationScopes(item.appConfig.scope).includes('organization')
	)
}

function smallIcon(icon: PluginMarketplaceItem['icon']) {
	return icon && typeof icon.value === 'string' && icon.value.length <= 8192
		? { type: icon.type, value: icon.value }
		: undefined
}

/** Explore can offer the whole visible marketplace without extending the onboarding allowlist. */
@Injectable()
export class MarketplaceApplicationsService {
	constructor(
		private readonly marketplace: PluginMarketplaceService,
		private readonly recommendations: SetupApplicationCatalog,
		private readonly instances: PluginInstanceService,
		private readonly installer: ApplicationPluginInstaller
	) {}

	private async visiblePlugins() {
		assertSetupApplicationAccess(true)
		const [result, defaultTenantId] = await Promise.all([
			this.marketplace.listMarketplace({ targetApp: 'xpert' }),
			this.instances.getDefaultTenantId()
		])
		const system = canManageSystemPlugins(GLOBAL_ORGANIZATION_SCOPE, defaultTenantId)
		const tenant = canManageTenantPlugins(RequestContext.currentTenantId())
		const plugins = result.items.filter((plugin) => {
			if (plugin.deprecated || !plugin.contributions?.some(organizationApp)) return false
			if (plugin.level === 'system') return system
			if (plugin.level === 'tenant') return tenant
			return plugin.level === 'organization'
		})
		return { result, plugins }
	}

	async list(): Promise<PluginMarketplaceResponse> {
		const { result, plugins } = await this.visiblePlugins()
		const items = plugins.map((plugin): PluginMarketplaceItem => {
			const { name, packageName, installed, sourceId, level } = plugin
			const metadata = plugin.targetAppMeta?.xpert?.marketplace
			const official =
				(sourceId === BUILTIN_SOURCE_ID || sourceId === PLATFORM_REGISTRY_SOURCE_ID) &&
				(plugin.section === 'official' ||
					(!plugin.section && result.official?.includes(name) && !result.community?.includes(name)))
			return {
				name,
				packageName,
				installed,
				level,
				section: official ? 'official' : 'community',
				summary: true,
				targetAppMeta: {
					xpert: { marketplace: { category: metadata?.category, featured: metadata?.featured } }
				},
				contributions: plugin.contributions?.filter(organizationApp).map((app) => ({
					type: app.type,
					name: app.name,
					displayName: app.displayName ?? plugin.displayName,
					description: app.appConfig?.presentation?.tagline ?? app.description ?? plugin.description,
					tags: app.tags,
					icon: smallIcon(app.icon) ?? smallIcon(plugin.icon)
				}))
			}
		})
		return { items, total: items.length, updatedAt: result.updatedAt, sources: [], errors: result.errors }
	}

	async install(pluginName: string, appName: string) {
		// Revalidate the exact contribution and its level on every write. No client-supplied version or dependency plan.
		const { plugins } = await this.visiblePlugins()
		const plugin = plugins.find((item) => (item.packageName || item.name) === pluginName)
		const app = plugin?.contributions?.find((item) => item.name === appName && organizationApp(item))
		if (!app?.appConfig) throw new BadRequestException(t('server-ai:Error.SetupApplicationDefinitionUnavailable'))
		const entry = this.recommendations.find(pluginName, appName)
		return this.installer.install(pluginName, appName, app.appConfig, entry?.pluginDependencies, entry?.version)
	}
}
