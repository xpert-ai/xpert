// Resolve configuration and connector grants from one freshly authorized graph.
// The returned runtime is server-only and must never become part of a View response.
import { ForbiddenException, Injectable } from '@nestjs/common'
import {
    type ExecutionReviewApi,
    SKILL_ENGINEERING_MIDDLEWARE_NAME,
    SKILL_FEEDBACK_MIDDLEWARE_NAME,
    normalizeMiddlewareOptions
} from '@xpert-ai/contracts'
import {
    AgentMiddlewareRegistry,
    DefaultRuntimeCapabilityRegistry,
    ExecutionObservabilityRuntimeCapability,
    ExecutionReviewRuntimeCapability,
    SkillEngineeringRuntimeCapability,
    SkillEngineeringManagementRuntimeCapability,
    ConnectorActionsRuntimeCapability,
    ConnectorRuntimeCapability,
    type AgentMiddlewareRuntimeApi,
    type ConnectorActionsScopedApi,
    type ConnectorRuntimeApi,
    type SkillEngineeringManagementApi,
    type SkillEngineeringApi,
    RequestContext,
    RuntimeCapabilityProvider,
    ViewMiddlewareRuntimeCapability,
    type AgentMiddlewareRuntimeScope,
    type ViewMiddlewareRuntimeInput,
    type ViewMiddlewareRuntimeResolver,
    type ViewMiddlewareRuntimeResult
} from '@xpert-ai/plugin-sdk'
import { requireAssistantMiddleware } from '../xpert/middleware-access/assistant-middleware'
import { getConnectorMiddlewareScope } from '../shared/agent/connector-runtime'
import {
    requirePluginCallers,
    ownsCapabilityProvider,
    ViewOperations,
    type PluginViewInvocation
} from '@xpert-ai/server-core'
import { middlewareViewLease, checkMiddlewareCaller } from '../shared/runtime/view-middleware-lease'
import { ExecutionReviewService } from '../agent-evolution/execution-review/execution-review.service'
import { ExecutionObservationService } from '../xpert-agent-execution/observability/observation.service'
import { ConnectorActionsRuntimeService } from '../connector/connector-actions.service'
import { ConnectorService } from '../connector/connector.service'
import { SkillManagementRuntimeService } from '../skill-package/governance/skill-management-runtime.service'
import { SkillEngineeringRuntimeService } from '../skill-package/governance/skill-engineering-runtime.service'
import { scopedSkillEngineeringApi } from '../skill-package/governance/skill-invocation'
import { AgentViewHostDefinition } from './hosts/agent-view-host.definition'

function denied(): never {
    throw new ForbiddenException()
}

@Injectable()
@RuntimeCapabilityProvider(ViewMiddlewareRuntimeCapability)
export class ViewMiddlewareRuntimeService implements ViewMiddlewareRuntimeResolver {
    constructor(
        private readonly host: AgentViewHostDefinition,
        private readonly middlewareRegistry: AgentMiddlewareRegistry,
        private readonly observations: ExecutionObservationService,
        private readonly reviews: ExecutionReviewService,
        private readonly connectors: ConnectorService,
        private readonly connectorActions: ConnectorActionsRuntimeService,
        private readonly skills: SkillEngineeringRuntimeService,
        private readonly management: SkillManagementRuntimeService
    ) {}

