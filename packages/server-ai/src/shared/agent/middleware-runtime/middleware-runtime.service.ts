import { ICopilotModel, IXpertAgentExecution } from '@xpert-ai/contracts'
import { Inject, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { bindWorkspaceAccess, isWorkspaceAccessCapability } from './workspace-access'
import { scopedPipelineCommands } from './pipeline-commands'
import { ProjectPipelineCommandsRuntimeCapability } from '@xpert-ai/plugin-sdk'
import {
    ActorTokenRuntimeFactoryCapability,
    AgentInvocationRuntimeCapability,
    AgentRuntimeFactoryCapability,
    ConnectorRuntimeFactoryCapability,
    ConnectorActionsRuntimeCapability,
    KnowledgeDocumentVisualAssetsRuntimeFactoryCapability,
    ActorTokenRuntimeCapability,
    AgentMiddlewareEvent,
    AgentMiddlewareModelClient,
    AgentMiddlewareModelProviderConnection,
    AgentMiddlewareRuntimeApi,
    AgentMiddlewareRuntimeScope,
    AgentMiddlewareWrapWorkflowNodeExecutionParams,
    AgentMiddlewareWrapWorkflowNodeExecutionResult,
    ArtifactsRuntimeCapability,
    CollaborationRuntimeCapability,
    ConnectorRuntimeCapability,
    ConversationRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    FileRuntimeCapability,
    ExecutionObservabilityRuntimeCapability,
    ExecutionReviewRuntimeCapability,
    KnowledgeDocumentVisualAssetsRuntimeCapability,
    RequestContext,
    SkillEngineeringRuntimeCapability,
    ToolImagesRuntimeCapability,
    type RuntimeCapabilityKey,
    type RuntimeCapabilityRegistry,
    WorkspaceFilesRuntimeCapability,
    XPERT_RUNTIME_CAPABILITIES_TOKEN
} from '@xpert-ai/plugin-sdk'
import { ArtifactsService } from '../../../artifacts/artifacts.service'
import { ConnectorActionsRuntimeService } from '../../../connector/connector-actions.service'
import { CollaborationService } from '../../../collaboration/collaboration.service'
import type { ConnectorGraphGrants } from '../connector-runtime'
import { resolveAgentExecutionScope, type AuthorizedMiddlewareView } from './execution-scope'
import { WorkspaceFilesRuntimeCapabilityService } from '../../runtime/workspace-files-runtime-capability.service'
import { FileRuntimeService } from '../../../file-understanding/runtime/file-runtime.service'
import { AgentMiddlewareModelRuntimeService, type AgentMiddlewareRuntimeModelOptions } from './model-runtime.service'
import { normalizeOptionalString } from '../../runtime/runtime-input'
import { createToolImagesApi } from '../../runtime/tool-images-runtime'
import { ExecutionReviewService } from '../../../agent-evolution/execution-review/execution-review.service'
import { ExecutionObservationService } from '../../../xpert-agent-execution/observability/observation.service'
import { ConversationRuntimeService } from '../../../chat-conversation/conversation-runtime'
import type { ConversationTurn } from '../../../chat-conversation/conversation-turn'
import { scopedSkillEngineeringApi } from '../../../skill-package/governance/skill-invocation'

export type { AgentMiddlewareRuntimeModelOptions } from './model-runtime.service'

/**
 * Stable facade that assembles invocation-scoped middleware capabilities.
 * Domain behavior lives in focused runtime services so this class only owns
 * capability composition and scope-specific host integrations.
 * Shared domain capabilities are inherited from the platform registry.
 */
@Injectable()
export class AgentMiddlewareRuntimeService {
    // Do not capture the first caller identity on this shared facade or resolve factories before discovery.
    get api(): AgentMiddlewareRuntimeApi {
        return this.createScopedApi()
    }

    constructor(
        private readonly modelRuntime: AgentMiddlewareModelRuntimeService,
        private readonly fileRuntime: FileRuntimeService,
        private readonly workspaceFiles: WorkspaceFilesRuntimeCapabilityService,
        private readonly artifacts: ArtifactsService,
        private readonly collaboration: CollaborationService,
        @Inject(XPERT_RUNTIME_CAPABILITIES_TOKEN)
        private readonly platformCapabilities: RuntimeCapabilityRegistry,
        @Inject(ExecutionObservationService)
        private readonly executionObservation: Pick<ExecutionObservationService, 'createScopedApi'>,
        @Inject(ExecutionReviewService) private readonly reviews: Pick<ExecutionReviewService, 'forView'>,
        @Inject(ConversationRuntimeService) private readonly conversations: Pick<ConversationRuntimeService, 'forTurn'>,
        private readonly commands: CommandBus,
        @Inject(ConnectorActionsRuntimeService)
        private readonly connectorActions: Pick<ConnectorActionsRuntimeService, 'createScopedApi'>
    ) {}

    createModelClient<T = AgentMiddlewareModelClient>(
        copilotModel: ICopilotModel,
        options: AgentMiddlewareRuntimeModelOptions,
        scope: AgentMiddlewareRuntimeScope = {},
        recordApplicationMetrics = false
    ): Promise<T> {
        return this.modelRuntime.createModelClient<T>(copilotModel, options, scope, recordApplicationMetrics)
    }

    getModelProvider(
        provider: string,
        scope: AgentMiddlewareRuntimeScope = {}
    ): Promise<AgentMiddlewareModelProviderConnection> {
        return this.modelRuntime.getModelProvider(provider, scope)
    }

    wrapWorkflowNodeExecution<T>(
        run: (execution: Partial<IXpertAgentExecution>) => Promise<AgentMiddlewareWrapWorkflowNodeExecutionResult<T>>,
        params: AgentMiddlewareWrapWorkflowNodeExecutionParams
    ): Promise<T> {
        return this.modelRuntime.wrapWorkflowNodeExecution(run, params)
    }

    emitMiddlewareEvent(event: AgentMiddlewareEvent): Promise<void> {
        return this.modelRuntime.emitMiddlewareEvent(event)
    }

    resolveSelectedConnectorRuntimeBindings(scope: AgentMiddlewareRuntimeScope) {
        return this.platformCapabilities
            .require(ConnectorRuntimeFactoryCapability)
            .resolveSelectedRuntimeBindings(scope.connectorBindingIds, scope)
    }

    /**
     * Build the runtime API and a child capability registry for one middleware invocation.
     * Use `@RuntimeCapabilityProvider(key)` when the Nest provider itself implements a shared plugin API.
     * Startup discovery registers that provider in the platform registry, which this child inherits.
     *
     * For a scoped API, pass the invocation scope to the domain service or a registered factory.
     * Register the returned API under its SDK key in this child registry. The domain owns admission
     * and authorization. For example, reviews.forView uses host-verified View context to decide
     * whether to return a review API, and that API rechecks project access on each operation.
     */
    createScopedApi(
        scope: AgentMiddlewareRuntimeScope = {},
        authorizedView?: AuthorizedMiddlewareView & { draftConnectors?: ConnectorGraphGrants },
        conversationTurn?: ConversationTurn,
        connectorAuthority: 'host' | 'plugin' = 'host'
    ): AgentMiddlewareRuntimeApi {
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
        const actorTokenApi = this.platformCapabilities
            .require(ActorTokenRuntimeFactoryCapability)
            .createScopedApi({ ...scope, act: { sub: 'xpert_agent' } })
        const connectorScope = connectorAuthority === 'host' ? scope : {}
        const connectorApi = this.platformCapabilities
            .require(ConnectorRuntimeFactoryCapability)
            .createScopedApi(connectorScope)
        const draft = connectorAuthority === 'host' ? authorizedView?.draftConnectors : undefined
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
            {
                // The parent factory accepts trusted host scopes only. Never expose it to middleware.
                get: <T>(key: RuntimeCapabilityKey<T> | string) => {
                    const id = typeof key === 'string' ? key : key.id
                    return id === ConnectorRuntimeFactoryCapability.id || isWorkspaceAccessCapability(id)
                        ? undefined
                        : this.platformCapabilities.get<T>(id)
                }
            }
        )
        if (connectorAuthority === 'host' && !authorizedView?.draftConnectors)
            bindWorkspaceAccess(capabilities, this.platformCapabilities, scope)
        const pipelines = this.platformCapabilities.get(ProjectPipelineCommandsRuntimeCapability)
        if (pipelines && scope.projectId)
            capabilities.register(
                ProjectPipelineCommandsRuntimeCapability,
                scopedPipelineCommands(pipelines, this.commands, scope, conversationTurn)
            )
        const skills = this.platformCapabilities.get(SkillEngineeringRuntimeCapability)
        if (skills)
            capabilities.register(
                SkillEngineeringRuntimeCapability,
                scopedSkillEngineeringApi(skills, () => resolveAgentExecutionScope(scope))
            )
        if (conversationTurn)
            capabilities.register(ConversationRuntimeCapability, this.conversations.forTurn(conversationTurn))
        const reviewApi = this.reviews.forView(scope, authorizedView)
        if (reviewApi) capabilities.register(ExecutionReviewRuntimeCapability, reviewApi)
        const runtimeFactory = this.platformCapabilities.get(AgentRuntimeFactoryCapability)
        if (runtimeFactory)
            capabilities.register(AgentInvocationRuntimeCapability, runtimeFactory.createScopedApi(scope))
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
                this.platformCapabilities
                    .require(KnowledgeDocumentVisualAssetsRuntimeFactoryCapability)
                    .createScopedApi(scope, {
                        workspaceFiles: workspaceFilesApi,
                        resolveExecutionScope: () => resolveAgentExecutionScope(scope)
                    })
            )
        }

        return {
            getDefaultChatModel: () => this.modelRuntime.getDefaultChatModel(scope),
            createModelClient: (copilotModel, options) =>
                this.modelRuntime.createModelClient(copilotModel, options, scope, true),
            getModelProvider: (provider) => this.modelRuntime.getModelProvider(provider, scope),
            wrapWorkflowNodeExecution: (...args) => this.modelRuntime.wrapWorkflowNodeExecution(...args),
            emitMiddlewareEvent: (...args) => this.modelRuntime.emitMiddlewareEvent(...args),
            capabilities
        } satisfies AgentMiddlewareRuntimeApi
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
