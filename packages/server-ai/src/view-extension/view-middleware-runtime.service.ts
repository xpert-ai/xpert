// Resolve configuration and connector grants from one freshly authorized graph.
// The returned runtime is server-only and must never become part of a View response.
import { ForbiddenException, Inject, Injectable } from '@nestjs/common'
import { normalizeMiddlewareOptions } from '@xpert-ai/contracts'
import {
    AgentMiddlewareRegistry,
    DefaultRuntimeCapabilityRegistry,
    type AgentMiddlewareRuntimeApi,
    RequestContext,
    RuntimeCapabilityProvider,
    ViewMiddlewareRuntimeCapability,
    type AgentMiddlewareRuntimeScope,
    type RuntimeCapabilityReader,
    type ViewMiddlewareRuntimeInput,
    type ViewMiddlewareRuntimeResolver,
    type ViewMiddlewareRuntimeResult
} from '@xpert-ai/plugin-sdk'
import { requireAssistantMiddleware } from '../xpert/middleware-access/assistant-middleware'
import { requirePluginCallers, ownsCapabilityProvider } from '@xpert-ai/server-core'
import { middlewareViewLease, checkMiddlewareCaller } from '../shared/runtime/view-middleware-lease'
import { AgentViewHostDefinition } from './hosts/agent-view-host.definition'
import { ViewCapabilityStrategyRegistry } from './view-capability-strategy.registry'
import { CapabilityBindingRegistry } from '../shared/runtime/capability-binding-registry'
import { RUNTIME_ROOT } from '../shared/runtime/runtime-root'

function denied(): never {
    throw new ForbiddenException()
}

@Injectable()
@RuntimeCapabilityProvider(ViewMiddlewareRuntimeCapability)
export class ViewMiddlewareRuntimeService implements ViewMiddlewareRuntimeResolver {
    constructor(
        private readonly host: AgentViewHostDefinition,
        private readonly middlewareRegistry: AgentMiddlewareRegistry,
        private readonly capabilityStrategies: ViewCapabilityStrategyRegistry,
        private readonly capabilityBindings: CapabilityBindingRegistry,
        @Inject(RUNTIME_ROOT) private readonly runtimeRoot: RuntimeCapabilityReader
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
        const projectAccess = runtimeScope.projectAccess
        const capabilityScope = {
            chain,
            parent: this.runtimeRoot,
            check: () => checkMiddlewareCaller(chain),
            middleware: {
                resolvedProvider,
                requiredFeature,
                scope,
                projectAccess
            }
        }
        for (const id of this.capabilityBindings.middlewareNamespaces()) {
            const permission = runtimePermissions?.find((item) => item.capability === id)
            if (runtimePermissions && (!permission || permission.operations.length === 0)) continue
            const api = this.capabilityBindings.bindMiddleware({ ...capabilityScope, id })
            if (api) capabilities.register(id, api)
        }
        const bindings = await this.capabilityStrategies.bind({
            pluginName,
            provider,
            resolvedProvider,
            requiredFeature,
            view,
            isDraft: view.isDraft,
            runtimePermissions,
            scope,
            nodes,
            node,
            options,
            projectAccess
        })
        // An explicit permission list closes the capability. Omitted permissions
        // retain the legacy business API surface for old plugins.
        for (const { capability, api } of bindings) {
            const operations = runtimePermissions?.find((p) => p.capability === capability)?.operations
            const allowed = Object.entries(api).filter(
                ([key]) => runtimePermissions === undefined || operations?.includes(key)
            )
            if (allowed.length) capabilities.register(capability, Object.fromEntries(allowed))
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
}
