import { Inject, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { middlewareViewLease } from './view-middleware-lease'
import { middlewareParent } from './caller-capabilities'
import { ActorTokenRuntimeService } from '@xpert-ai/server-core'
import { AgentInvocationFactoryService } from '../../agent-invocation/invocation-factory.service'
import { ConnectorService } from '../../connector/connector.service'
import { KnowledgeDocumentVisualAssetsRuntimeService } from '../../knowledge-document/visual-assets-runtime.service'
import { bindWorkspaceAccess } from '../agent/middleware-runtime/workspace-access'
import { scopedPipelineCommands } from '../agent/middleware-runtime/pipeline-commands'
import {
    AgentInvocationRuntimeCapability,
    ConnectorActionsRuntimeCapability,
    ActorTokenRuntimeCapability,
    AgentMiddlewareRuntimeApi,
    AgentMiddlewareRuntimeScope,
    ArtifactsRuntimeCapability,
    CollaborationRuntimeCapability,
    ConnectorRuntimeCapability,
    ConversationRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    FileRuntimeCapability,
    ExecutionObservabilityRuntimeCapability,
    ExecutionReviewRuntimeCapability,
    KnowledgeDocumentVisualAssetsRuntimeCapability,
    ProjectPipelineCommandsRuntimeCapability,
    RequestContext,
    SkillEngineeringRuntimeCapability,
    ToolImagesRuntimeCapability,
    type RuntimeCapabilityReader,
    WorkspaceFilesRuntimeCapability,
    XPERT_RUNTIME_CAPABILITIES_TOKEN
} from '@xpert-ai/plugin-sdk'
import { ArtifactsService } from '../../artifacts/artifacts.service'
import { ConnectorActionsRuntimeService } from '../../connector/connector-actions.service'
import { CollaborationService } from '../../collaboration/collaboration.service'
import type { ConnectorGraphGrants } from '../agent/connector-runtime'
import { resolveAgentExecutionScope, type AuthorizedMiddlewareView } from '../agent/middleware-runtime/execution-scope'
import { WorkspaceFilesRuntimeCapabilityService } from './workspace-files-runtime-capability.service'
import { FileRuntimeService } from '../../file-understanding/runtime/file-runtime.service'
import { ModelRuntimeService } from './model-runtime.service'
import { normalizeOptionalString } from './runtime-input'
import { createToolImagesApi } from './tool-images-runtime'
import { ExecutionReviewService } from '../../agent-evolution/execution-review/execution-review.service'
import { ExecutionObservationService } from '../../xpert-agent-execution/observability/observation.service'
import { ConversationRuntimeService } from '../../chat-conversation/conversation-runtime'
import type { ConversationTurn } from '../../chat-conversation/conversation-turn'
import { scopedSkillEngineeringApi } from '../../skill-package/governance/skill-invocation'

// Bind domain APIs to each invocation. Only inherited plugin operations use the caller's registry.
@Injectable()
export class RuntimeService {
    get api(): AgentMiddlewareRuntimeApi {
        return this.createScopedApi()
    }

    constructor(
        private readonly modelRuntime: ModelRuntimeService,
        private readonly fileRuntime: FileRuntimeService,
        private readonly workspaceFiles: WorkspaceFilesRuntimeCapabilityService,
        private readonly artifacts: ArtifactsService,
        private readonly collaboration: CollaborationService,
        @Inject(XPERT_RUNTIME_CAPABILITIES_TOKEN)
        private readonly callerCapabilities: RuntimeCapabilityReader,
        @Inject(ActorTokenRuntimeService)
        private readonly actorTokens: Pick<ActorTokenRuntimeService, 'createScopedApi'>,
        @Inject(ConnectorService)
        private readonly connectors: Pick<ConnectorService, 'createScopedApi' | 'resolveSelectedRuntimeBindings'>,
        @Inject(KnowledgeDocumentVisualAssetsRuntimeService)
        private readonly visualAssets: Pick<KnowledgeDocumentVisualAssetsRuntimeService, 'createScopedApi'>,
        @Inject(AgentInvocationFactoryService)
        private readonly invocations: Pick<AgentInvocationFactoryService, 'createScopedApi'>,
        @Inject(ExecutionObservationService)
        private readonly executionObservation: Pick<ExecutionObservationService, 'createScopedApi'>,
        @Inject(ExecutionReviewService) private readonly reviews: Pick<ExecutionReviewService, 'forView'>,
        @Inject(ConversationRuntimeService) private readonly conversations: Pick<ConversationRuntimeService, 'forTurn'>,
        private readonly commands: CommandBus,
        @Inject(ConnectorActionsRuntimeService)
        private readonly connectorActions: Pick<ConnectorActionsRuntimeService, 'createScopedApi'>
    ) {}

    resolveSelectedConnectorRuntimeBindings(scope: AgentMiddlewareRuntimeScope) {
        return this.connectors.resolveSelectedRuntimeBindings(scope.connectorBindingIds, scope)
    }

    createScopedApi(
        scope: AgentMiddlewareRuntimeScope = {},
        authorizedView?: AuthorizedMiddlewareView & { draftConnectors?: ConnectorGraphGrants },
        conversationTurn?: ConversationTurn,
        source: 'host' | 'plugin' = 'host'
    ): AgentMiddlewareRuntimeApi {
        const lease = middlewareViewLease(source)
        scope = {
            ...scope,
            connectorBindingIds: [...(scope.connectorBindingIds ?? [])],
            connectorProviders: [...(scope.connectorProviders ?? [])]
        }
        const workspaceFilesApi = hasBoundRuntimeWorkspaceScope(scope)
            ? this.workspaceFiles.createScopedApi(scope)
            : null
        const artifactsApi = this.artifacts.createScopedApi({
            ...scope,
            organizationId: scope.organizationId ?? RequestContext.getOrganizationId()
        })
        const collaborationApi = this.collaboration.createScopedApi(scope)
        const actorTokenApi = this.actorTokens.createScopedApi({ ...scope, act: { sub: 'xpert_agent' } })
        const connectorScope = source === 'host' ? scope : {}
        const connectorApi = this.connectors.createScopedApi(connectorScope)
        const draft = source === 'host' ? authorizedView?.draftConnectors : undefined
        const capabilities = new DefaultRuntimeCapabilityRegistry(
            [
                ['platform.middleware.mcp-apps', { version: 1 }],
                [ActorTokenRuntimeCapability, actorTokenApi],
                [FileRuntimeCapability, this.fileRuntime.createScopedApi(scope)],
                [ExecutionObservabilityRuntimeCapability, this.executionObservation.createScopedApi(scope)],
                [ConnectorRuntimeCapability, connectorApi],
                [ConnectorActionsRuntimeCapability, this.connectorActions.createScopedApi(connectorScope, draft)],
                [ArtifactsRuntimeCapability, artifactsApi],
                [CollaborationRuntimeCapability, collaborationApi]
            ],
            middlewareParent(this.callerCapabilities)
        )
        if (source === 'host' && !authorizedView?.draftConnectors)
            bindWorkspaceAccess(capabilities, this.callerCapabilities, scope)
        const pipelines = this.callerCapabilities.get(ProjectPipelineCommandsRuntimeCapability)
        if (pipelines && scope.projectId)
            capabilities.register(
                ProjectPipelineCommandsRuntimeCapability,
                scopedPipelineCommands(pipelines, this.commands, scope, conversationTurn)
            )
        const skills = this.callerCapabilities.get(SkillEngineeringRuntimeCapability)
        if (skills)
            capabilities.register(
                SkillEngineeringRuntimeCapability,
                scopedSkillEngineeringApi(skills, () => resolveAgentExecutionScope(scope))
            )
        if (conversationTurn)
            capabilities.register(ConversationRuntimeCapability, this.conversations.forTurn(conversationTurn))
        const reviewApi = this.reviews.forView(scope, authorizedView)
        if (reviewApi) capabilities.register(ExecutionReviewRuntimeCapability, reviewApi)
        capabilities.register(AgentInvocationRuntimeCapability, this.invocations.createScopedApi(scope))
        if (workspaceFilesApi) {
            capabilities.register(WorkspaceFilesRuntimeCapability, workspaceFilesApi)
            capabilities.register(
                ToolImagesRuntimeCapability,
                createToolImagesApi({
                    resolveScope: () => {
                        const execution = resolveAgentExecutionScope(scope)
                        return {
                            ...execution,
                            tenantId: execution.tenantId ?? RequestContext.currentTenantId(),
                            organizationId: execution.organizationId ?? RequestContext.getOrganizationId(),
                            userId: execution.userId ?? RequestContext.currentUserId()
                        }
                    },
                    createArtifacts: (execution) => this.artifacts.createScopedApi(execution),
                    createFiles: (execution) => this.workspaceFiles.createScopedApi({ ...scope, ...execution })
                })
            )
            capabilities.register(
                KnowledgeDocumentVisualAssetsRuntimeCapability,
                this.visualAssets.createScopedApi(scope, {
                    workspaceFiles: workspaceFilesApi,
                    resolveExecutionScope: () => resolveAgentExecutionScope(scope)
                })
            )
        }

        const runtime = {
            getDefaultChatModel: () => this.modelRuntime.getDefaultChatModel(scope),
            createModelClient: (copilotModel, options) =>
                this.modelRuntime.createModelClient(copilotModel, options, scope, true),
            getModelProvider: (provider) => this.modelRuntime.getModelProvider(provider, scope),
            wrapWorkflowNodeExecution: (...args) => this.modelRuntime.wrapWorkflowNodeExecution(...args),
            emitMiddlewareEvent: (...args) => this.modelRuntime.emitMiddlewareEvent(...args),
            capabilities
        } satisfies AgentMiddlewareRuntimeApi
        return lease ? lease(runtime) : runtime
    }
}

/** Workspace capabilities are safe only when the host binds a concrete data owner. */
function hasBoundRuntimeWorkspaceScope(scope: AgentMiddlewareRuntimeScope) {
    return Boolean(
        normalizeOptionalString(scope.projectId) ||
        normalizeOptionalString(scope.xpertId) ||
        (scope.catalog === 'users' && normalizeOptionalString(scope.userId) && scope.scopeId === scope.userId)
    )
}
