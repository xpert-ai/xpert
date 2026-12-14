import { createHash } from 'node:crypto'
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { getMcpMemberCapabilities } from '../mcp-consumer/auth/mcp-member'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'
import { McpConnectorsQuery, publicMcpEndpoint } from '../mcp-consumer/discovery/discovery.query'
import { connectorCatalog } from './connector-catalog'
import { ConnectorProviderService } from './connector-provider.service'
import { ConnectorService } from './connector.service'
import { mcpConnectorResources } from './mcp-oauth.strategy'

@QueryHandler(McpConnectorsQuery)
export class McpConnectorsHandler implements IQueryHandler<McpConnectorsQuery> {
    constructor(
        private readonly connectors: ConnectorService,
        private readonly providers: ConnectorProviderService,
        private readonly access: XpertWorkspaceAccessService
    ) {}

    async execute({ assistantId, workspaceId }: McpConnectorsQuery) {
        const options = await this.connectors.runtimeOptions(assistantId)
        if (options.scope.type !== 'workspace' || options.scope.workspaceId !== workspaceId)
            return { candidates: [], bindings: [] }
        const organizationId = RequestContext.getOrganizationId()
        const tenantId = RequestContext.currentTenantId()
        const strategies = await this.providers.listRuntime(organizationId, tenantId, workspaceId)
        const byProvider = new Map(strategies.map((strategy) => [strategy.definition.provider, strategy]))
        // This only controls the reauthorization prompt. The Assistant key itself cannot manage bindings.
        let memberCanManage: boolean | undefined
        if (RequestContext.currentApiPrincipal() && options.items.some((item) => item.authorizationMode === 'shared')) {
            const { workspace } = await this.access.assertCanRun(workspaceId)
            memberCanManage = !!(await getMcpMemberCapabilities(this.access, workspace, assistantId))?.canManage
        }
        const bindings = await Promise.all(
            options.items.map(async (item) => {
                // Historical bindings may still resolve even when the provider is hidden from the new-service list.
                const strategy =
                    byProvider.get(item.provider) ??
                    (await this.providers.findRuntime(item.provider, organizationId, tenantId))
                const available = item.authorizationMode === 'shared' && !!strategy && !strategy.definition.unavailable
                return {
                    id: item.bindingId,
                    provider: item.provider,
                    connected: available && item.granted && item.status === 'active',
                    canManage: available && (memberCanManage ?? (options.canManageWorkspace && item.canManage))
                }
            })
        )
        return {
            candidates: connectorCatalog(strategies, options.items).flatMap((strategy) => {
                const { definition } = strategy
                const { provider } = definition
                if (definition.unavailable) return []
                const resources = mcpConnectorResources(strategy)
                if (!resources.length) return []
                const binding = options.items.find((item) => item.provider === provider)
                if (binding && binding.authorizationMode !== 'shared') return []
                const endpoints = [...new Set(resources.map(publicMcpEndpoint).filter((url) => !!url))]
                return endpoints.map((resource) => {
                    const url = new URL(resource)
                    const suffix =
                        endpoints.length > 1
                            ? '/' + createHash('sha256').update(url.href).digest('hex').slice(0, 16)
                            : ''
                    const label = definition.label
                    const display = typeof label === 'string' ? label : label?.en_US || provider
                    return {
                        id: 'provider:' + provider + suffix,
                        name: endpoints.length > 1 ? display + ' · ' + url.host + url.pathname : display,
                        url: url.href,
                        connector: {
                            provider,
                            bindingId: binding?.bindingId,
                            connected: !!binding?.granted && binding.status === 'active'
                        }
                    }
                })
            }),
            bindings
        }
    }
}
