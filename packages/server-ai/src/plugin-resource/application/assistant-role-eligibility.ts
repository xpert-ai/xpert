import {
    isMiddlewareToolEnabled,
    normalizeMiddlewareOptions,
    normalizeMiddlewareProvider,
    WorkflowNodeTypeEnum,
    XpertTypeEnum,
    type IWFNMiddleware,
    type IXpert,
    type TXpertTeamNode,
    type XpertAppRoleDefinition
} from '@xpert-ai/contracts'
import type { AgentMiddlewareRegistry } from '@xpert-ai/plugin-sdk'
import { normalizePluginName } from '@xpert-ai/server-core'
import { getRuntimeEnabledMiddlewareNodes } from '../../shared/agent/middleware'

type Registry = Pick<AgentMiddlewareRegistry, 'get' | 'getSource'>

function middleware(node: TXpertTeamNode): node is TXpertTeamNode<'workflow'> & { entity: IWFNMiddleware } {
    return node.type === 'workflow' && node.entity?.type === WorkflowNodeTypeEnum.MIDDLEWARE
}

/** Evaluate only the enabled graph of this assistant's own primary agent. Never instantiate a tool during setup. */
export function eligibleAppRoles(
    registry: Registry,
    source: { pluginName: string; organizationId: string; scopeKey: string },
    assistant: Partial<IXpert>,
    roles: readonly XpertAppRoleDefinition[]
): XpertAppRoleDefinition[] {
    const { graph } = assistant
    if (!graph || assistant.type !== XpertTypeEnum.Agent) return []
    const agent = graph.nodes.find(
        (node): node is TXpertTeamNode<'agent'> =>
            node.type === 'agent' && (!assistant.agent?.key || assistant.agent.key === node.key)
    )?.entity
    if (!agent?.key) return []
    const features = new Set<string>()
    const tools = new Map<string, Set<string>>()
    const providers = new Set<string>()
    try {
        for (const node of getRuntimeEnabledMiddlewareNodes(graph, agent)) {
            if (!middleware(node)) continue
            const config = node.entity
            const provider = normalizeMiddlewareProvider(config.provider)
            if (!provider) continue
            let strategy: ReturnType<Registry['get']>
            try {
                strategy = registry.get(provider, source.organizationId)
            } catch {
                continue
            }
            const origin = registry.getSource(strategy)
            if (
                origin.kind !== 'plugin' ||
                normalizePluginName(origin.pluginName) !== source.pluginName ||
                origin.scopeKey !== source.scopeKey
            )
                continue
            if (providers.has(provider)) return []
            providers.add(provider)
            for (const feature of strategy.meta.features ?? []) features.add(feature)
            const names = strategy.getToolNames?.(normalizeMiddlewareOptions(config.options)) ?? []
            tools.set(provider, new Set(names.filter((name) => isMiddlewareToolEnabled(config.tools?.[name]))))
        }
        const eligible = roles.filter(
            (role) =>
                role.requiredFeatures.every((feature) => features.has(feature)) &&
                role.access.tools.every((tool) =>
                    tools.get(normalizeMiddlewareProvider(tool.provider))?.has(tool.toolName)
                )
        )
        return eligible
    } catch {
        // An invalid graph or unusable provider must not prevent an administrator from removing the assignment.
        return []
    }
}
