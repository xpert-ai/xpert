import { AssistantDslService } from './assistant-creation/dsl.service'
import { PublicSessionModule } from '../authorization/public-session/public-session.module'
import { ConnectorModule } from '../connector/connector.module'
import { SkillRepositoryModule } from '../skill-repository/skill-repository.module'
import { CreationCapability } from './assistant-creation/creation.capability'
import { CreationService } from './assistant-creation/creation.service'
import { CreationMiddleware } from './assistant-creation/creation.middleware'
import { AuthoringResources } from './assistant-creation/authoring-resources.service'
import { AuthoringTools } from './assistant-creation/authoring'
import { ReceiptProvider } from './assistant-creation/receipt.provider'
import { AssistantSettingsAccessPolicy } from './assistant-settings/settings-access.policy'
import { AssistantSettingsViewProvider } from './assistant-settings/settings.provider'
import { AssistantSettingsService } from './assistant-settings/settings.service'
import { SettingsGraphService } from './assistant-settings/graph.service'
import { McpBindingController } from './mcp-binding.controller'
import { ChatAppController } from './chat-app/chat-app.controller'
import { WorkbenchNavigationController } from './workbench-navigation/workbench-navigation.controller'
import { AssistantWorkbenchEntryHandler } from './workbench-navigation/queries/assistant-workbench-entry.query'
import { StudioMemoryHostDefinition } from '../view-extension/hosts/studio-memory-host.definition'
import { AssistantPrincipalModule } from './assistant-principal/assistant-principal.module'
import { AssistantApiKeyController } from './assistant-principal/assistant-api-key.controller'
import { ModelReplacementOperation } from './model-replacement/operation.entity'
import { ModelReplacementService } from './model-replacement/replacement.service'
import { ModelReplacementController } from './model-replacement/replacement.controller'
import { AuthorizeAssistantMcpHandler } from './mcp-access/authorize-assistant-mcp.handler'
import { AssistantMiddlewareAccessService } from './middleware-access/assistant-middleware-access.service'
import { ResolvePublishedAgentHandler } from './published-agent/resolve-published-agent.query'
import { PublishedAgentContextHandler } from './published-agent/published-agent-context.query'
import { GetAccessiblePublishedXpertHandler } from './published-agent/get-accessible-published-xpert.query'
import { AssistantSharingModule } from './sharing/sharing.module'
import { AssistantSettingsManagementService } from './assistant-settings/management.service'
import { AssistantEnvironmentViewProvider } from './assistant-environment/environment-view.provider'
import { AssistantEnvironmentViewService } from './assistant-environment/environment-view.service'
import { AssistantSharingController } from './sharing/sharing.controller'
import { TemplateAuthoring } from './template-lifecycle/template-authoring'
import { XpertPublicationPersistence } from './publication/publication-persistence'
import { XpertPublicationController } from './publication/publication.controller'
import { TemplatePublicationService } from './template-lifecycle/template-publication.service'
import { TemplateUpgradeService } from './template-lifecycle/template-upgrade.service'
import { TemplateLifecycleController } from './template-lifecycle/template-lifecycle.controller'
import { AssistantTemplateSetupController } from './template-setup/template-setup.controller'
import { AssistantTemplateSetupService } from './template-setup/template-setup.service'
import { AssistantManagementController } from './configuration/assistant-management.controller'
import { AssistantConfigurationController } from './configuration/assistant-configuration.controller'
import { AssistantAppearanceController } from './assistant-appearance/assistant-appearance.controller'
import { AssistantAppearanceService } from './assistant-appearance/assistant-appearance.service'
import { AssistantConfigurationService } from './configuration/assistant-configuration.service'
import { AssistantTriggerController } from './configuration/assistant-trigger.controller'
import { AssistantTriggerService } from './configuration/assistant-trigger.service'
import { forwardRef, Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DiscoveryModule, RouterModule } from '@nestjs/core'
import {
    ApiKeyModule,
    BusinessArea,
    RedisModule,
    StorageFileModule,
    IntegrationModule,
    TenantModule,
    UserGroupModule,
    UserModule
} from '@xpert-ai/server-core'
import { XpertController } from './xpert.controller'
import { XpertAccessController } from './published-access/http/index'
import { Xpert } from './xpert.entity'
import { XpertService } from './xpert.service'
import { CommandHandlers } from './commands/handlers/index'
import { KnowledgebaseModule } from '../knowledgebase'
import { QueryHandlers } from './queries/handlers/index'
import { XpertAgentModule } from '../xpert-agent'
import { XpertWorkspaceModule } from '../xpert-workspace'
import { CopilotCheckpointModule } from '../copilot-checkpoint'
import { CopilotStoreModule } from '../copilot-store/copilot-store.module'
import { CopilotUsageModule } from '../copilot-usage/copilot-usage.module'
import { AnonymousStrategy } from './auth/anonymous.strategy'
import { EnvironmentModule } from '../environment'
import { WorkflowTriggerRegistry } from '@xpert-ai/plugin-sdk'
import { SandboxModule } from '../sandbox/sandbox.module'
import { HandoffQueueModule } from '../handoff/message-queue.module'
import { XpertTriggerBootstrapRecoveryService } from './jobs/trigger-bootstrap-recovery.service'
import { XpertToolsetModule } from '../xpert-toolset'
import {
    XpertProfileController,
    XpertTagUsageController,
    XpertProfileIndicatorsService,
    XpertProfileIdentityService
} from './profile/index'
import { AssistantBindingModule } from '../assistant-binding/assistant-binding.module'
import { AgentViewHostDefinition } from '../view-extension/hosts/agent-view-host.definition'
import { ExecutionObservationModule } from '../xpert-agent-execution/observability/observation.module'
import { AgentEvolutionModule } from '../agent-evolution/agent-evolution.module'
import { SkillGovernanceModule } from '../skill-package/governance/skill-governance.module'
import { ViewMiddlewareRuntimeService } from '../view-extension/view-middleware-runtime.service'
import { RuntimeModule } from '../shared/runtime/runtime.module'
import { SkillPackageModule } from '../skill-package'
import { XpertTemplateModule } from '../xpert-template/xpert-template.module'
import { PromptWorkflowModule } from '../prompt-workflow'
import { RuntimeCapabilitiesService } from './runtime-capabilities/runtime-capabilities.service'
import { PublicRuntimeCapabilitiesService } from './runtime-capabilities/public-runtime-capabilities.service'
import { SkillPackage } from '../skill-package/skill-package.entity'
import { RuntimeCommandService } from './runtime-capabilities/runtime-command.service'
import { SseStreamModule } from '../shared/stream'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { ChatConversationModule } from '../chat-conversation'
import { ChatMessage } from '../chat-message/chat-message.entity'
import { XpertFrequentQuestionCache, XpertFrequentQuestionsService } from './frequent-questions/index'
import { XpertPrincipalService } from './assistant-principal/index'
import { ScheduleTriggerStrategies } from './plugins'
import { XpertTemplateWorkspaceInitializer } from './assistant-template/index'
import { ModelAccessModule } from '../model-access'
import { XpertModelAccessValidator } from './model-validation/index'
import { AssistantModelSelectionService } from './model-selection/index'
import { XpertWorkspaceFilesService, AssistantFilesService } from './assistant-files/index'
import { AssistantUserPreference, AssistantUserPreferenceService } from './user-preferences/index'
import { XpertProjectModule } from '../xpert-project/project.module'
import { WorkspaceFilesRuntimeModule } from '../shared/runtime/workspace-files-runtime.module'
import { XpertTriggerConnectionController, XpertTriggerConnectionService } from './trigger-connection/index'
import { ApplicationRuntimeModule } from '../plugin-resource/application-runtime/application-runtime.module'
import { ViewCapabilityStrategyRegistry } from '../view-extension/view-capability-strategy.registry'
import { WorkspaceXpertsManagementMiddleware } from './plugins/workspace-xperts-management'
import { WorkspaceXpertsManagementService } from './workspace-xperts-management.service'