    async resolve(input: ViewMiddlewareRuntimeInput): Promise<ViewMiddlewareRuntimeResult> {
        const chain = requirePluginCallers()
        const { view, pluginName, runtimePermissions } = chain[0]
        const { context, provider, requiredFeature, isDraft } = input
        if (
            chain.length !== 1 ||
            !view ||
            (runtimePermissions &&
                !runtimePermissions.some(
                    (p) => p.capability === ViewMiddlewareRuntimeCapability.id && p.operations.includes('resolve')
                )) ||
            view.restricted ||
            view.context !== context ||
            (isDraft === true) !== view.isDraft ||
            !view.features.includes(requiredFeature)
        )
            return denied()
        const lease = middlewareViewLease('host')
        if (!lease) return denied()
        if (
            context.hostType !== 'agent' ||
            !context.tenantId ||
            !context.userId ||
            context.tenantId !== RequestContext.currentTenantId() ||
            context.userId !== RequestContext.currentUserId() ||
            (context.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null) ||
            !provider.trim() ||
            !requiredFeature.trim()
        )
            throw new ForbiddenException()

        const { xpert, resolution } = await this.host.resolveAuthorizedAssistant(context, {
            isDraft: view.isDraft,
            runtimeScope: {
                projectId: context.runtimeScope?.projectId,
                conversationId: context.runtimeScope?.conversationId
            }
        })
        if (
            xpert.tenantId !== context.tenantId ||
            (resolution.context.runtimeScope.projectId ?? null) !== (context.runtimeScope?.projectId ?? null) ||
            (resolution.context.runtimeScope.conversationId ?? null) !==
                (context.runtimeScope?.conversationId ?? null) ||
            (xpert.organizationId ?? null) !== (context.organizationId ?? null) ||
            (xpert.workspaceId ?? null) !== (context.workspaceId ?? null) ||
            !resolution.context.capabilities.features?.includes(requiredFeature)
        )
            throw new ForbiddenException()

        const {
            agent,
            nodes,
            node,
            provider: resolvedProvider
        } = requireAssistantMiddleware(xpert, this.middlewareRegistry, { provider, requiredFeature })
        checkMiddlewareCaller(chain)
        const strategy = this.middlewareRegistry.get(resolvedProvider, xpert.organizationId ?? undefined)
        if (!ownsCapabilityProvider(chain, strategy, this.middlewareRegistry.getSource(strategy))) return denied()

        const runtimeScope = resolution.context.runtimeScope
        const scope: AgentMiddlewareRuntimeScope = {
            tenantId: context.tenantId,
            organizationId: context.organizationId,
            userId: context.userId,
            workspaceId: xpert.workspaceId,
            xpertId: xpert.id,
            viewHost: { type: 'agent', id: xpert.id },
            xpertName: xpert.name,
            agentKey: agent.key,
            projectId: runtimeScope.projectId,
            conversationId: runtimeScope.conversationId
        }
        const options = normalizeMiddlewareOptions(node.options)
        const capabilities = new DefaultRuntimeCapabilityRegistry()
        // A declaration narrows the API after provider ownership, live access and domain checks.
        const register = (id: string, api: object) => {
            const operations = runtimePermissions?.find((p) => p.capability === id)?.operations
            const allowed = Object.entries(api).filter(([key]) => !runtimePermissions || operations?.includes(key))
            if (allowed.length) capabilities.register(id, Object.fromEntries(allowed))
        }
        const read = view.operation === ViewOperations.ReadData
        const action = view.operation === ViewOperations.ExecuteAction ? view.actionKey : undefined
        const projectAccess = runtimeScope.projectAccess
        // Connector actions require an explicit grant even for legacy plugins. Only named actions may invoke.
        const connectorOps = runtimePermissions?.find(
            (p) => p.capability === ConnectorActionsRuntimeCapability.id
        )?.operations
        if ((read || action) && connectorOps?.some((op) => op === 'listActions' || (action && op === 'invoke'))) {
            const grants = getConnectorMiddlewareScope(nodes, [])
            const { connectorBindingIds, connectorProviders } = grants
            if (connectorBindingIds.length || connectorProviders.length) {
                const api = this.connectorActions.createScopedApi(
                    { ...scope, connectorBindingIds, connectorProviders },
                    view.isDraft ? grants : undefined
                )
                register(ConnectorActionsRuntimeCapability.id, {
                    listActions: api.listActions,
                    ...(action ? { invoke: api.invoke } : {})
                } satisfies Partial<ConnectorActionsScopedApi>)
            }
        }
        if (
            resolvedProvider === 'execution_observability.analytics' &&
            requiredFeature === 'execution-observability' &&
            (read || !!action)
        ) {
            const { get, query, summary, overview, workspaces, conversations } =
                this.observations.createScopedApi(scope)
            register(ExecutionObservabilityRuntimeCapability.id, {
                get,
                query,
                summary,
                overview,
                workspaces,
                conversations
            })
        }
        if (resolvedProvider === 'customer-intent-review' && requiredFeature === 'customer-intent.review') {
            if (!projectAccess?.canManage || !scope.projectId) return denied()
            if (read || action) {
                const review = this.reviews.forView(scope, { feature: requiredFeature, projectAccess })
                if (!review) return denied()
                const target = (id: string) => (id === 'assistant.customer_service_intent' ? id : denied())
                const operations: Partial<ExecutionReviewApi> = read
                    ? {
                          list: (id, query) => review.list(target(id), query),
                          get: (id, execution) => review.get(target(id), execution)
                      }
                    : { submit: (id, input) => review.submit(target(id), input) }
                register(ExecutionReviewRuntimeCapability.id, operations)
            }
        }
        const coordinator =
            resolvedProvider === SKILL_ENGINEERING_MIDDLEWARE_NAME && requiredFeature === 'skill_engineering.coordinate'
        const feedback =
            resolvedProvider === SKILL_FEEDBACK_MIDDLEWARE_NAME && requiredFeature === 'skill_engineering.feedback'
        if (coordinator || feedback) this.bindSkills(register, scope, view, coordinator, !!projectAccess?.canManage)
        if (
            pluginName === '@xpert-ai/plugin-maps' &&
            view.key === 'maps-explorer' &&
            resolvedProvider === 'maps:explorer' &&
            requiredFeature === 'maps:explorer' &&
            ['maps.search', 'maps.detail', 'maps.route', 'maps.render'].includes(
                read ? 'maps.' + view.queryOperation : (action ?? '')
            ) &&
            (options.mode === 'live' || options.mode === undefined)
        ) {
            const provider =
                options.provider === 'tencent'
                    ? 'tencent-map'
                    : options.provider === 'amap' || options.provider === undefined
                      ? 'amap'
                      : denied()
            const connectorId = typeof options.connectorId === 'string' ? options.connectorId.trim() : undefined
            const grants = getConnectorMiddlewareScope(nodes, [])
            if (
                connectorId
                    ? grants.pinnedProviders.get(connectorId) !== provider
                    : !grants.connectorProviders.includes(provider)
            )
                return denied()
            const api = this.connectors.createScopedApi({
                ...scope,
                connectorBindingIds: connectorId ? [connectorId] : [],
                connectorProviders: connectorId ? [] : [provider]
            })
            register(ConnectorRuntimeCapability.id, {
                getConnectorCredential: (input) => {
                    if (
                        !scope.workspaceId ||
                        input.workspaceId !== scope.workspaceId ||
                        input.provider !== provider ||
                        input.bindingId !== undefined ||
                        input.connectorId !== connectorId
                    )
                        return denied()
                    return api.getConnectorCredential({ workspaceId: scope.workspaceId, provider, connectorId })
                }
            } satisfies Pick<ConnectorRuntimeApi, 'getConnectorCredential'>)
        }
        const runtime: AgentMiddlewareRuntimeApi = lease({
            capabilities,
            createModelClient: denied,
            wrapWorkflowNodeExecution: denied
        })
        return {
            options,
            context: {
                tenantId: context.tenantId,
                organizationId: context.organizationId,
                userId: context.userId,
                workspaceId: xpert.workspaceId,
                xpertId: xpert.id,
                projectId: runtimeScope.projectId ?? undefined,
                conversationId: runtimeScope.conversationId ?? undefined,
                agentKey: agent.key,
                node: { key: node.key, type: node.type, id: node.id, provider: resolvedProvider, options },
                tools: new Map(),
                runtime
            }
        }
    }

