// Service discovery is local. Do not initialize any MCP client until every server in the
// selected toolset has an applicable grant. Published Assistant access alone is insufficient.
import { ForbiddenException } from '@nestjs/common'
import { IQueryHandler, QueryBus, QueryHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import {
    AIPermissionsEnum,
    MCP_CONSUMER_AUTH_TYPES,
    MCPServerType,
    type TMCPSchema,
    XpertToolsetCategoryEnum
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Repository } from 'typeorm'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { getPluginManagedMcpOptions } from '../../xpert-toolset/provider/mcp/plugin-managed-runtime'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { getMcpMemberCapabilities } from '../auth/mcp-member'
import { McpConsumerOAuthService } from '../auth/mcp-consumer-oauth.service'
import { oauthRevision } from '../upgrade/fingerprint'
import { AuthorizeAssistantMcpQuery } from '../execution/mcp-operation-authority'
import {
    publicMcpEndpoint,
    McpConnectorsQuery,
    McpDiscoveryQuery,
    McpTemplatesQuery,
    type ServiceChoice,
    type McpCandidate
} from './discovery.query'

export function remoteServers(item: XpertToolset) {
    if (getPluginManagedMcpOptions(item)) return []
    try {
        const data: TMCPSchema = JSON.parse(item.schema)
        const entries = Object.entries(data.servers ?? data.mcpServers ?? {})
        for (const [, server] of entries) {
            if (!server.url || server.command || ![MCPServerType.HTTP, MCPServerType.SSE].includes(server.type))
                return []
            const auth = server.auth
            if (auth && !MCP_CONSUMER_AUTH_TYPES.includes(auth.type)) return []
            if (auth?.type === 'oauth' && !['user', 'organization'].includes(auth.binding)) return []
            if ((auth?.type === 'oauth' || auth?.type === 'connector') && server.type !== MCPServerType.HTTP) return []
        }
        return entries
    } catch {
        return []
    }
}

@QueryHandler(McpDiscoveryQuery)
export class McpDiscoveryHandler implements IQueryHandler<McpDiscoveryQuery> {
    constructor(
        @InjectRepository(XpertToolset) private readonly toolsets: Repository<XpertToolset>,
        private readonly access: XpertWorkspaceAccessService,
        private readonly oauth: McpConsumerOAuthService,
        private readonly queries: QueryBus
    ) {}

    async execute({ scope, targetId, query }: McpDiscoveryQuery) {
        const { workspaceId, xpertId, projectId, userId, tenantId, organizationId } = scope
        if (
            !workspaceId ||
            !xpertId ||
            !tenantId ||
            !organizationId ||
            !userId ||
            userId !== RequestContext.currentUserId() ||
            tenantId !== RequestContext.currentTenantId() ||
            organizationId !== RequestContext.getOrganizationId()
        )
            throw new ForbiddenException()
        const { workspace } = await this.access.assertCanRun(workspaceId)
        if (workspace.tenantId !== tenantId) throw new ForbiddenException()
        const capabilities = await getMcpMemberCapabilities(this.access, workspace, xpertId)
        if (!capabilities) throw new ForbiddenException()
        await this.queries.execute(new AuthorizeAssistantMcpQuery(xpertId, workspaceId, projectId))
        const where = { tenantId, organizationId, workspaceId, category: XpertToolsetCategoryEnum.MCP }
        const lookup = targetId && !targetId.includes(':')
        const items =
            targetId && !lookup
                ? []
                : await this.toolsets.find({
                      where: lookup ? { ...where, id: targetId } : where,
                      relations: lookup ? ['tools'] : [],
                      loadEagerRelations: false,
                      order: { name: 'ASC' }
                  })
        const canConfigure = capabilities.canWrite && RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT)
        if (targetId === 'setup:manual') {
            const services: ServiceChoice[] = []
            if (canConfigure)
                services.push({ id: targetId, name: 'MCP', action: 'configure', canShare: capabilities.canManage })
            return { services }
        }
        const term = query?.trim().toLowerCase()
        const matches = (name: string) => !term || name.toLowerCase().includes(term)
        let connectors: ReturnType<McpDiscoveryHandler['connections']> | undefined
        const connections = () => (connectors ??= this.connections(xpertId, workspaceId))
        // A saved service can have an alias. Match it to the catalog by public endpoint only,
        // never by a display label or by removing credentials from a private URL.
        const providers = lookup ? [] : (await connections()).candidates
        const templates = lookup ? [] : await this.queries.execute(new McpTemplatesQuery()).catch(() => [])
        const hints: McpCandidate[] = [...providers, ...templates]
            .map((hint) => ({ ...hint, url: publicMcpEndpoint(hint.url) }))
            .filter((hint) =>
                targetId
                    ? targetId === hint.id
                    : matches(hint.name) || matches(hint.connector?.provider ?? '') || matches(hint.url ?? '')
            )
        const matchingEndpoints = new Set(hints.flatMap((hint) => (hint.url ? [hint.url] : [])))
        const seenEndpoints = new Set<string>()
        const services: ServiceChoice[] = []
        for (const item of items) {
            if (targetId && item.id !== targetId) continue
            const servers = remoteServers(item)
            if (!servers.length) continue
            const endpoints = servers.flatMap(([, server]) => {
                const url = publicMcpEndpoint(server.url)
                return url ? [url] : []
            })
            if (
                !targetId &&
                !matches(item.name) &&
                !endpoints.some((url) => matchingEndpoints.has(url)) &&
                !servers.some(([key, s]) => matches(key) || (s.auth?.type === 'connector' && matches(s.auth.provider)))
            )
                continue
            for (const url of endpoints) seenEndpoints.add(url)
            const service: ServiceChoice = { id: item.id, name: item.name, action: 'ready' }
            for (const [serverName, server] of servers) {
                const auth = server.auth
                if (auth?.type === 'oauth') {
                    const personal = auth.binding === 'user'
                    const status = await this.oauth
                        .status({ workspaceId, toolsetId: item.id, serverName }, personal, xpertId)
                        .catch(() => null)
                    if (status?.status === 'connected') continue
                    service.action = personal
                        ? 'authorize'
                        : capabilities.canManage && canConfigure
                          ? 'authorize-organization'
                          : 'ask-admin'
                    service.scopes = auth.scopes
                    service.host = URL.canParse(server.url) ? new URL(server.url).host : undefined
                    service.serverName = serverName
                    if (service.action !== 'ask-admin') service.revision = oauthRevision(item.id, serverName, server)
                    break
                }
                if (auth?.type === 'connector') {
                    const binding = (await connections()).bindings.find(
                        (b) => b.id === auth.bindingId && b.provider === auth.provider
                    )
                    if (binding?.connected) continue
                    service.action = binding?.canManage ? 'connector' : 'ask-admin'
                    if (binding?.canManage) service.bindingId = binding.id
                    break
                }
            }
            services.push(service)
        }
        if (lookup) return { services, selected: services[0]?.action === 'ready' ? items[0] : undefined }

        const seenIds = new Set<string>()
        const seenNames = new Set(services.map((service) => service.name.toLowerCase()))
        for (const hint of hints) {
            const { url } = hint
            const key = hint.name.toLowerCase()
            // Only fall back to a label for suggestions without an endpoint.
            if (seenIds.has(hint.id) || (url ? seenEndpoints.has(url) : seenNames.has(key))) continue
            seenIds.add(hint.id)
            seenNames.add(key)
            if (url) seenEndpoints.add(url)
            // Labels are for display only. Authorize a Connector only for its declared resource.
            const connector = hint.connector ?? (url ? providers.find((c) => c.url === url)?.connector : undefined)
            services.push(
                canConfigure && (!connector || capabilities.canManage)
                    ? {
                          id: hint.id,
                          name: hint.name,
                          url,
                          connector,
                          authType: hint.authType,
                          action: 'configure',
                          canShare: capabilities.canManage
                      }
                    : { id: hint.id, name: hint.name, action: 'ask-admin' }
            )
        }
        return { services }
    }

    private connections(xpertId: string, workspaceId: string) {
        // An unavailable Connector catalog must never imply a grant or block unrelated MCP configuration.
        return this.queries
            .execute(new McpConnectorsQuery(xpertId, workspaceId))
            .catch(() => ({ candidates: [], bindings: [] }))
    }
}
