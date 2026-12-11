import { BadRequestException, Injectable } from '@nestjs/common'
import { getPluginApplicationScopes, type PluginMarketplaceContribution } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { PluginMarketplaceService } from '../marketplace/plugin-marketplace.service'

@Injectable()
export class SetupApplicationMarketplace {
	constructor(private readonly marketplace: PluginMarketplaceService) {}

	async getContribution(pluginName: string, appName: string): Promise<PluginMarketplaceContribution> {
		const plugin = await this.marketplace.getMarketplacePlugin(pluginName, { targetApp: 'xpert' })
		const contribution = plugin.contributions?.find((item) => item.type === 'app' && item.name === appName)
		if (
			plugin.deprecated ||
			!contribution?.appConfig ||
			!getPluginApplicationScopes(contribution.appConfig.scope).includes('organization')
		) {
			throw new BadRequestException(t('server-ai:Error.SetupApplicationDefinitionUnavailable'))
		}
		return contribution
	}
}