    private bindSkills(
        register: (id: string, operations: object) => void,
        scope: AgentMiddlewareRuntimeScope,
        view: PluginViewInvocation,
        coordinator: boolean,
        canManage: boolean
    ) {
        const api = scopedSkillEngineeringApi(this.skills, () => scope)
        const operations: Partial<SkillEngineeringApi> = {}
        const management: Partial<SkillEngineeringManagementApi> = {}
        const project = (id: string) => (scope.projectId && id === scope.projectId ? id : denied())
        if (view.operation === ViewOperations.ReadData) {
            operations.mine = api.mine
            operations.recentReads = (id) => api.recentReads(project(id))
            operations.verificationExecutions = api.verificationExecutions
            if (coordinator) {
                operations.catalog = api.catalog
                operations.get = api.get
                operations.requests = api.requests
                if (view.screen === 'setup')
                    management.registrationOptions = (id) => this.management.registrationOptions(project(id))
            }
        } else if (view.operation === ViewOperations.ExecuteAction && view.actionKey) {
            operations.feedback = api.feedback
            operations.choose = api.choose
            operations.verify = api.verify
            if (coordinator) operations.triage = api.triage
            if (coordinator && canManage && scope.projectId) {
                const projectId = scope.projectId
                management.register = (input) =>
                    this.management.register({ ...input, engineeringProjectId: project(input.engineeringProjectId) })
                management.freezeEvaluation = (id, input) => this.management.freezeEvaluation(id, input, projectId)
            }
        }
        register(SkillEngineeringRuntimeCapability.id, operations)
        register(SkillEngineeringManagementRuntimeCapability.id, management)
    }
}