@Module({
    imports: [
        AssistantPrincipalModule,
        RouterModule.register([{ path: '/xpert', module: XpertModule }]),
        ApiKeyModule,
        TypeOrmModule.forFeature([
            ModelReplacementOperation,
            Xpert,
            BusinessArea,
            ChatConversation,
            ChatMessage,
            XpertFrequentQuestionCache,
            AssistantUserPreference,
            SkillPackage
        ]),
        AssistantSharingModule,
        DiscoveryModule,
        StorageFileModule,
        ConnectorModule,
        ExecutionObservationModule,
        AgentEvolutionModule,
        forwardRef(() => SkillGovernanceModule),
        SkillRepositoryModule,
        IntegrationModule,
        TenantModule,
        PublicSessionModule,
        CqrsModule,
        RedisModule,
        forwardRef(() => KnowledgebaseModule),
        forwardRef(() => XpertAgentModule),
        forwardRef(() => XpertToolsetModule),
        forwardRef(() => UserGroupModule),
        forwardRef(() => UserModule),
        forwardRef(() => XpertWorkspaceModule),
        forwardRef(() => EnvironmentModule),
        forwardRef(() => AssistantBindingModule),
        XpertTemplateModule,
        forwardRef(() => SkillPackageModule),
        PromptWorkflowModule,
        ModelAccessModule,
        WorkspaceFilesRuntimeModule,
        forwardRef(() => RuntimeModule),
        ApplicationRuntimeModule,
        SandboxModule,
        CopilotCheckpointModule,
        CopilotStoreModule,
        CopilotUsageModule,
        HandoffQueueModule,
        forwardRef(() => ChatConversationModule),
        SseStreamModule,
        forwardRef(() => XpertProjectModule)
    ],
    controllers: [
        AssistantApiKeyController,
        ChatAppController,
        WorkbenchNavigationController,
        ModelReplacementController,
        AssistantSharingController,
        XpertPublicationController,
        TemplateLifecycleController,
        AssistantTemplateSetupController,
        AssistantTriggerController,
        AssistantConfigurationController,
        AssistantManagementController,
        AssistantAppearanceController,
        XpertTriggerConnectionController,
        XpertProfileController,
        XpertTagUsageController,
        McpBindingController,
        XpertController,
        XpertAccessController
    ],
    providers: [
        AssistantWorkbenchEntryHandler,
        ModelReplacementService,
        AuthorizeAssistantMcpHandler,
        ResolvePublishedAgentHandler,
        PublishedAgentContextHandler,
        GetAccessiblePublishedXpertHandler,
        XpertPublicationPersistence,
        TemplateAuthoring,
        TemplatePublicationService,
        TemplateUpgradeService,
        AssistantTemplateSetupService,
        AssistantAppearanceService,
        AssistantTriggerService,
        CreationCapability,
        CreationService,
        CreationMiddleware,
        AuthoringResources,
        AuthoringTools,
        ReceiptProvider,
        AssistantSettingsAccessPolicy,
        AssistantSettingsViewProvider,
        AssistantEnvironmentViewProvider,
        AssistantEnvironmentViewService,
        AssistantSettingsManagementService,
        AssistantSettingsService,
        SettingsGraphService,
        AssistantDslService,
        AssistantConfigurationService,
        XpertService,
        XpertTriggerConnectionService,
        XpertTriggerBootstrapRecoveryService,
        AnonymousStrategy,
        WorkflowTriggerRegistry,
        AgentViewHostDefinition,
        StudioMemoryHostDefinition,
        ViewMiddlewareRuntimeService,
        ViewCapabilityStrategyRegistry,
        WorkspaceXpertsManagementMiddleware,
        WorkspaceXpertsManagementService,
        XpertProfileIdentityService,
        XpertProfileIndicatorsService,
        XpertPrincipalService,
        RuntimeCommandService,
        RuntimeCapabilitiesService,
        PublicRuntimeCapabilitiesService,
        XpertFrequentQuestionsService,
        XpertTemplateWorkspaceInitializer,
        XpertModelAccessValidator,
        XpertWorkspaceFilesService,
        AssistantFilesService,
        AssistantUserPreferenceService,
        AssistantModelSelectionService,
        AssistantMiddlewareAccessService,
        ...ScheduleTriggerStrategies,
        ...CommandHandlers,
        ...QueryHandlers
    ],
    exports: [
        AssistantSharingModule,
        WorkspaceXpertsManagementService,
        XpertWorkspaceFilesService,
        AssistantFilesService,
        XpertService,
        XpertPrincipalService,
        XpertProfileIdentityService,
        XpertTemplateWorkspaceInitializer,
        AssistantUserPreferenceService,
        AssistantModelSelectionService
    ]
})
export class XpertModule {}
