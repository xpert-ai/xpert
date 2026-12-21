import { ResourceCardActionReceipt } from '../../ai/resource-card-actions/action-receipt.entity'
import {
    OrganizationOnboarding,
    UserOrganizationOnboarding
} from '../../onboarding/organization/organization-onboarding.entity'
import { SKILL_GOVERNANCE_ENTITIES } from '../../skill-package/governance/skill-governance.entities'
import { AgentPluginPublication } from '../../agent-plugin/persistence/agent-plugin-publication.entity'
import { XpertProjectConfiguration } from '../../xpert-project/configuration/project-configuration.entity'
import { USER_NOTIFICATION_ENTITIES } from '../../user-notification/notification.entities'
import { ModelReplacementOperation } from '../../xpert/model-replacement/operation.entity'
import { CopilotRoleDefault } from '../../copilot/role-defaults/role-default.entity'
import { ArtifactReference } from '../../artifacts/library/artifact-reference.entity'
import { ArtifactUseGrant, ArtifactUseGrantAudit } from '../../artifacts/use-grants/artifact-use-grant.entity'
import { ResourceAnalysisExecution } from '../../artifacts/analysis/resource-analysis-execution.entity'
import { ContentResourceOperation } from '../../content-resource/catalog/content-operation.entity'
import { ContentEditorPreference } from '../../content-resource/catalog/editor-preference.entity'
import { ContentResourceEntry } from '../../content-resource/catalog/content-entry.entity'
import { ThreadControlProjection } from '../../chat-conversation/control-view/thread-control-projection.entity'
import { McpRemoteOperation } from '../../mcp-consumer/execution/mcp-operation.entity'
import { ExecutionControl } from '../../execution-control/execution-control.entity'
import { contentDocumentEntities } from '../../content-resource/documents/entities'
import { AnalyticsDefinition, AnalyticsDefinitionVersion } from '../../analytics/analytics-definition.entity'
import { TemplatePublicationEntity } from '../../xpert-template/lifecycle/template-publication.entity'
import { ProjectPipelineEntities } from '../../xpert-project/pipeline/persistence/pipeline.entity'
import { TemplateUpgradeEntity } from '../../xpert/template-lifecycle/template-upgrade.entity'
import { TemplateInstallationEntity } from '../../plugin-resource/template-installation/template-installation.entity'
import { McpAppHistory } from '../../mcp-app-runtime/mcp-app-history.entity'
import { FollowUpTimer } from '../../agent-event/follow-up-timer.entity'
import { AGENT_EVENT_ENTITIES } from '../../agent-event/agent-event.entity'
import { GROUP_ENTITIES } from '../../chat-group/group.entities'
import { RealtimeVoiceSession, RealtimeVoiceTask, RealtimeVoiceTurn } from '../../realtime-voice/voice.entity'
import { ModelExecutionReconciliation } from '../../model-execution/execution-reconciliation.entity'
import {
    AgentInvocationEntity,
    AgentRuntimeBindingEntity,
    AgentInvocationEventEntity,
    AgentInvocationWaitEntity
} from '../../agent-invocation/invocation.entity'
import { InvocationActivityItem, InvocationActivityState } from '../../agent-invocation/activity/activity.entity'
import { AgentRuntimeDelivery, AgentRuntimeInbox } from '../../handoff/runtime-messaging/runtime-message.entity'
import { SandboxJobEntity } from '../../sandbox/sandbox-job/sandbox-job.entity'
import { SandboxManagedServiceEntity } from '../../sandbox/sandbox-managed-service.entity'
import { AGENT_EVOLUTION_ENTITIES } from '../../agent-evolution/entities'
import { ChatConversationReadState } from '../../chat-conversation/conversation-read-state.entity'
import { CollaborationDocument } from '../../collaboration/entities/collaboration-document.entity'
import { CollaborationUpdate } from '../../collaboration/entities/collaboration-update.entity'
import {
    ConversationFileLink,
    FileArtifact,
    FileChunk,
    FileCitationAnchor,
    FileEmbedding
} from '../../file-understanding/entities'
import { McpAppAudit } from '../../mcp-app-runtime/mcp-app-audit.entity'
import { McpConsumerOAuthCredential } from '../../mcp-consumer/auth/mcp-consumer-oauth-credential.entity'
import { McpConsumerOAuthSession } from '../../mcp-consumer/auth/mcp-consumer-oauth-session.entity'
import { PromptWorkflow } from '../../prompt-workflow/prompt-workflow.entity'
import { XpertAccessRequest } from '../../xpert-marketplace/xpert-access-request.entity'
import { AutoTask } from '../../xpert-task/auto-task.entity'
import { AutoTaskTemplate } from '../../xpert-task/auto-task-template.entity'
import { ScheduleNote } from '../../xpert-task/schedule-note.entity'
import { ModelExecutionGrant, CliSession } from '../../model-execution/execution.entity'
import { ShellCliExecution, ShellProcessExecution } from '../../shell-execution/shell-execution.entity'
import {
    DesktopShellDevice,
    DesktopShellGrant,
    DesktopShellOperation
} from '../../desktop-shell/desktop-shell.entities'
import { KnowledgebaseTag } from '../../knowledgebase/tags/knowledgebase-tag.entity'
import { KnowledgeDocumentTag } from '../../knowledgebase/tags/document-tag.entity'
import { KnowledgeIdentity } from '../../knowledgebase/identity/knowledge-identity.entity'
import { KnowledgeIdentityObservation } from '../../knowledgebase/identity/knowledge-identity-observation.entity'
import { ModelUsageDeliveryReceipt } from '../../copilot-usage/model-usage/model-usage-delivery-receipt.entity'
import { KnowledgeGraphEntityContribution, KnowledgeGraphRelationContribution } from '../../graphrag/entities'
import {
    KnowledgeDocumentDeletionIntent,
    KnowledgeDocumentDeletionCleanupReceipt,
    KnowledgeDocumentPublicationAttempt,
    KnowledgeDocumentPublicationAttemptSource
} from '../../knowledge-document/deletion'
import { MCP_PUBLICATION_ENTITIES } from '../../mcp-publication/entities'
import {
    KnowledgeWikiJob,
    KnowledgeWikiModelInvocation,
    KnowledgeWikiPageEvidenceEntity,
    KnowledgeWikiPageLinkEntity,
    KnowledgeWikiPageContribution,
    KnowledgeWikiPageReduceInputSource,
    KnowledgeWikiPageReduceInput,
    KnowledgeWikiPageVersion,
    KnowledgeWikiPage,
    KnowledgeWikiProjectionState,
    KnowledgeWikiSourceMapResult,
    KnowledgeWikiSourceState,
    KnowledgeWikiFolder,
    KnowledgeWikiPlacement,
    KnowledgeWikiTaxonomy
} from '../../knowledgebase/wiki/entities'
import {
    ChatConversation,
    ChatConversationThread,
    RunDisplaySnapshotEntity,
    ChatConversationGoal,
    ChatMessage,
    ChatMessageFeedback,
    FileAsset,
    Copilot,
    CopilotModel,
    CopilotCheckpoint,
    CopilotCheckpointWrites,
    CopilotKnowledge,
    CopilotOrganization,
    CopilotUser,
    CopilotProvider,
    CopilotProviderModel,
    CopilotStore,
    Knowledgebase,
    KnowledgeDocument,
    KnowledgeDocumentPage,
    KnowledgeDocumentChunk,
    KnowledgebaseTask,
    KnowledgeRetrievalLog,
    KnowledgeGraphCommunity,
    KnowledgeGraphEntity,
    KnowledgeGraphIndexJob,
    KnowledgeGraphMention,
    KnowledgeGraphRelation,
    Xpert,
    XpertFrequentQuestionCache,
    XpertAgent,
    XpertAgentExecution,
    XpertTemplate,
    XpertTool,
    XpertToolset,
    XpertTask,
    ScheduledTaskExecution,
    XpertTaskTemplate,
    XpertWorkspace,
    Connector,
    ConnectorOAuthSession,
    ConnectorPersonalAccount,
    ConnectorPersonalGrant,
    ConnectorRuntimeAudit,
    XpertProject,
    XpertProjectMembership,
    XpertProjectInvitation,
    XpertProjectTask,
    XpertProjectTaskStep,
    XpertProjectTaskLog,
    XpertProjectVCS,
    XpertProjectPlan,
    XpertProjectMilestone,
    XpertProjectActivity,
    XpertProjectAsset,
    XpertProjectAutomation,
    XpertProjectAutomationRun,
    XpertProjectTaskConversation,
    XpertProjectTaskExecution,
    XpertProjectSprint,
    XpertProjectSwimlane,
    XpertTable,
    Environment,
    SkillRepository,
    SkillRepositoryIndex,
    SkillPackage,
    AgentPluginPackage,
    AgentResourceBinding,
    PluginResourceInstallation,
    PluginApplicationInstallation,
    AssistantAppointment,
    AppPlatformDelivery,
    AppPlatformStorageObject,
    AppPlatformStorageRoot,
    PlatformResourceBinding,
    PlatformToolsetBinding,
    McpRuntimeInstanceEntity,
    AssistantBinding,
    AssistantBindingUserPreference,
    AssistantUserPreference,
    Artifact,
    ArtifactVersion,
    ArtifactDraft,
    ArtifactLink,
    ArtifactAccessLog,
    ModelAccessRequest,
    UserModelGrant,
    ModelAccessEvent,
    MembershipPlan,
    UserMembership,
    MembershipPointLedger,
    MembershipPeriod,
    ModelGatewayPublication,
    ModelGatewayApiKey,
    ModelGatewaySettings,
    ModelGatewayCall
} from './internal'

