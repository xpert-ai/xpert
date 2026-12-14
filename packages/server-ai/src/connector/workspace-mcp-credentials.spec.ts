import { ForbiddenException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { MCPServerType, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import {
    workspaceMcpCatalog,
    type McpConsumerAuthProviderRequest
} from '../mcp-consumer/auth/mcp-consumer-auth.registry'
import type { XpertToolset } from '../xpert-toolset/xpert-toolset.entity'
import { WorkspaceMcpCredentials } from './workspace-mcp-credentials'
import { McpConnectorsHandler } from './mcp-connectors.handler'
import { McpConnectorsQuery, mcpTarget } from '../mcp-consumer/discovery/discovery.query'
import { McpOAuthConnectorStrategy } from './mcp-oauth.strategy'
const url = 'https://example.test/mcp'
function setup() {
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('member')
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
    jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
    const scope = { type: 'workspace', workspaceId: 'space' }
    const strategy = { definition: { provider: 'example', label: { en_US: 'Example' }, mcpOAuthResources: [url] } }
    const providers = {
        getRuntime: jest.fn().mockResolvedValue(strategy),
        listRuntime: jest.fn().mockResolvedValue([strategy])
    }
    const connectors = {
        runtimeOptions: jest.fn().mockResolvedValue({ scope, items: [] }),
        getRuntimeConnectorCredential: jest.fn().mockResolvedValue({ scope }),
        getRuntimeConnectorCredentialForScope: jest.fn().mockResolvedValue({ scope })
    }
    const access = {
        assertCanManage: jest.fn().mockResolvedValue({}),
        assertCanRun: jest.fn().mockResolvedValue({ workspace: { organizationId: 'org', tenantId: 'tenant' } }),
        getCapabilities: jest.fn().mockResolvedValue({ canRun: true })
    }
    const resolve = new WorkspaceMcpCredentials(
        Object.assign(Object.create(null), connectors),
        Object.assign(Object.create(null), providers),
        Object.assign(Object.create(null), access)
    )
    const discover = new McpConnectorsHandler(
        Object.assign(Object.create(null), connectors),
        Object.assign(Object.create(null), providers),
        Object.assign(Object.create(null), access)
    )
    const identity = { tenantId: 'tenant', organizationId: 'org', userId: 'member' }
    const request: McpConsumerAuthProviderRequest = {
        ...identity,
        serverName: 'Example',
        toolset: { id: 'service', name: 'Example', workspaceId: 'space' },
        server: {
            type: MCPServerType.HTTP,
            url,
            auth: { type: 'connector', provider: 'example', resource: url, bindingId: 'binding' }
        },
        runtimeScope: {
            ...identity,
            workspaceId: 'space',
            xpertId: 'assistant',
            conversationId: 'conversation',
            executionId: 'execution'
        }
    }
    const saved = {
        ...request.toolset,
        tenantId: identity.tenantId,
        organizationId: identity.organizationId,
        category: XpertToolsetCategoryEnum.MCP,
        schema: JSON.stringify({ mcpServers: { '': request.server } })
    } as XpertToolset
    return { connectors, access, resolve, request, saved, discover, strategy, scope, providers }
}
describe('workspace MCP Connector authorization', () => {
    afterEach(() => jest.restoreAllMocks())
    it('discovers a pre-registered MCP Connector and limits its binding to the configured resource', async () => {
        const { providers, discover, request, resolve, connectors } = setup()
        const strategy = new McpOAuthConnectorStrategy({
            title: 'Docs',
            tenantId: 'tenant',
            organizationId: 'org',
            serverUrl: url,
            clientRegistration: 'preregistered'
        })
        const { provider } = strategy.definition
        providers.listRuntime.mockResolvedValue([strategy])
        providers.getRuntime.mockResolvedValue(strategy)
        const { candidates } = await discover.execute(new McpConnectorsQuery('assistant', 'space'))
        expect(candidates).toEqual([
            { id: 'provider:' + provider, name: 'Docs', url, connector: { provider, connected: false } }
        ])
        expect(mcpTarget.parse(candidates[0].id)).toBe(candidates[0].id)
        expect(connectors.getRuntimeConnectorCredential).not.toHaveBeenCalled()

        const auth = { type: 'connector' as const, provider, bindingId: 'binding', resource: url }
        const preview = { ...request, workspacePreview: true as const, server: { ...request.server, auth } }
        await resolve.resolve(preview)
        expect(connectors.getRuntimeConnectorCredential).toHaveBeenCalledWith({
            workspaceId: 'space',
            connectorId: 'binding',
            provider
        })
        const other = url + '/other'
        await expect(
            resolve.resolve({
                ...preview,
                server: { ...preview.server, url: other, auth: { ...auth, resource: other } }
            })
        ).rejects.toThrow(ForbiddenException)
        expect(connectors.getRuntimeConnectorCredential).toHaveBeenCalledTimes(1)
    })

    it('discovers declared HTTPS resources without fetching any credentials', async () => {
        const { discover, connectors, strategy } = setup()
        strategy.definition.mcpOAuthResources.push('https://example.test/?token=bad', 'http://other.test/mcp')
        const result = await discover.execute(new McpConnectorsQuery('assistant', 'space'))
        expect(result.candidates).toEqual([
            expect.objectContaining({ name: 'Example', url, connector: { provider: 'example', connected: false } })
        ])
        expect(connectors.getRuntimeConnectorCredential).not.toHaveBeenCalled()
    })
    it('only allows a manager to preview a declared endpoint with the exact binding', async () => {
        const { resolve, request, connectors, access } = setup()
        await resolve.resolve({ ...request, workspacePreview: true })
        expect(access.assertCanManage).toHaveBeenCalledWith('space')
        expect(connectors.getRuntimeConnectorCredential).toHaveBeenCalledWith({
            workspaceId: 'space',
            connectorId: 'binding',
            provider: 'example'
        })
        access.assertCanManage.mockRejectedValue(new ForbiddenException())
        await expect(resolve.resolve({ ...request, workspacePreview: true })).rejects.toThrow(ForbiddenException)
        expect(connectors.getRuntimeConnectorCredential).toHaveBeenCalledTimes(1)
    })
    it('rechecks the saved workspace, schema and manager on catalog reads without an execution', async () => {
        const { resolve, request, saved, connectors, access } = setup()
        const catalog: McpConsumerAuthProviderRequest = {
            ...request,
            [workspaceMcpCatalog]: true,
            runtimeScope: { tenantId: 'tenant', organizationId: 'org', userId: 'member', workspaceId: 'space' }
        }
        await resolve.resolve(catalog, saved)
        expect(access.assertCanManage).toHaveBeenCalledWith('space')
        expect(connectors.getRuntimeConnectorCredential).toHaveBeenCalledWith({
            workspaceId: 'space',
            connectorId: 'binding',
            provider: 'example'
        })
        await expect(resolve.resolve(catalog)).rejects.toThrow(ForbiddenException)
        for (const mismatch of [
            { id: 'other' },
            { tenantId: 'other' },
            { organizationId: 'other' },
            { workspaceId: 'other' },
            { schema: '{}' }
        ]) {
            await expect(resolve.resolve(catalog, Object.assign(Object.create(null), saved, mismatch))).rejects.toThrow(
                ForbiddenException
            )
        }
        await expect(resolve.resolve({ ...catalog, runtimeScope: request.runtimeScope }, saved)).rejects.toThrow(
            ForbiddenException
        )
        await expect(resolve.resolve({ ...catalog, workspacePreview: true })).rejects.toThrow(ForbiddenException)
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValueOnce(Object.create(null))
        await expect(resolve.resolve(catalog, saved)).rejects.toThrow(ForbiddenException)
        access.assertCanManage.mockRejectedValue(new ForbiddenException())
        await expect(resolve.resolve(catalog, saved)).rejects.toThrow(ForbiddenException)
        expect(connectors.getRuntimeConnectorCredential).toHaveBeenCalledTimes(1)
        expect(connectors.getRuntimeConnectorCredentialForScope).not.toHaveBeenCalled()
    })

    it('requires real membership and the exact single-server schema on every call', async () => {
        const { resolve, request, saved, connectors, access } = setup()
        await resolve.resolve(request, saved)
        expect(connectors.getRuntimeConnectorCredentialForScope).toHaveBeenCalledWith(
            { bindingId: 'binding', provider: 'example' },
            expect.objectContaining({ connectorBindingIds: ['binding'] })
        )
        access.getCapabilities.mockResolvedValue({ canRun: false })
        await expect(resolve.resolve(request, saved)).rejects.toThrow(ForbiddenException)
        expect(connectors.getRuntimeConnectorCredentialForScope).toHaveBeenCalledTimes(1)
    })
    it('rejects a mismatched provider resource, modified schema, or wrong workspace', async () => {
        const { resolve, request, saved, connectors, strategy } = setup()
        await expect(resolve.resolve({ ...request, serverName: 'other' }, saved)).rejects.toThrow(ForbiddenException)
        await expect(resolve.resolve(request, { ...saved, schema: '{}' } as XpertToolset)).rejects.toThrow(
            ForbiddenException
        )
        await expect(
            resolve.resolve({ ...request, runtimeScope: { ...request.runtimeScope, workspaceId: 'other' } }, saved)
        ).rejects.toThrow(ForbiddenException)
        strategy.definition.mcpOAuthResources = ['https://example.test/different']
        await expect(resolve.resolve(request, saved)).rejects.toThrow(ForbiddenException)
        expect(connectors.getRuntimeConnectorCredentialForScope).not.toHaveBeenCalled()
    })
})
