import { aiAuthorization } from './authorization/ai-authorization'
import { SkillGovernanceModule } from './skill-package/governance/skill-governance.module'
import { AgentEventModule } from './agent-event/agent-event.module'
import { UserNotificationModule } from './user-notification/notification.module'
import { ConversationArtifactPluginModule } from './ai/conversation-sharing/conversation-artifact-plugin.module'
import { ManualRetentionModule } from './data-retention/manual-retention.module'
import { AnalyticsDefinitionModule } from './analytics/analytics-definition.module'
import { ModelExecutionModule } from './model-execution/model-execution.module'
import { DesktopShellModule } from './desktop-shell/desktop-shell.module'
import { UserModule } from '@xpert-ai/server-core'
import { Module, forwardRef } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { AIModule } from './ai'
import { AssistantBindingModule } from './assistant-binding'
import { ChatModule } from './chat'
import { ChatConversationModule } from './chat-conversation'
import { ConversationBranchModule } from './chat-conversation/conversation-branch/conversation-branch.module'
import { ConversationMapModule } from './chat-conversation/conversation-map/conversation-map.module'
import { ChatMessageModule } from './chat-message'
import { ChatMessageFeedbackModule } from './chat-message-feedback'
import { ConnectorModule } from './connector/connector.module'
import { CopilotModule } from './copilot'
import { CopilotCheckpointModule } from './copilot-checkpoint'
import { CopilotKnowledgeModule } from './copilot-knowledge'
import { CopilotModelModule } from './copilot-model'
import { CopilotOrganizationModule } from './copilot-organization'
import { CopilotProviderModule } from './copilot-provider'
import { CopilotStoreModule } from './copilot-store/copilot-store.module'
import { CopilotUsageModule } from './copilot-usage'
import { CopilotUserModule } from './copilot-user'
import { EventHandlers } from './core/events'
import { GraphragModule } from './graphrag/graphrag.module'
import { KnowledgeDocumentModule } from './knowledge-document/index'
import { KnowledgebaseModule } from './knowledgebase/index'
import { KnowledgeWikiModule } from './knowledgebase/wiki'
import { RagWebModule } from './rag-web/rag-web.module'
import { SandboxModule } from './sandbox/sandbox.module'
import { XpertModule } from './xpert'
import { EnterpriseChatkitModule } from './xpert/enterprise-chatkit/index'
import { XpertAgentExecutionModule } from './xpert-agent-execution'
import { XpertAgentModule } from './xpert-agent/index'
import { XpertMiddlewareModule } from './xpert-middleware'
import { XpertMarketplaceModule } from './xpert-marketplace'
import { XpertProjectModule } from './xpert-project/project.module'
import { XpertTaskModule } from './xpert-task'
import { XpertTemplateModule } from './xpert-template/xpert-template.module'
import { XpertToolModule } from './xpert-tool/index'
import { XpertToolsetModule } from './xpert-toolset/index'
import { XpertWorkspaceModule } from './xpert-workspace'
import { WorkspaceManagementWorkbenchModule } from './xpert-workspace/views/workbench/workspace-management-workbench.module'
import { CommandHandlers } from './shared'
import { PluginRuntimeModule } from './shared/runtime/runtime.module'
import { RagVStoreModule } from './rag-vstore'
import { EnvironmentModule } from './environment'
import { XpertTableModule } from './xpert-table'
import { HandoffQueueModule } from './handoff/message-queue.module'
import { SkillRepositoryIndexModule, SkillRepositoryModule } from './skill-repository'
import { SkillPackageModule } from './skill-package'
import { PromptWorkflowModule } from './prompt-workflow'
import { PluginResourceModule } from './plugin-resource'
import { OnboardingModule } from './onboarding'
import { FileUploadTargetsModule } from './shared'
import { InitializationModule } from './initialization/initialization.module'
import { ViewHostCacheSubscriber } from './view-extension/view-host-cache.subscriber'
import { VolumeModule } from './shared/volume'
import { FileMemoryModule } from './file-memory'
import { FileUnderstandingModule } from './file-understanding'
import { MetricsModule } from './metrics'
import { MobileModule } from './mobile'
import { MembershipModule } from './membership'
import { ModelAccessModule } from './model-access'
import { ModelGatewayModule } from './model-gateway'
import { ArtifactsModule } from './artifacts'
import { CollaborationModule } from './collaboration'
import { ContentResourceModule } from './content-resource/content-resource.module'
import { WorkspaceFileAccessModule } from './workspace-file-access'
import { AgentEvolutionModule } from './agent-evolution'
import { McpPublicationModule } from './mcp-publication'

import { AgentPluginModule } from './agent-plugin/agent-plugin.module'

@Module({
    imports: [
        aiAuthorization,
        UserNotificationModule,
        forwardRef(() => CqrsModule),
        forwardRef(() => UserModule),
        PluginRuntimeModule,
        AssistantBindingModule,
        ChatModule,
        ChatConversationModule,
        ConversationBranchModule,
        ConversationMapModule,
        ChatMessageModule,
        ChatMessageFeedbackModule,
        ConnectorModule,
        CopilotCheckpointModule,
        AIModule,
        CopilotModule,
        CopilotModelModule,
        CopilotKnowledgeModule,
        CopilotUserModule,
        CopilotOrganizationModule,
        CopilotProviderModule,
        CopilotStoreModule,
        CopilotUsageModule,
        EnvironmentModule,
        GraphragModule,
        HandoffQueueModule,
        AgentEventModule,
        FileUploadTargetsModule,
        MetricsModule,
        VolumeModule,
        FileMemoryModule,
        FileUnderstandingModule,
        MembershipModule,
        ModelAccessModule,
        ModelGatewayModule,
        ManualRetentionModule,
        ModelExecutionModule,
        MobileModule,
        DesktopShellModule,
        XpertModule,
        EnterpriseChatkitModule,
        XpertAgentModule,
        XpertMiddlewareModule,
        XpertMarketplaceModule,
        XpertAgentExecutionModule,
        XpertToolModule,
        XpertToolsetModule,
        XpertWorkspaceModule,
        WorkspaceManagementWorkbenchModule,
        XpertProjectModule,
        XpertTemplateModule,
        XpertTaskModule,
        XpertTableModule,
        SkillRepositoryModule,
        SkillRepositoryIndexModule,
        SkillPackageModule,
        SkillGovernanceModule,
        PluginResourceModule,
        OnboardingModule,
        AgentPluginModule,
        PromptWorkflowModule,
        InitializationModule,
        KnowledgebaseModule,
        KnowledgeWikiModule,
        KnowledgeDocumentModule,
        RagVStoreModule,
        RagWebModule,
        SandboxModule,
        ArtifactsModule,
        ConversationArtifactPluginModule,
        AnalyticsDefinitionModule,
        CollaborationModule,
        ContentResourceModule,
        WorkspaceFileAccessModule,
        AgentEvolutionModule,
        McpPublicationModule
    ],
    controllers: [],
    providers: [...EventHandlers, ...CommandHandlers, ViewHostCacheSubscriber]
})
export class ServerAIModule {}
