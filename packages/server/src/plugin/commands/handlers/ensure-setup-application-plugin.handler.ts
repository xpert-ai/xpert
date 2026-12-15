import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { BadRequestException } from '@nestjs/common'
import type { IPluginInstallResult } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { EnsureSetupApplicationPluginCommand } from '../ensure-setup-application-plugin.command'
import { ApplicationPluginInstaller } from '../../application-dependencies/application-plugin-installer.service'
import { PluginManagementService } from '../../plugin-management.service'
import { PluginInstanceService } from '../../plugin-instance.service'
import { normalizePluginName } from '../../types'
import { assertSetupApplicationAccess } from '../../setup-applications/setup-application-access'
import { SetupApplicationCatalog } from '../../setup-applications/setup-application-catalog'
import { SetupApplicationMarketplace } from '../../setup-applications/setup-application-marketplace.service'

@CommandHandler(EnsureSetupApplicationPluginCommand)
export class EnsureSetupApplicationPluginHandler implements ICommandHandler<EnsureSetupApplicationPluginCommand> {
	constructor(
		private readonly catalog: SetupApplicationCatalog,
		private readonly marketplace: SetupApplicationMarketplace,
		private readonly management: PluginManagementService,
		private readonly instances: PluginInstanceService,
		private readonly installer: ApplicationPluginInstaller
	) {}

	async execute({ pluginName, appName }: EnsureSetupApplicationPluginCommand): Promise<IPluginInstallResult> {
		const organizationId = assertSetupApplicationAccess(true)
		const entry = this.catalog.find(pluginName, appName)
		const loaded = this.management.findLoadedPlugin(pluginName, organizationId, true)
		if (!entry && !loaded) throw new BadRequestException(t('server-ai:Error.SetupApplicationNotListed'))
		const visible = await this.instances.findVisibleInOrganization(organizationId)
		const installed = visible.some(
			(item) => normalizePluginName(item.packageName ?? item.pluginName) === pluginName
		)
		const contribution =
			!installed && !loaded ? await this.marketplace.getContribution(pluginName, appName) : undefined
		return this.installer.install(
			pluginName,
			appName,
			contribution?.appConfig,
			entry?.pluginDependencies,
			entry?.version
		)
	}
}