export const ALL_AI_ENTITIES = [
    OrganizationOnboarding,
    UserOrganizationOnboarding,
    AgentPluginPublication,
    ...USER_NOTIFICATION_ENTITIES,
    ContentResourceEntry,
    ContentResourceOperation,
    ContentEditorPreference,
    ThreadControlProjection,
    ExecutionControl,
    ...contentDocumentEntities,
    AnalyticsDefinition,
    AnalyticsDefinitionVersion,
    ...ProjectPipelineEntities,
    TemplatePublicationEntity,
    TemplateUpgradeEntity,
    TemplateInstallationEntity,
    McpAppHistory,
    ...AGENT_EVENT_ENTITIES,
    ResourceCardActionReceipt,
    FollowUpTimer,
    ...GROUP_ENTITIES,
    RealtimeVoiceSession,
    RealtimeVoiceTask,
    RealtimeVoiceTurn,
    ModelExecutionReconciliation,
    AgentInvocationEntity,
    AgentRuntimeBindingEntity,
    AgentInvocationEventEntity,
    AgentInvocationWaitEntity,
    InvocationActivityItem,
    InvocationActivityState,
    AgentRuntimeDelivery,
    AgentRuntimeInbox,
    SandboxJobEntity,
    SandboxManagedServiceEntity,
    ...AGENT_EVOLUTION_ENTITIES,
    ...SKILL_GOVERNANCE_ENTITIES,
    ChatConversationReadState,
    CollaborationDocument,
    CollaborationUpdate,
    ConversationFileLink,
    FileArtifact,
    FileChunk,
    FileCitationAnchor,
    FileEmbedding,
    McpAppAudit,
    McpConsumerOAuthCredential,
    McpConsumerOAuthSession,
    PromptWorkflow,
    XpertAccessRequest,
    AutoTask,
    AutoTaskTemplate,
    ScheduleNote,
    DesktopShellDevice,
    DesktopShellGrant,
    DesktopShellOperation,
    ModelUsageDeliveryReceipt,
    KnowledgeGraphEntityContribution,
    KnowledgeGraphRelationContribution,
    KnowledgebaseTag,
    KnowledgeDocumentTag,
    KnowledgeDocumentDeletionIntent,
    KnowledgeDocumentDeletionCleanupReceipt,
    KnowledgeDocumentPublicationAttempt,
    KnowledgeDocumentPublicationAttemptSource,
    ...MCP_PUBLICATION_ENTITIES,
    McpRemoteOperation,
    KnowledgeIdentity,
    KnowledgeIdentityObservation,
    KnowledgeWikiJob,
    KnowledgeWikiModelInvocation,
    KnowledgeWikiPageEvidenceEntity,
    KnowledgeWikiPageLinkEntity,
    KnowledgeWikiPageContribution,
    KnowledgeWikiPageReduceInputSource,
    KnowledgeWikiPageReduceInput,
    KnowledgeWikiPageVersion,
    KnowledgeWikiPage,
    KnowledgeWikiProjectionState,
    KnowledgeWikiSourceMapResult,
    KnowledgeWikiSourceState,
    KnowledgeWikiFolder,
    KnowledgeWikiPlacement,
    KnowledgeWikiTaxonomy,
    ChatConversation,
    ChatConversationThread,
    RunDisplaySnapshotEntity,
    ChatConversationGoal,
    ChatMessage,
    ChatMessageFeedback,
    FileAsset,
    Copilot,
    CopilotRoleDefault,
    ModelReplacementOperation,
    CopilotModel,
    CopilotKnowledge,
    CopilotOrganization,
    CopilotUser,
    CopilotCheckpoint,
    CopilotCheckpointWrites,
    CopilotProvider,
    CopilotProviderModel,
    CopilotStore,
    Knowledgebase,
    KnowledgeDocument,
    KnowledgeDocumentPage,
    KnowledgeDocumentChunk,
    KnowledgebaseTask,
    KnowledgeRetrievalLog,
    KnowledgeGraphCommunity,
    KnowledgeGraphEntity,
    KnowledgeGraphIndexJob,
    KnowledgeGraphMention,
    KnowledgeGraphRelation,
    Xpert,
    XpertFrequentQuestionCache,
    XpertAgent,
    XpertAgentExecution,
    XpertTemplate,
    XpertTool,
    XpertToolset,
    XpertTask,
    ScheduledTaskExecution,
    XpertTaskTemplate,
    XpertWorkspace,
    Connector,
    ConnectorOAuthSession,
    ConnectorPersonalAccount,
    ConnectorPersonalGrant,
    ConnectorRuntimeAudit,
    XpertProject,
    XpertProjectMembership,
    XpertProjectInvitation,
    XpertProjectTask,
    XpertProjectTaskStep,
    XpertProjectTaskLog,
    XpertProjectVCS,
    XpertProjectPlan,
    XpertProjectMilestone,
    XpertProjectActivity,
    XpertProjectAsset,
    XpertProjectAutomation,
    XpertProjectAutomationRun,
    XpertProjectTaskConversation,
    XpertProjectTaskExecution,
    XpertProjectConfiguration,
    XpertProjectSprint,
    XpertProjectSwimlane,
    XpertTable,
    Environment,
    SkillRepository,
    SkillRepositoryIndex,
    SkillPackage,
    AgentPluginPackage,
    AgentResourceBinding,
    PluginResourceInstallation,
    PluginApplicationInstallation,
    AssistantAppointment,
    AppPlatformDelivery,
    AppPlatformStorageObject,
    AppPlatformStorageRoot,
    PlatformResourceBinding,
    PlatformToolsetBinding,
    McpRuntimeInstanceEntity,
    AssistantBinding,
    AssistantBindingUserPreference,
    AssistantUserPreference,
    ArtifactReference,
    ArtifactUseGrant,
    ArtifactUseGrantAudit,
    ResourceAnalysisExecution,
    Artifact,
    ArtifactVersion,
    ArtifactDraft,
    ArtifactLink,
    ArtifactAccessLog,
    ModelAccessRequest,
    UserModelGrant,
    ModelAccessEvent,
    MembershipPlan,
    UserMembership,
    MembershipPointLedger,
    MembershipPeriod,
    ModelGatewayPublication,
    ModelGatewayApiKey,
    ModelGatewaySettings,
    ModelGatewayCall,
    ModelExecutionGrant,
    ShellCliExecution,
    ShellProcessExecution,
    CliSession
]
