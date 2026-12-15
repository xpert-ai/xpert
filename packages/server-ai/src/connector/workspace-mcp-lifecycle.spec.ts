import { ForbiddenException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { MCPServerType, SecretTokenBindingType, UserType, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { ResolveClientSecretPrincipalQuery } from '@xpert-ai/server-core'
import { verifiedCredentialBinding } from '../../../server/src/secret-token/verified-credential-binding'
import { ResolveClientSecretPrincipalHandler } from '../ai/queries/handlers/resolve-client-secret-principal.handler'
import { AgentPluginConnectorService } from '../agent-plugin/connectors/agent-plugin-connector.service'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'
import { ToolRuntimeService } from '../tool-runtime/tool-runtime.service'
import { McpConnectorsQuery } from '../mcp-consumer/discovery/discovery.query'
import { McpUpgradeService } from '../mcp-consumer/upgrade/mcp-upgrade.service'
import { McpConsumerCapabilitiesService } from '../mcp-consumer/mcp-consumer-capabilities.service'
import { LangChainMcpConnection } from '../mcp-consumer/connection/langchain-mcp-connection'
import { resolveMcpClientAuthProvider } from '../mcp-consumer/auth/mcp-client-auth'
import { McpConnectorsHandler } from './mcp-connectors.handler'
import { ConnectorService } from './connector.service'
import { ConnectorProviderService } from './connector-provider.service'
import { WorkspaceMcpCredentials } from './workspace-mcp-credentials'

jest.mock('@langchain/mcp-adapters', () => ({
    MultiServerMCPClient: jest.fn().mockImplementation((config: unknown) => ({
        config,
        getTools: async () => [],
        getClient: async () => ({
            callTool: jest.fn(),
            listTools: async () => ({ tools: [{ name: 'lookup', inputSchema: { type: 'object' } }] })
        }),
        close: async () => undefined
    }))
}))
jest.mock('@langchain/core/callbacks/dispatch', () => ({ dispatchCustomEvent: jest.fn() }))

const id = 'a7d95aeb-286c-4bd4-bd08-4e9be2673d89'
const scope = { userId: 'me', workspaceId: 'space', organizationId: 'org', tenantId: 'tenant', xpertId: 'assistant' }

async function chatkitSession() {
    const user = { id: scope.userId, tenantId: scope.tenantId, type: UserType.USER }
    const resolver = new ResolveClientSecretPrincipalHandler(
        Object.assign(Object.create(null), { findOneByIdWithinTenant: async () => user }),
        Object.create(null),
        Object.create(null)
    )
    const principal = await resolver.execute(
        new ResolveClientSecretPrincipalQuery(
            verifiedCredentialBinding({
                id: 'session',
                type: SecretTokenBindingType.USER_XPERT,
                token: 'not-forwarded',
                entityId: scope.xpertId,
                tenantId: scope.tenantId,
                organizationId: scope.organizationId,
                createdById: scope.userId,
                validUntil: new Date(Date.now() + 60_000)
            })
        )
    )
    if (!principal) throw new Error('ChatKit principal missing')
    jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
}

function prepare() {
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('me')
    jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
    jest.spyOn(RequestContext, 'currentUser').mockReturnValue(
        Object.assign(Object.create(null), { id: 'me', tenantId: 'tenant', type: UserType.USER })
    )
    const workspace = { id: 'space', tenantId: 'tenant', organizationId: 'org', ownerId: 'me', members: [{ id: 'me' }] }
    const query = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getRawOne: async () => ({ workspaceId: scope.workspaceId, userId: scope.userId })
    }
    const access = new XpertWorkspaceAccessService(
        Object.assign(Object.create(null), {
            findOne: async () => workspace,
            manager: { createQueryBuilder: () => query }
        })
    )
    const url = 'https://example.test/mcp'
    const definition = {
        provider: 'docs',
        label: 'Docs',
        authorizationModes: ['shared'],
        authMethods: [],
        mcpOAuthResources: [url]
    }
    const providers = Object.assign(Object.create(ConnectorProviderService.prototype), {
        listRuntime: jest.fn().mockResolvedValue([{ definition }]),
        findRuntime: jest.fn().mockResolvedValue({ definition })
    })
    const binding = {
        id: 'binding',
        provider: 'docs',
        workspaceId: 'space',
        scopeType: 'workspace',
        authorizationMode: 'shared',
        status: 'active'
    }
    const credential = {
        provider: 'docs',
        scope: { type: 'workspace', workspaceId: 'space' },
        credentials: { accessToken: 'mock', resource: url }
    }
    const connectors = Object.assign(Object.create(ConnectorService.prototype), {
        assertXpertRunAccess: jest.fn().mockResolvedValue({ workspaceId: 'space' }),
        connectorProviders: providers,
        workspaceAccessService: access,
        findBindings: jest.fn().mockResolvedValue([binding]),
        getRuntimeConnectorCredential: jest.fn().mockResolvedValue(credential),
        getRuntimeConnectorCredentialForScope: jest.fn().mockResolvedValue(credential)
    })
    const catalog = new McpConnectorsHandler(connectors, providers, access)
    const queryCatalog = (assistantId = 'assistant') => catalog.execute(new McpConnectorsQuery(assistantId, 'space'))
    return { workspace, access, queryCatalog, connectors, binding, providers, definition, url }
}

describe('workspace MCP Connector lifecycle', () => {
    afterEach(() => jest.restoreAllMocks())

    it('does not offer a missing provider for use or reauthorization, even if its binding is still active', async () => {
        const { queryCatalog, definition, providers, connectors } = prepare()
        expect((await queryCatalog()).bindings[0].connected).toBe(true)
        Object.assign(definition, { unavailable: 'Missing provider' })
        await expect(providers.getRuntime('docs', 'org', 'tenant')).rejects.toThrow()
        const result = await queryCatalog()
        expect(result.candidates).toEqual([])
        expect(result.bindings).toMatchObject([{ connected: false, canManage: false }])
        expect(connectors.getRuntimeConnectorCredential).not.toHaveBeenCalled()
    })

    it('keeps hidden historical providers usable only while they still resolve', async () => {
        const { queryCatalog, providers } = prepare()
        providers.listRuntime.mockResolvedValue([])
        expect((await queryCatalog()).bindings).toMatchObject([{ connected: true }])
        providers.findRuntime.mockResolvedValue(undefined)
        expect((await queryCatalog()).bindings).toEqual([])
    })

    it('uses the signed-in owner for a ChatKit reauthorization prompt without granting management to the key', async () => {
        const { queryCatalog, workspace, access, binding, connectors } = prepare()
        binding.status = 'disconnected'
        await chatkitSession()
        await expect(access.assertCanManage(workspace.id)).rejects.toThrow(ForbiddenException)
        expect((await queryCatalog()).bindings).toMatchObject([{ connected: false, canManage: true }])
        await expect(access.assertCanManage(workspace.id)).rejects.toThrow(ForbiddenException)
        expect((await queryCatalog('different')).bindings).toMatchObject([{ canManage: false }])
        workspace.ownerId = 'other'
        expect((await queryCatalog()).bindings).toMatchObject([{ canManage: false }])
        expect(connectors.getRuntimeConnectorCredential).not.toHaveBeenCalled()
    })

    it('checks a saved service after preview, without allowing ordinary tool loads to borrow manager credentials', async () => {
        const { access, providers, connectors, url } = prepare()
        jest.spyOn(LangChainMcpConnection.prototype, 'negotiateHttpProtocols').mockResolvedValue(undefined)
        const server = {
            type: MCPServerType.HTTP,
            url,
            auth: { type: 'connector' as const, provider: 'docs', bindingId: 'binding', resource: url }
        }
        const toolset = {
            id,
            workspaceId: 'space',
            organizationId: 'org',
            tenantId: 'tenant',
            name: 'Docs',
            category: XpertToolsetCategoryEnum.MCP,
            schema: JSON.stringify({ mcpServers: { '': server } }),
            tools: []
        }
        const findOne = jest.fn().mockResolvedValue(toolset)
        const installations = jest.fn().mockResolvedValue([])
        const app = new AgentPluginConnectorService(
            Object.assign(Object.create(null), { manager: { getRepository: () => ({ findOneBy: findOne }) } }),
            Object.assign(Object.create(null), { find: installations }),
            connectors,
            Object.create(null),
            new WorkspaceMcpCredentials(connectors, providers, access)
        )
        const repository = Object.assign(Object.create(null), {
            find: async () => [toolset],
            findOne,
            manager: { findOne, getRepository: () => ({ findOneBy: async () => null }) }
        })
        const runtime = new ToolRuntimeService(
            repository,
            Object.create(null),
            Object.create(null),
            Object.create(null),
            Object.assign(Object.create(null), { createScopedApi: () => ({}) }),
            Object.assign(Object.create(null), { eventsApiForToolset: () => ({}) }),
            Object.create(null)
        )
        const upgrades = new McpUpgradeService(
            repository,
            access,
            new McpConsumerCapabilitiesService(runtime),
            Object.create(null)
        )
        app.onApplicationBootstrap()
        try {
            const preview = await resolveMcpClientAuthProvider({
                toolset,
                server,
                serverName: 'Docs',
                workspacePreview: true,
                runtimeContext: { userId: 'me' }
            })
            expect(preview).toBeDefined()
            const report = await upgrades.check('space', id)
            expect(report.changes).toMatchObject([{ name: 'lookup', kind: 'added' }])
            expect(connectors.getRuntimeConnectorCredential).toHaveBeenCalledTimes(2)

            const [ordinary] = await runtime.loadToolsets({
                tenantId: 'tenant',
                organizationId: 'org',
                workspaceId: 'space',
                principal: { type: 'user', id: 'me', userId: 'me' },
                toolsetIds: [id],
                env: { workspaceMcpCatalog: true }
            })
            await expect(ordinary.initTools()).rejects.toThrow(ForbiddenException)
            await ordinary.close()
            installations.mockResolvedValue([{ enabled: false, installations: { space: { toolsets: [id] } } }])
            await expect(upgrades.check('space', id)).rejects.toThrow(ForbiddenException)
            expect(connectors.getRuntimeConnectorCredential).toHaveBeenCalledTimes(2)
            expect(connectors.getRuntimeConnectorCredentialForScope).not.toHaveBeenCalled()
        } finally {
            app.onModuleDestroy()
        }
    })
})
