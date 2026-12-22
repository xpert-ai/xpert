import { ConfigService } from '@xpert-ai/server-config'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { MulterModule } from '@nestjs/platform-express'
import { ServeStaticModule, ServeStaticModuleOptions } from '@nestjs/serve-static'
import { RouterModule } from '@nestjs/core'
import { AppController } from './app.controller'
import { AppService } from './app.service'
import { AuthModule } from './auth/auth.module'
import { CoreModule } from './core/core.module'
import { CountryModule } from './country/country.module'
import { CurrencyModule } from './currency/currency.module'
import { CustomSmtpModule } from './custom-smtp/custom-smtp.module'
import { EmailTemplateModule } from './email-template/email-template.module'
import { EmailModule } from './email/email.module'
import { EmployeeModule } from './employee/employee.module'
import { FeatureModule } from './feature/feature.module'
import { FileStorageModule } from './file/file-storage/file-storage.module'
import { FileUploadModule } from './file/file-upload/file-upload.module'
import { resolveServeStaticPath } from './helper'
import { HomeModule } from './home/home.module'
import { InviteModule } from './invite/invite.module'
import { LanguageModule } from './language/language.module'
import { OrganizationContactModule } from './organization-contact/organization-contact.module'
import { OrganizationLanguageModule } from './organization-language/organization-language.module'
import { OrganizationModule } from './organization/organization.module'
import { RolePermissionModule } from './role-permission/role-permission.module'
import { RoleModule } from './role/role.module'
import { StorageFileModule } from './storage-file/storage-file.module'
import { TagModule } from './tags/tag.module'
import { TenantSettingModule } from './tenant/tenant-setting'
import { TenantModule } from './tenant/tenant.module'
import { UserOrganizationModule } from './user-organization/user-organization.module'
import { UserGroupModule } from './user-group/user-group.module'
import { UserModule } from './user/index'
import { IntegrationModule } from './integration/integration.module'
import { ClientApiKeyService } from './client/client-api-key.service'
import { ApiKeyModule } from './api-key/api-key.module'
import { HealthModule } from './health'
import { ViewExtensionModule } from './view-extension/view-extension.module'
import { AccountBindingModule } from './account-binding'
import { PluginWebhookCredentialService } from './plugin/plugin-webhook-credential.service'
import { PLUGIN_WEBHOOK_CREDENTIAL_SERVICE_TOKEN } from './plugin/plugin-webhook.tokens'
import { PLUGIN_WEBHOOK_AUTH_SERVICE_TOKEN } from '@xpert-ai/plugin-sdk'
import { ManagedConnectionModule } from './managed-connection'
import { ManagedQueueModule } from './managed-queue'
import { RuntimeControlModule } from './runtime-control'
import { ReferralModule } from './referral'
import { DataSourceModule } from './data-source'
import { AnalyticsModule } from './analytics/analytics.module'
import { DataSourceTypeModule } from './data-source-type'
import { BusinessAreaModule } from './business-area'

@Module({
	imports: [
		ServeStaticModule.forRootAsync({
			useFactory: async (configService: ConfigService): Promise<ServeStaticModuleOptions[]> => {
				return await resolveServeStaticPath(configService)
			},
			inject: [ConfigService],
			imports: []
		}),
		MulterModule.register(),
		RouterModule.register([
			{
				path: '',
				children: [{ path: '/', module: HomeModule }]
			}
		]),
		RuntimeControlModule,
		ReferralModule,
		HealthModule,
		CqrsModule,
		CoreModule,
		FileStorageModule,
		AuthModule,
		ApiKeyModule,
		AccountBindingModule,
		ViewExtensionModule,
		UserModule,
		TenantModule,
		EmployeeModule,
		TenantSettingModule,
		EmailModule,
		EmailTemplateModule,
		CountryModule,
		CurrencyModule,
		FeatureModule,
		FileUploadModule,
		RolePermissionModule,
		RoleModule,
		OrganizationModule,
		UserOrganizationModule,
		UserGroupModule,
		OrganizationContactModule,
		OrganizationLanguageModule,
		TagModule,
		InviteModule,
		CustomSmtpModule,
		LanguageModule,
		StorageFileModule,
		IntegrationModule,
		ManagedConnectionModule,
		ManagedQueueModule,
		DataSourceTypeModule,
		DataSourceModule,
		AnalyticsModule,
		BusinessAreaModule
	],
	controllers: [AppController],
	providers: [
		AppService,
		ClientApiKeyService,
		PluginWebhookCredentialService,
		{
			provide: PLUGIN_WEBHOOK_CREDENTIAL_SERVICE_TOKEN,
			useExisting: PluginWebhookCredentialService
		},
		{
			provide: PLUGIN_WEBHOOK_AUTH_SERVICE_TOKEN,
			useExisting: PluginWebhookCredentialService
		}
	],
	exports: [ClientApiKeyService]
})
export class ServerAppModule {}
