import { ApplicationManagementController } from './application-management/application-management.controller'
import { ApplicationManagementService } from './application-management/application-management.service'
import { AssistantSharingModule } from '../xpert/sharing/sharing.module'
import { Organization } from '@xpert-ai/server-core'
import { NotificationChannelsModule } from '../user-notification/channels/notification-channels.module'
import { ApplicationNotificationsService } from './application-setup/application-notifications.service'
import { ApplicationModelReaderService } from './application-setup/application-model-reader.service'
import { BusinessAreaModule } from '@xpert-ai/server-core'
import { ApplicationModelSetupController } from './application-setup/application-model-setup.controller'
import { ApplicationModelSetupService } from './application-setup/application-model-setup.service'
import { AnalyticsDefinitionModule } from '../analytics/analytics-definition.module'
import { ApplicationKnowledgebasesService } from './application/application-knowledgebases.service'
import { ApplicationSystemIntegrationService } from './application/application-system-integration.service'
import { ActorTokenRuntimeModule, AnalyticsModule, Integration, IntegrationModule } from '@xpert-ai/server-core'
import { PlatformUpdateService } from './app-platform/platform-update.service'
import { PlatformEmbeddingMigrationService } from './app-platform/platform-embedding-migration.service'
import { ApplicationUpdateService } from './application-update/application-update.service'
import { ApplicationInitializationLocks } from './application/application-initialization-locks'
import { BullModule } from '@nestjs/bull'
import { MembershipModule } from '../membership/membership.module'
import { AppPlatformDelivery } from './app-platform/app-platform-delivery.entity'
import { AppPlatformService, APP_PLATFORM_QUEUE } from './app-platform/app-platform.service'
import { AppPlatformController } from './app-platform/app-platform.controller'
import { AppPlatformWorker } from './app-platform/app-platform.worker'
import { PlatformMaintenanceActorService } from './app-platform/platform-maintenance-actor.service'
import { PlatformModelsService } from './app-platform/platform-models.service'
import { PlatformProvisionerService } from './app-platform/platform-provisioner.service'
import { ApplicationAccessService } from './application/application-access.service'
import { PrepareTemplateExecutionHandler } from './commands/handlers/prepare-template-execution.handler'
import { AssistantTemplateToolsetBinder } from './commands/assistant-template-toolset-binder.service'
import { ReconcileTemplateSkillReferencesHandler } from './template-installation/reconcile-template-skills.handler'
import { XpertAgentModule } from '../xpert-agent/xpert-agent.module'
import { SandboxModule } from '../sandbox/sandbox.module'
import {
    PrepareAssistantDefinitionHandler,
    InstallAssistantDefinitionDependenciesHandler
} from './template-installation/assistant-definition-import.handler'
import { TemplateDependencyInstaller } from './template-installation/template-dependency-installer.service'
import {
    TemplateReadinessService,
    InspectTemplateReadinessHandler,
    AssertAssistantTemplateDependenciesHandler
} from './template-installation/template-readiness.service'
import { TemplateInstallationController } from './template-installation/template-installation.controller'
import { TemplateInstallationService } from './template-installation/template-installation.service'
import { TemplateInstallationEntity } from './template-installation/template-installation.entity'
import { TemplateInstallationLocks } from './template-installation/template-installation-locks'
import { PluginApplicationSuiteService } from './application-suite/plugin-application-suite.service'
import { PluginApplicationConnectorsService } from './application-connectors/plugin-application-connectors.service'
import { PluginApplicationToolsetsService } from './application-toolsets/plugin-application-toolsets.service'
import { ConnectorModule } from '../connector/connector.module'
import { Connector } from '../connector/connector.entity'
import { OrganizationSettingsService } from './application-setup/organization-settings.service'
import { PluginApplicationSetupService } from './application-setup/plugin-application-setup.service'
import { TenantModule } from '@xpert-ai/server-core'
import { forwardRef, Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { EnvironmentModule } from '../environment'
import { SkillPackageModule } from '../skill-package'
import { SkillPackage } from '../skill-package/skill-package.entity'
import { XpertModule } from '../xpert'
import { XpertTemplateModule } from '../xpert-template/xpert-template.module'
import { XpertTool } from '../xpert-tool/xpert-tool.entity'
import { XpertToolset } from '../xpert-toolset/xpert-toolset.entity'
import { XpertToolsetModule } from '../xpert-toolset'
import { AssertAppPlatformUploadHandler } from './app-platform/app-platform-upload.handler'
import {
    CheckStorageQuotaHandler,
    RequestStorageUsageRefreshHandler,
    StorageQuotaAccountResolver
} from './app-platform/storage/platform-storage-budget.handler'
import { PlatformStorageUsageService } from './app-platform/storage/platform-storage-usage.service'
import { PlatformStorageDatabaseService } from './app-platform/storage/platform-storage-database.service'
import { AppPlatformStorageObject, AppPlatformStorageRoot } from './app-platform/storage/platform-storage-object.entity'
import { XpertWorkspaceModule } from '../xpert-workspace'
import { XpertWorkspace } from '../xpert-workspace/workspace.entity'
import { KnowledgebaseModule } from '../knowledgebase/management/knowledgebase.module'
import { Knowledgebase } from '../knowledgebase/persistence/knowledgebase.entity'
import { ApplicationPrimaryDefaults } from './application/application-primary-defaults'
import { ModelAccessModule } from '../model-access/model-access.module'
import { CopilotModule } from '../copilot/copilot.module'
import { Xpert } from '../xpert/xpert.entity'
import { ApplicationRoleSharingController } from './role-sharing/role-sharing.controller'
import { PluginApplicationController } from './application/plugin-application.controller'
import { AssistantAppointmentModule } from '../assistant-appointment/assistant-appointment.module'
import { PluginApplicationInstallation } from './plugin-application-installation.entity'
import { ApplicationAssistantModelsService } from './application/application-assistant-models.service'
import { PluginApplicationService } from './application/plugin-application.service'
import { PluginTemplateInstallHandler } from './commands/install-template.handler'
import { PluginTemplateSyncDependenciesHandler } from './commands/sync-template-dependencies.handler'
import { PluginHooksMiddleware } from './hooks/plugin-hooks.middleware'
import { PluginResourceController } from './plugin-resource.controller'
import { PluginResourceInstallation } from './plugin-resource-installation.entity'
import { PluginResourceInstallerService } from './installation/plugin-resource-installer.service'
import { CommandHandlers } from './commands/handlers/index'
import { QueryHandlers } from './queries/handlers/index'
import { McpPublicationModule } from '../mcp-publication'
import { McpPublication } from '../mcp-publication/entities/mcp-publication.entity'
import { McpPublicationAccess } from '../mcp-publication/entities/mcp-publication-access.entity'
import { PluginMcpServerService } from './mcp/plugin-mcp-server.service'
import { PreparePluginTestAccessHandler } from './commands/handlers/prepare-plugin-test-access.handler'

@Module({
    imports: [
        NotificationChannelsModule,
        BusinessAreaModule,
        ActorTokenRuntimeModule,
        AnalyticsModule,
        forwardRef(() => IntegrationModule),
        AnalyticsDefinitionModule,
        TypeOrmModule.forFeature([Integration]),
        BullModule.registerQueue({ name: APP_PLATFORM_QUEUE }),
        MembershipModule,
        forwardRef(() => XpertAgentModule),
        forwardRef(() => SandboxModule),
        TypeOrmModule.forFeature([
            AppPlatformDelivery,
            AppPlatformStorageObject,
            AppPlatformStorageRoot,
            PluginResourceInstallation,
            TemplateInstallationEntity,
            PluginApplicationInstallation,
            Organization,
            SkillPackage,
            XpertToolset,
            XpertTool,
            XpertWorkspace,
            Knowledgebase,
            Xpert,
            Connector,
            McpPublication,
            McpPublicationAccess
        ]),
        TenantModule,
        CqrsModule,
        ConnectorModule,
        EnvironmentModule,
        forwardRef(() => XpertModule),
        XpertTemplateModule,
        AssistantAppointmentModule,
        AssistantSharingModule,
        forwardRef(() => SkillPackageModule),
        forwardRef(() => XpertToolsetModule),
        forwardRef(() => XpertWorkspaceModule),
        forwardRef(() => KnowledgebaseModule),
        CopilotModule,
        ModelAccessModule,
        McpPublicationModule
    ],
    controllers: [
        ApplicationManagementController,
        ApplicationModelSetupController,
        PluginResourceController,
        PluginApplicationController,
        ApplicationRoleSharingController,
        TemplateInstallationController,
        AppPlatformController
    ],
    providers: [
        ApplicationManagementService,
        ApplicationNotificationsService,
        ApplicationModelSetupService,
        ApplicationModelReaderService,
        AssertAppPlatformUploadHandler,
        CheckStorageQuotaHandler,
        RequestStorageUsageRefreshHandler,
        StorageQuotaAccountResolver,
        PlatformStorageDatabaseService,
        PlatformStorageUsageService,
        PlatformUpdateService,
        PlatformEmbeddingMigrationService,
        AppPlatformService,
        AppPlatformWorker,
        PlatformMaintenanceActorService,
        PlatformModelsService,
        PlatformProvisionerService,
        ApplicationInitializationLocks,
        ApplicationUpdateService,
        ApplicationAccessService,
        PrepareTemplateExecutionHandler,
        ReconcileTemplateSkillReferencesHandler,
        AssistantTemplateToolsetBinder,
        PrepareAssistantDefinitionHandler,
        InstallAssistantDefinitionDependenciesHandler,
        TemplateDependencyInstaller,
        TemplateReadinessService,
        InspectTemplateReadinessHandler,
        AssertAssistantTemplateDependenciesHandler,
        TemplateInstallationService,
        TemplateInstallationLocks,
        OrganizationSettingsService,
        ApplicationKnowledgebasesService,
        ApplicationSystemIntegrationService,
        PluginApplicationSetupService,
        PluginApplicationConnectorsService,
        PluginApplicationToolsetsService,
        PluginApplicationSuiteService,
        PluginResourceInstallerService,
        PluginMcpServerService,
        PreparePluginTestAccessHandler,
        PluginApplicationService,
        ApplicationAssistantModelsService,
        ApplicationPrimaryDefaults,
        PluginHooksMiddleware,
        PluginTemplateInstallHandler,
        PluginTemplateSyncDependenciesHandler,
        ...CommandHandlers,
        ...QueryHandlers
    ],
    exports: [
        ApplicationManagementService,
        ApplicationModelSetupService,
        PluginResourceInstallerService,
        PluginMcpServerService,
        PluginApplicationService,
        OrganizationSettingsService,
        ApplicationNotificationsService
    ]
})
export class PluginResourceModule {}
