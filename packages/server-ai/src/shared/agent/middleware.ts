import type { QueryBus } from '@nestjs/cqrs'
import { resolveMiddlewareRole } from './app-role-tools'
import {
    getAgentMiddlewareNodes,
    isMiddlewareToolEnabled,
    IWFNMiddleware,
    isRequiredMiddleware,
    IXpertAgent,
    normalizeMiddlewareOptions,
    normalizeMiddlewareProvider,
    TAgentMiddlewareMeta,
    TXpertGraph,
    TXpertTeamNode,
    WorkflowNodeTypeEnum
} from '@xpert-ai/contracts'
import {
    AgentMiddleware,
    AgentMiddlewareRegistry,
    IAgentMiddlewareContext,
    IAgentMiddlewareStrategy
} from '@xpert-ai/plugin-sdk'
import { TXpertAgentRuntimeOptions } from './state'
import { filterDisabledTools } from './tool-preference'
import { orderNodesByKeyOrder } from './workflow'
import { SKILLS_MIDDLEWARE_NAME } from '../../skill-package/types'
import { isRuntimeCapabilitiesAllowlist } from './runtime-capabilities'

const normalizeNodeKey = (key: string) => key?.split('/')?.[0]

function isSkillsMiddlewareNode(node?: TXpertTeamNode | null) {
    const entity = node?.entity as unknown as IWFNMiddleware | undefined
    return node?.type === 'workflow' && normalizeMiddlewareProvider(entity?.provider) === SKILLS_MIDDLEWARE_NAME
}

function assertSingleSkillsMiddlewareConnection(sourceKey: string, middlewareNodes: TXpertTeamNode[]) {
    const skillsMiddlewareCount = middlewareNodes.filter(isSkillsMiddlewareNode).length
    if (skillsMiddlewareCount > 1) {
        throw new Error(`Node "${sourceKey}" can connect to only one Skills Middleware node`)
    }
}

/**
 * Carries a middleware's catalog icon into each owned tool as a display fallback.
 * A tool may still provide `metadata.toolIcon` to override this default.
 */
export function inheritMiddlewareToolDisplayMetadata(
    middleware: AgentMiddleware,
    meta?: Pick<TAgentMiddlewareMeta, 'name' | 'icon'> | null
): AgentMiddleware {
    if (!meta?.icon || !middleware.tools?.length) {
        return middleware
    }

    for (const tool of middleware.tools) {
        tool.metadata = {
            ...tool.metadata,
            middlewareIcon: meta.icon
        }
    }

    return middleware
}

export const isSkillsConnectedToAgent = (graph: TXpertGraph, agent: IXpertAgent) => {
    const currentGraph = graph // getCurrentGraph(graph, agent.key)
    const skillsNodes = currentGraph.nodes?.filter(
        (node) => node.type === 'workflow' && node.entity.type === WorkflowNodeTypeEnum.SKILL
    )
    if (!skillsNodes?.length) {
        return false
    }
    const connections = currentGraph.connections?.filter((conn) => conn.type === 'workflow') ?? []
    return skillsNodes.some((node) =>
        connections.some((conn) => {
            const from = normalizeNodeKey(conn.from)
            const to = normalizeNodeKey(conn.to)
            return (from === agent.key && to === node.key) || (to === agent.key && from === node.key)
        })
    )
}

export function getRuntimeEnabledMiddlewareNodes(
    graph: TXpertGraph,
    agent: IXpertAgent,
    options?: TXpertAgentRuntimeOptions
) {
    const middlewares = orderNodesByKeyOrder(
        getAgentMiddlewareNodes(graph, agent.key),
        agent.options?.middlewares?.order || []
    )
    const runtimeCapabilities = options?.runtimeCapabilities
    if (!isRuntimeCapabilitiesAllowlist(runtimeCapabilities)) {
        assertSingleSkillsMiddlewareConnection(agent.key, middlewares)
        return middlewares
    }

    const selectedMiddlewareNodeKeys = new Set(runtimeCapabilities.plugins?.nodeKeys ?? [])
    const hasSelectedSkills = (runtimeCapabilities.skills?.ids ?? []).length > 0

    const runtimeEnabledMiddlewares = middlewares.filter((middlewareNode) => {
        const entity = middlewareNode?.entity as unknown as IWFNMiddleware
        if (isRequiredMiddleware(entity)) {
            return true
        }

        if (selectedMiddlewareNodeKeys.has(middlewareNode.key)) {
            return true
        }

        const provider = normalizeMiddlewareProvider(entity?.provider)
        return hasSelectedSkills && provider === SKILLS_MIDDLEWARE_NAME
    })

    assertSingleSkillsMiddlewareConnection(agent.key, runtimeEnabledMiddlewares)
    return runtimeEnabledMiddlewares
}

