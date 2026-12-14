import { PublicPluginViews } from './public-plugin-views'
import { CqrsModule } from '@nestjs/cqrs'
import { Global, Module } from '@nestjs/common'
import { DiscoveryModule, RouterModule } from '@nestjs/core'
import { VIEW_EXTENSION_CACHE_SERVICE_TOKEN, ViewExtensionProviderRegistry } from '@xpert-ai/plugin-sdk'
import { IntegrationModule } from '../integration/integration.module'
import { IntegrationViewHostDefinition } from './hosts/integration-view-host.definition'
import { ViewHostDefinitionRegistry } from './host-definition.registry'
import { IntegrationViewHostCacheSubscriber } from './subscribers/integration-view-host-cache.subscriber'
import { ViewExtensionCacheService } from './view-extension.cache.service'
import { ViewExtensionController } from './view-extension.controller'
import { ViewExtensionPermissionService } from './view-extension.permission.service'
import { ViewExtensionService } from './view-extension.service'

@Global()
@Module({
	imports: [
		CqrsModule,
		RouterModule.register([{ path: '/view-hosts', module: ViewExtensionModule }]),
		DiscoveryModule,
		IntegrationModule
	],
	controllers: [ViewExtensionController],
	providers: [
		ViewExtensionProviderRegistry,
		ViewHostDefinitionRegistry,
		PublicPluginViews,
		ViewExtensionPermissionService,
		ViewExtensionCacheService,
		{ provide: VIEW_EXTENSION_CACHE_SERVICE_TOKEN, useExisting: ViewExtensionCacheService },
		ViewExtensionService,
		IntegrationViewHostDefinition,
		IntegrationViewHostCacheSubscriber
	],
	exports: [
		ViewHostDefinitionRegistry,
		PublicPluginViews,
		ViewExtensionService,
		ViewExtensionCacheService,
		VIEW_EXTENSION_CACHE_SERVICE_TOKEN,
		ViewExtensionPermissionService
	]
})
export class ViewExtensionModule {}
