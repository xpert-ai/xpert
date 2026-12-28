import { McpAccessActions } from '../mcp-consumer/discovery/access-actions'
import { McpAccessWorkflow } from '../mcp-consumer/discovery/access-workflow'
import { RuntimeModule } from '../shared/runtime/runtime.module'
import { ConnectorModule } from '../connector/connector.module'
import { McpAccessWidgetModule } from '../mcp-consumer/discovery/access-widgets'
import { McpDiscoveryHandler } from '../mcp-consumer/discovery/discovery.handler'
import { McpDiscoveryController } from '../mcp-consumer/discovery/discovery.controller'
import { McpSetupController } from '../mcp-consumer/mcp-setup.controller'
import { McpSetupService } from '../mcp-consumer/mcp-setup.service'
import { ActorTokenRuntimeModule, RedisModule, TenantModule, TaskControlModule, User } from '@xpert-ai/server-core'
import { McpRemoteOperation } from '../mcp-consumer/execution/mcp-operation.entity'
import { McpUpgradeController } from '../mcp-consumer/upgrade/mcp-upgrade.controller'
import { McpUpgradeService } from '../mcp-consumer/upgrade/mcp-upgrade.service'
import { McpOperationStore } from '../mcp-consumer/execution/mcp-operation.store'
import { McpOperationService } from '../mcp-consumer/execution/mcp-operation.service'
import { McpOperationTransport } from '../mcp-consumer/execution/mcp-operation.transport'
import { RestClientRuntimeService } from './runtime/rest-client-runtime.service'
import { RestClientTransport } from './runtime/rest-client.transport'
import { McpAppHistory } from '../mcp-app-runtime/mcp-app-history.entity'
import { McpAppHistoryStoreService } from '../mcp-app-runtime/mcp-app-history-store.service'
import { McpAppHistoryService } from '../mcp-app-runtime/mcp-app-history.service'
import { Module, forwardRef } from '@nestjs/common'
import { DiscoveryModule, RouterModule } from '@nestjs/core'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ToolsetRegistry, XpertToolProviderCoordinator } from '@xpert-ai/plugin-sdk'
import { CopilotModule } from '../copilot/copilot.module'
import { XpertWorkspaceModule } from '../xpert-workspace'
import { CommandHandlers } from './commands/handlers'
import { QueryHandlers } from './queries/handlers'
import { XpertToolsetController } from './xpert-toolset.controller'
import { XpertToolset } from './xpert-toolset.entity'
import { XpertToolsetService } from './xpert-toolset.service'
import { XpertAgentModule } from '../xpert-agent'
import { McpAppsController } from './mcp-apps.controller'
import { McpAppsService } from './mcp-apps.service'
import { McpRuntimeController } from './mcp-runtime.controller'
import { McpRuntimeAuditService } from './mcp-runtime-audit.service'
import { McpRuntimeInstanceEntity } from './mcp-runtime-instance.entity'
import { PluginResourceInstallation } from '../plugin-resource/plugin-resource-installation.entity'
import { ChatMessageModule } from '../chat-message'
import { ToolRuntimeService } from '../tool-runtime'
import { McpCapabilityCatalog } from '../mcp-publication/entities/mcp-capability-catalog.entity'
import { McpPublicationCapability } from '../mcp-publication/entities/mcp-publication-capability.entity'
import { McpSubscriptionService } from '../mcp-publication/mcp-subscription.service'
import {
    McpAppAudit,
    McpAppAuditService,
    McpAppInstanceStoreService,
    McpAppToolApprovalService
} from '../mcp-app-runtime'
import {
    McpConsumerOAuthController,
    McpConsumerOAuthCredential,
    McpConsumerOAuthService,
    McpConsumerOAuthSession
} from '../mcp-consumer/auth'
import { McpConsumerCapabilitiesController, McpConsumerCapabilitiesService } from '../mcp-consumer'
import { McpClientConnectionService } from '../mcp-consumer/runtime/mcp-client-connection.service'
import { McpClientRuntimeService } from '../mcp-consumer/runtime/mcp-client-runtime.service'
import { WorkspaceToolsetsManagementMiddleware } from './plugins/workspace-toolsets-management'
import { WorkspaceToolsetsManagementService } from './workspace-toolsets-management.service'
import { XpertModule } from '../xpert/xpert.module'

@Module({
    imports: [
        TaskControlModule,
        ActorTokenRuntimeModule,
        RouterModule.register([{ path: '/xpert-toolset', module: XpertToolsetModule }]),
        TypeOrmModule.forFeature([
            XpertToolset,
            User,
            McpRemoteOperation,
            McpRuntimeInstanceEntity,
            PluginResourceInstallation,
            McpCapabilityCatalog,
            McpPublicationCapability,
            McpAppAudit,
            McpAppHistory,
            McpConsumerOAuthCredential,
            McpConsumerOAuthSession
        ]),
        DiscoveryModule,
        McpAccessWidgetModule,
        forwardRef(() => RuntimeModule),
        forwardRef(() => ConnectorModule),
        RedisModule,
        TenantModule,
        CqrsModule,
        forwardRef(() => CopilotModule),
        ChatMessageModule,
        forwardRef(() => XpertWorkspaceModule),
        forwardRef(() => XpertAgentModule),
        forwardRef(() => XpertModule)
    ],
    controllers: [
        McpDiscoveryController,
        McpUpgradeController,
        McpSetupController,
        XpertToolsetController,
        McpAppsController,
        McpRuntimeController,
        McpConsumerOAuthController,
        McpConsumerCapabilitiesController
    ],
    providers: [
        McpDiscoveryHandler,
        McpAccessWorkflow,
        McpAccessActions,
        McpSetupService,
        McpUpgradeService,
        McpOperationStore,
        McpOperationService,
        McpOperationTransport,
        XpertToolsetService,
        McpAppsService,
        McpRuntimeAuditService,
        McpAppAuditService,
        McpAppHistoryStoreService,
        McpAppHistoryService,
        McpAppInstanceStoreService,
        McpAppToolApprovalService,
        McpConsumerOAuthService,
        McpConsumerCapabilitiesService,
        McpClientRuntimeService,
        RestClientRuntimeService,
        RestClientTransport,
        McpClientConnectionService,
        McpSubscriptionService,
        WorkspaceToolsetsManagementMiddleware,
        WorkspaceToolsetsManagementService,
        ToolRuntimeService,
        ToolsetRegistry,
        XpertToolProviderCoordinator,
        ...QueryHandlers,
        ...CommandHandlers
    ],
    exports: [
        McpAppsService,
        XpertToolsetService,
        ToolRuntimeService,
        ToolsetRegistry,
        McpConsumerOAuthService,
        McpConsumerCapabilitiesService,
        McpSubscriptionService,
        WorkspaceToolsetsManagementService
    ]
})
export class XpertToolsetModule {}
