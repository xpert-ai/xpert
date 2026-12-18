import { MarketplaceApplicationsController } from './marketplace/applications/marketplace-applications.controller'
import { MarketplaceApplicationsService } from './marketplace/applications/marketplace-applications.service'
import { ApplicationPluginInstaller } from './application-dependencies/application-plugin-installer.service'
import { ApplicationPluginSource } from './application-dependencies/application-plugin-source.service'
import { PluginPublicationRecovery } from './installation/plugin-publication-recovery.service'
import { SetupApplicationCatalog } from './setup-applications/setup-application-catalog'
import { SetupApplicationMarketplace } from './setup-applications/setup-application-marketplace.service'
import { runPluginStartupStep } from './plugin-startup-step'
import { ConfigModule, ConfigService, getConfig } from '@xpert-ai/server-config'
import { DynamicModule, Global, Inject, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { DiscoveryModule, ModuleRef } from '@nestjs/core'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import {
	ACCOUNT_BINDING_PERMISSION_SERVICE_TOKEN,
	BOUND_IDENTITY_LOGIN_PERMISSION_SERVICE_TOKEN,
	INTEGRATION_PERMISSION_SERVICE_TOKEN,
	PLUGIN_WEBHOOK_AUTH_SERVICE_TOKEN,
	PLUGIN_CONFIG_RESOLVER_TOKEN,
	PluginLifecycleMethods,
	SSO_BINDING_PERMISSION_SERVICE_TOKEN,
	StrategyBus,
	XpertToolProviderRegistry,
	USER_PERMISSION_SERVICE_TOKEN
} from '@xpert-ai/plugin-sdk'
import chalk from 'chalk'
import { PluginController } from './plugin.controller'
import { getPluginModules, hasLifecycleMethod, loaded } from './plugin.helper'
import { PluginUninstallService } from './uninstall/plugin-uninstall.service'
import { PluginManagementService } from './plugin-management.service'
import { PluginConfigResolver, PluginConfigResolverProvider } from './plugin-config.resolver'
import { CommandHandlers } from './commands/handlers'
import { QueryHandlers } from './queries/handlers'
import { LOADED_PLUGINS } from './types'
import { PluginInstance } from './plugin-instance.entity'
import { PluginInstanceService } from './plugin-instance.service'
import { PluginMarketplacePublicSnapshot } from './marketplace/plugin-marketplace-public-snapshot.entity'
import { PluginMarketplaceRegistryItem } from './marketplace/plugin-marketplace-registry-item.entity'
import { PluginMarketplaceSource } from './marketplace/plugin-marketplace-source.entity'
import { PluginMarketplaceService } from './marketplace/plugin-marketplace.service'
import { RedisModule } from '../core/redis/redis.module'
import { PluginMarketplaceSharedCache } from './marketplace/plugin-marketplace-shared-cache'
import { PluginMarketplaceController } from './marketplace/plugin-marketplace.controller'
import { PluginMarketplacePublicController } from './marketplace/plugin-marketplace-public.controller'
import {
	PluginAccountBindingPermissionService,
	PluginBoundIdentityLoginPermissionService,
	PluginIntegrationPermissionService,
	PluginSsoBindingPermissionService,
	PluginUserPermissionService
} from './permissions'
import { PLUGIN_WEBHOOK_CREDENTIAL_SERVICE_TOKEN } from './plugin-webhook.tokens'
import { RuntimeControlModule } from '../runtime-control/runtime-control.module'
import { PluginRuntimeStateService } from './plugin-runtime-state.service'
import { PluginSchemaSyncService } from './plugin-schema-sync.service'
import { runShutdownStep } from '../runtime-control/shutdown-step'
import { Integration } from '../integration/integration.entity'
import { PluginConfigurationReader } from './configuration/plugin-configuration-reader.service'

@Global()
@Module({
	imports: [
		ConfigModule,
		RedisModule,
		DiscoveryModule,
		RuntimeControlModule,
		TypeOrmModule.forFeature([
			PluginInstance,
			PluginMarketplaceSource,
			PluginMarketplacePublicSnapshot,
			PluginMarketplaceRegistryItem,
			Integration
		]),
		CqrsModule
	],
	controllers: [
		MarketplaceApplicationsController,
		PluginController,
		PluginMarketplacePublicController,
		PluginMarketplaceController
	],
	exports: [
		StrategyBus,
		XpertToolProviderRegistry,
		PluginConfigResolver,
		PluginManagementService,
		PLUGIN_CONFIG_RESOLVER_TOKEN,
		PLUGIN_WEBHOOK_AUTH_SERVICE_TOKEN,
		LOADED_PLUGINS
	],
	providers: [
		SetupApplicationCatalog,
		SetupApplicationMarketplace,
		MarketplaceApplicationsService,
		ApplicationPluginInstaller,
		ApplicationPluginSource,
		PluginPublicationRecovery,
		{ provide: LOADED_PLUGINS, useValue: loaded },
		PluginConfigResolverProvider,
		{
			provide: BOUND_IDENTITY_LOGIN_PERMISSION_SERVICE_TOKEN,
			useExisting: PluginBoundIdentityLoginPermissionService
		},
		{
			provide: SSO_BINDING_PERMISSION_SERVICE_TOKEN,
			useExisting: PluginSsoBindingPermissionService
		},
		{
			provide: ACCOUNT_BINDING_PERMISSION_SERVICE_TOKEN,
			useExisting: PluginAccountBindingPermissionService
		},
		{ provide: INTEGRATION_PERMISSION_SERVICE_TOKEN, useExisting: PluginIntegrationPermissionService },
		{
			provide: PLUGIN_WEBHOOK_AUTH_SERVICE_TOKEN,
			useFactory: (moduleRef: ModuleRef) => ({
				validateWebhookSecret: async (input: any) => {
					const service = moduleRef.get<any>(PLUGIN_WEBHOOK_CREDENTIAL_SERVICE_TOKEN, {
						strict: false
					})
					return service.validateWebhookSecret(input)
				}
			}),
			inject: [ModuleRef]
		},
		{ provide: USER_PERMISSION_SERVICE_TOKEN, useExisting: PluginUserPermissionService },
		PluginConfigResolver,
		PluginInstanceService,
		PluginConfigurationReader,
		PluginMarketplaceService,
		PluginMarketplaceSharedCache,
		PluginManagementService,
		PluginBoundIdentityLoginPermissionService,
		PluginSsoBindingPermissionService,
		PluginAccountBindingPermissionService,
		PluginIntegrationPermissionService,
		PluginUserPermissionService,
		PluginUninstallService,
		PluginRuntimeStateService,
		PluginSchemaSyncService,
		StrategyBus,
		XpertToolProviderRegistry,
		...CommandHandlers,
		...QueryHandlers
	]
})
export class PluginModule implements OnModuleInit, OnModuleDestroy {
	/**
	 * Configure the plugin module with the provided options. This method is called by the `PluginModule.init()` method.
	 *
	 * @returns An object representing the plugin module.
	 */
	static init(): DynamicModule {
		// Retrieve your config (and plugins) from wherever they're defined
		const config = getConfig()

		return {
			module: PluginModule,
			imports: [...config.plugins]
		}
	}

	constructor(
		@Inject() private readonly moduleRef: ModuleRef,
		@Inject() private readonly configService: ConfigService,
		private readonly runtimeState: PluginRuntimeStateService,
		private readonly configurationReader: PluginConfigurationReader
	) {}

	/**
	 * Lifecycle hook called once the module has been initialized.
	 */
	async onModuleInit() {
		for (const item of loaded) {
			item.ctx.module = this.moduleRef
			item.ctx.readConfig = this.configurationReader.createReader(item)
		}

		await this.bootstrapPluginLifecycleMethods(
			'onPluginBootstrap',
			(instance: { constructor: { name?: string } }) => {
				const pluginName = instance.constructor.name || '(anonymous plugin)'
				console.log(chalk.white(`Bootstrapped Plugin [${pluginName}]`))
			}
		)
		await this.runtimeState.report()
	}

	/**
	 * Lifecycle hook called once the module is about to be destroyed.
	 */
	async onModuleDestroy() {
		await this.bootstrapPluginLifecycleMethods(
			'onPluginDestroy',
			(instance: { constructor: { name?: string } }) => {
				const pluginName = instance.constructor.name || '(anonymous plugin)'
				console.log(chalk.white(`Destroyed Plugin [${pluginName}]`))
			}
		)
	}

	/**
	 * Invokes a specified lifecycle method on each plugin module, optionally
	 * running a closure function afterward.
	 *
	 * @private
	 * @async
	 * @param {keyof PluginLifecycleMethods} lifecycleMethod - The name of the lifecycle method to invoke on each plugin.
	 * @param {(instance: any) => void} [closure] - An optional callback executed after the lifecycle method finishes on each plugin.
	 * @returns {Promise<void>} A Promise that resolves once all plugins have been processed.
	 */
	private async bootstrapPluginLifecycleMethods(
		lifecycleMethod: keyof PluginLifecycleMethods,
		closure?: (instance: any) => void
	): Promise<void> {
		// Retrieve all plugin modules based on the configuration
		const pluginsModules = getPluginModules(this.configService.plugins)

		// Loop through each plugin module asynchronously
		for await (const pluginModule of pluginsModules) {
			// A process must not advertise its plugin runtime as ready when Nest could not resolve the module.
			// Propagating the error keeps readiness closed and lets the restart coordinator fail the replacement.
			const pluginInstance: ClassDecorator = this.moduleRef.get(pluginModule, { strict: false })

			// If the plugin instance exists and it implements the specified lifecycle method, call it
			if (pluginInstance && hasLifecycleMethod(pluginInstance, lifecycleMethod)) {
				if (lifecycleMethod === 'onPluginDestroy') {
					// Bound each plugin hook so one stalled integration cannot prevent later cleanup.
					// The global process deadline still caps the sum of these sequential hooks.
					const status = await runShutdownStep(`plugin.${pluginModule.name}.destroy`, () =>
						pluginInstance[lifecycleMethod]()
					)
					if (status !== 'completed') continue
				} else {
					await runPluginStartupStep(pluginModule.name, lifecycleMethod, () =>
						pluginInstance[lifecycleMethod]()
					)
				}

				// Execute the closure function if provided
				if (typeof closure === 'function') {
					closure(pluginInstance)
				}
			}
		}
	}
}
