import { WorkspaceMcpCredentials } from './workspace-mcp-credentials'
import { McpConnectorsHandler } from './mcp-connectors.handler'
import { ConnectorOAuthLaunchController } from './oauth-launch/connector-oauth-launch.controller'
import { ConnectorOAuthLaunchService } from './oauth-launch/connector-oauth-launch.service'
import { RedisModule } from '@xpert-ai/server-core'
import { ConnectorDocumentsService } from './connector-documents.service'
import { ConnectorActionsRootApi, ConnectorActionsRuntimeService } from './connector-actions.service'
import { ResolveTemplateConnectorsHandler } from './template-connectors.handler'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { DiscoveryModule, RouterModule } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import { IntegrationModule, TenantModule, UserOrganizationModule } from '@xpert-ai/server-core'
import { ConnectorStrategyRegistry } from '@xpert-ai/plugin-sdk'
import { XpertWorkspaceModule } from '../xpert-workspace/workspace.module'
import { XpertWorkspace } from '../xpert-workspace/workspace.entity'
import { XpertProjectAccessModule } from '../xpert-project/project-access.module'
import { XpertProject } from '../xpert-project/entities/project.entity'
import { PluginApplicationInstallation } from '../plugin-resource/plugin-application-installation.entity'
import { ConnectorOAuthSession } from './connector-oauth-session.entity'
import { ConnectorPersonalAccount } from './connector-personal-account.entity'
import { ConnectorPersonalGrant } from './connector-personal-grant.entity'
import { ConnectorRuntimeAudit } from './connector-runtime-audit.entity'
import { ConnectorController } from './connector.controller'
import { Connector } from './connector.entity'
import { ConnectorService } from './connector.service'
import { ConnectorProviderService } from './connector-provider.service'
import { RuntimeCapabilityModule } from '../shared/runtime/runtime-capability.module'
import { ConnectorIntegrationController } from './integrations/connector-integration.controller'
import { ConnectorIntegrationService } from './integrations/connector-integration.service'
import { ConnectorActionsViewStrategy } from './connector-actions-view.strategy'
import { ConnectorCredentialViewStrategy } from './connector-credential-view.strategy'
import { WorkspaceConnectorsManagementService } from './workspace-connectors-management.service'
import { WorkspaceConnectorsManagementMiddleware } from './plugins/workspace-connectors-management'

@Module({
    imports: [
        RedisModule,
        RouterModule.register([{ path: '/connector', module: ConnectorModule }]),
        TypeOrmModule.forFeature([
            Connector,
            ConnectorOAuthSession,
            ConnectorPersonalAccount,
            ConnectorPersonalGrant,
            ConnectorRuntimeAudit,
            XpertProject,
            XpertWorkspace,
            PluginApplicationInstallation
        ]),
        TenantModule,
        IntegrationModule,
        UserOrganizationModule,
        DiscoveryModule,
        RuntimeCapabilityModule,
        CqrsModule,
        XpertWorkspaceModule,
        XpertProjectAccessModule
    ],
    controllers: [ConnectorIntegrationController, ConnectorController, ConnectorOAuthLaunchController],
    providers: [
        McpConnectorsHandler,
        WorkspaceMcpCredentials,
        ConnectorDocumentsService,
        ConnectorActionsRuntimeService,
        ConnectorActionsRootApi,
        ConnectorService,
        ConnectorOAuthLaunchService,
        ConnectorProviderService,
        ConnectorStrategyRegistry,
        ConnectorIntegrationService,
        ResolveTemplateConnectorsHandler,
        ConnectorActionsViewStrategy,
        ConnectorCredentialViewStrategy,
        WorkspaceConnectorsManagementService,
        WorkspaceConnectorsManagementMiddleware
    ],
    exports: [
        WorkspaceMcpCredentials,
        ConnectorService,
        ConnectorProviderService,
        ConnectorActionsRuntimeService,
        ConnectorStrategyRegistry,
        ConnectorOAuthLaunchService,
        WorkspaceConnectorsManagementService
    ]
})
export class ConnectorModule {}