export async function getAgentMiddlewares(
    graph: TXpertGraph,
    agent: IXpertAgent,
    agentMiddlewareRegistry: AgentMiddlewareRegistry,
    context: Omit<IAgentMiddlewareContext, 'node'>,
    options?: TXpertAgentRuntimeOptions,
    bindApps?: (middleware: AgentMiddleware, context: IAgentMiddlewareContext) => AgentMiddleware
): Promise<AgentMiddleware[]> {
    const middlewares = getRuntimeEnabledMiddlewareNodes(graph, agent, options)
    return (await createAgentMiddlewareEntries(middlewares, agentMiddlewareRegistry, context, options, bindApps)).map(
        (entry) => entry.middleware
    )
}

/** Instantiate exactly the host-selected nodes, including per-user connector bindings. */
export async function createAgentMiddlewareEntries(
    middlewares: TXpertTeamNode[],
    agentMiddlewareRegistry: AgentMiddlewareRegistry,
    context: Omit<IAgentMiddlewareContext, 'node'>,
    options?: TXpertAgentRuntimeOptions,
    bindApps?: (middleware: AgentMiddleware, context: IAgentMiddlewareContext) => AgentMiddleware,
    roleQueries?: QueryBus
): Promise<Array<{ key: string; middleware: AgentMiddleware }>> {
    const result: Array<{ key: string; middleware: AgentMiddleware }> = []
    for (const middlewareNode of middlewares) {
        const entity = middlewareNode?.entity as unknown as IWFNMiddleware
        const provider = normalizeMiddlewareProvider(entity?.provider)

        let strategy: IAgentMiddlewareStrategy
        try {
            strategy = agentMiddlewareRegistry.get(provider, context.organizationId ?? undefined)
        } catch {
            console.warn(`Middleware provider not found: ${provider}`)
            continue
        }

        const source = agentMiddlewareRegistry.getSource(strategy)
        if (source.kind === 'plugin' && !roleQueries) throw new Error('APP_TOOL_BINDING_REQUIRED')
        const scope =
            source?.kind === 'plugin'
                ? await resolveMiddlewareRole(roleQueries, context, source.pluginName, provider, () => {
                      const actual = agentMiddlewareRegistry.getSource(strategy)
                      return (
                          actual.kind === 'plugin' &&
                          actual.pluginName === source.pluginName &&
                          actual.scopeKey === source.scopeKey &&
                          agentMiddlewareRegistry.findByName(provider, context.organizationId ?? undefined) === strategy
                      )
                  })
                : null
        if (scope && !scope.enabled) continue
        const middlewareOptions = normalizeMiddlewareOptions(entity.options)
        const middlewareContext: IAgentMiddlewareContext = {
            ...context,
            runtime: scope ? scope.runtime(context.runtime) : context.runtime,
            xpertFeatures: context.xpertFeatures ?? null,
            node: { ...entity, provider, options: middlewareOptions }
        }
        let middleware = inheritMiddlewareToolDisplayMetadata(
            await strategy.createMiddleware(middlewareOptions, middlewareContext),
            strategy.meta
        )
        if (middleware?.tools?.length) {
            const enabledTools = middleware.tools.filter((tool) => isMiddlewareToolEnabled(entity?.tools?.[tool.name]))
            middleware.tools = filterDisabledTools(
                enabledTools,
                'middleware',
                middlewareNode.key,
                options?.toolPreferences
            )
        }
        if (middleware && bindApps) middleware = bindApps(middleware, middlewareContext)
        if (scope && middleware?.tools)
            middleware.tools = middleware.tools.filter((tool) => scope.bind(tool, tool.name))
        if (middleware) result.push({ key: middlewareNode.key, middleware })
    }

    return result
}
