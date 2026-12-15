import { ForbiddenException, Injectable } from '@nestjs/common'
import { MCPServerType, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { isEqual } from 'lodash'
import { publicMcpEndpoint } from '../mcp-consumer/discovery/discovery.query'
import { assertMcpMember } from '../mcp-consumer/auth/mcp-member'
import {
    workspaceMcpCatalog,
    type McpConsumerAuthProviderRequest
} from '../mcp-consumer/auth/mcp-consumer-auth.registry'
import type { XpertToolset } from '../xpert-toolset/xpert-toolset.entity'
import { resolveMcpServerName } from '../xpert-toolset/provider/mcp/server-name'
import { getPluginManagedMcpOptions } from '../xpert-toolset/provider/mcp/plugin-managed-runtime'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'
import { ConnectorProviderService } from './connector-provider.service'
import { ConnectorService } from './connector.service'
import { mcpConnectorResources } from './mcp-oauth.strategy'

@Injectable()
export class WorkspaceMcpCredentials {
    constructor(
        private readonly connectors: ConnectorService,
        private readonly providers: ConnectorProviderService,
        private readonly access: XpertWorkspaceAccessService
    ) {}

    async resolve(request: McpConsumerAuthProviderRequest, saved?: XpertToolset) {
        const { tenantId, organizationId, userId, server, toolset, runtimeScope: scope } = request
        const { workspaceId } = toolset
        const { auth, url } = server
        if (
            !workspaceId ||
            !tenantId ||
            !organizationId ||
            !userId ||
            tenantId !== RequestContext.currentTenantId() ||
            organizationId !== RequestContext.getOrganizationId() ||
            userId !== RequestContext.currentUserId() ||
            auth?.type !== 'connector' ||
            !auth.bindingId ||
            !auth.provider ||
            server.type !== MCPServerType.HTTP ||
            server.headers ||
            !url ||
            auth.resource !== url ||
            publicMcpEndpoint(url) !== url ||
            request.serverName !== resolveMcpServerName('', saved?.name ?? toolset.name)
        )
            throw new ForbiddenException()
        const strategy = await this.providers.getRuntime(auth.provider, organizationId, tenantId)
        if (!mcpConnectorResources(strategy).some((value) => publicMcpEndpoint(value) === url))
            throw new ForbiddenException()

        if (request.workspacePreview) {
            if (saved || request[workspaceMcpCatalog]) throw new ForbiddenException()
        } else if (
            !scope ||
            scope.workspaceId !== workspaceId ||
            scope.organizationId !== organizationId ||
            scope.tenantId !== tenantId ||
            scope.userId !== userId ||
            !saved?.schema ||
            saved.id !== toolset.id ||
            saved.tenantId !== tenantId ||
            saved.organizationId !== organizationId ||
            saved.workspaceId !== workspaceId ||
            saved.category !== XpertToolsetCategoryEnum.MCP ||
            getPluginManagedMcpOptions(saved) ||
            !isEqual(JSON.parse(saved.schema), { mcpServers: { '': { type: MCPServerType.HTTP, url, auth } } })
        )
            throw new ForbiddenException()

        if (request.workspacePreview || request[workspaceMcpCatalog]) {
            // Recheck management permission on every credential read, including token refresh.
            if (
                RequestContext.currentApiPrincipal() ||
                (request[workspaceMcpCatalog] &&
                    (scope?.xpertId || scope?.conversationId || scope?.executionId || scope?.projectId))
            )
                throw new ForbiddenException()
            await this.access.assertCanManage(workspaceId)
            return this.connectors.getRuntimeConnectorCredential({
                workspaceId,
                connectorId: auth.bindingId,
                provider: auth.provider
            })
        }
        if (!scope?.xpertId || !scope.conversationId || !scope.executionId) throw new ForbiddenException()
        await assertMcpMember(this.access, workspaceId, scope.xpertId)
        const result = await this.connectors.getRuntimeConnectorCredentialForScope(
            { bindingId: auth.bindingId, provider: auth.provider },
            { ...scope, connectorBindingIds: [auth.bindingId], allowWorkspaceBindingsInProject: true }
        )
        if (result.scope?.type !== 'workspace' || result.scope.workspaceId !== workspaceId)
            throw new ForbiddenException()
        return result
    }
}
