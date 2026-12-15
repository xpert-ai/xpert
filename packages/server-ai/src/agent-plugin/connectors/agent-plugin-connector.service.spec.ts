import type { Repository } from 'typeorm'
import { MCPServerType } from '@xpert-ai/contracts'
import { ConnectorStrategyRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { AgentPluginConnectorService } from './agent-plugin-connector.service'
import { AgentPluginPackage, AgentResourceBinding } from '../persistence/agent-plugin.entity'
import { ConnectorService } from '../../connector/connector.service'
import {
    resolveMcpConsumerAuthProvider,
    type McpConsumerAuthProviderRequest
} from '../../mcp-consumer/auth/mcp-consumer-auth.registry'
import { portableMcpSchema, connectorMcpAuth } from './agent-plugin-mcp'
import { resolveMcpClientAuthProvider } from '../../mcp-consumer/auth/mcp-client-auth'

jest.mock('../../connector/connector.service', () => ({ ConnectorService: class {} }))
jest.mock('../../connector/mcp-oauth.strategy', () => ({
    McpOAuthConnectorStrategy: class {},
    mcpConnectorProvider: () => 'mcp-provider'
}))
jest.mock('../persistence/agent-plugin.entity', () => ({
    AgentPluginPackage: class {},
    AgentResourceBinding: class {}
}))
jest.mock('../../xpert-toolset/xpert-toolset.entity', () => ({ XpertToolset: class {} }))

describe('Agent Plugin Connector binding boundary', () => {
    const reference = { bindingId: 'connector', provider: 'canva' }
    const requirement = { type: 'existing' as const, provider: 'canva', resource: 'https://provider.example' }
    const server = { key: 'test', config: { type: 'streamable-http' as const, url: 'https://provider.example/mcp' } }
    const auth = connectorMcpAuth(reference, requirement)
    const scope = {
        tenantId: 'tenant',
        organizationId: 'org',
        userId: 'user',
        xpertId: 'assistant',
        conversationId: 'conversation',
        executionId: 'execution'
    }
    const toolset = {
        id: 'toolset',
        ...scope,
        workspaceId: 'workspace',
        schema: JSON.stringify(portableMcpSchema(server, false, auth))
    }
    let service: AgentPluginConnectorService
    let owners: jest.Mock
    let credential: jest.Mock
    let connectorBindings: jest.Mock
    let connectorDefinitions: jest.Mock
    let runtimeOptions: jest.Mock
    let currentToolset: jest.Mock
    let request: McpConsumerAuthProviderRequest

    beforeEach(async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        const owner = {
            id: 'owner',
            tenantId: 'tenant',
            organizationId: 'org',
            enabled: true,
            workspaceIds: ['workspace'],
            definition: { kind: 'agent_plugin', packageId: 'package', connectorServers: { test: requirement } },
            installations: { workspace: { toolsets: ['toolset'], connectors: { test: reference } } }
        }
        owners = jest.fn().mockResolvedValue([owner])
        currentToolset = jest.fn().mockResolvedValue(toolset)
        credential = jest.fn().mockResolvedValue({
            ...reference,
            scopes: ['read'],
            credentials: { accessToken: 'test-only', resource: requirement.resource }
        })
        connectorBindings = jest.fn()
        connectorDefinitions = jest.fn().mockResolvedValue([])
        runtimeOptions = jest.fn()
        service = new AgentPluginConnectorService(
            {
                findOneBy: jest.fn().mockResolvedValue(null),
                findOneByOrFail: jest.fn().mockResolvedValue({
                    id: 'package',
                    tenantId: 'tenant',
                    organizationId: 'org',
                    descriptor: { name: 'test', servers: [server] }
                }),
                find: jest.fn().mockResolvedValue([
                    {
                        id: 'package',
                        tenantId: 'tenant',
                        organizationId: 'org',
                        descriptor: { name: 'test', servers: [server] }
                    }
                ]),
                manager: { getRepository: () => ({ findOneBy: currentToolset }) }
            } as unknown as Repository<AgentPluginPackage>,
            { find: owners } as unknown as Repository<AgentResourceBinding>,
            {
                getRuntimeConnectorCredentialForScope: credential,
                listBindings: connectorBindings,
                definitionsForScope: connectorDefinitions,
                runtimeOptions
            } as unknown as ConnectorService,
            {} as ConnectorStrategyRegistry,
            Object.assign(Object.create(null), {
                resolve: jest.fn().mockRejectedValue(new Error('Not a standalone service'))
            })
        )
        await service.onApplicationBootstrap()
        request = {
            toolset,
            serverName: 'test',
            server: { ...server.config, type: MCPServerType.HTTP, auth },
            runtimeScope: scope
        }
    })
    afterEach(() => {
        service.onModuleDestroy()
        jest.restoreAllMocks()
    })

    it.each(['shared', 'personal'] as const)(
        'installs dependencies only onto shared bindings (%s)',
        async (authorizationMode) => {
            jest.spyOn(service, 'register').mockReturnValue(new Map([['test', 'canva']]))
            connectorBindings.mockResolvedValue([{ id: 'connector', provider: 'canva', authorizationMode }])
            const install = service.install({} as AgentPluginPackage, 'workspace', { test: requirement })
            if (authorizationMode === 'shared') await expect(install).resolves.toEqual({ test: reference })
            else await expect(install).rejects.toThrow()
        }
    )

    it('reuses a historical binding for an upgraded manifest without changing the stored identity', async () => {
        jest.spyOn(service, 'register').mockReturnValue(new Map([['test', 'github']]))
        connectorBindings.mockResolvedValue([
            { id: 'old-binding', provider: 'mcp-oauth:old', authorizationMode: 'shared' }
        ])
        connectorDefinitions.mockResolvedValue([{ provider: 'mcp-oauth:old', canonicalProvider: 'github' }])
        await expect(
            service.install({} as AgentPluginPackage, 'workspace', {
                test: { type: 'existing', provider: 'github', resource: 'https://api.githubcopilot.com/mcp/' }
            })
        ).resolves.toEqual({ test: { bindingId: 'old-binding', provider: 'mcp-oauth:old' } })
        runtimeOptions.mockResolvedValue({
            items: [
                {
                    bindingId: 'old-binding',
                    provider: 'mcp-oauth:old',
                    canonicalProvider: 'github',
                    authorizationMode: 'shared'
                }
            ]
        })
        await expect(
            service.runtimeBindings({} as AgentPluginPackage, 'assistant', {
                test: { type: 'existing', provider: 'github', resource: 'https://api.githubcopilot.com/mcp/' }
            })
        ).resolves.toEqual({ test: { bindingId: 'old-binding', provider: 'mcp-oauth:old' } })
    })

    it('prefers an exact native binding over a historical alias unless the dependency is already pinned', async () => {
        jest.spyOn(service, 'register').mockReturnValue(new Map([['test', 'github']]))
        const items = [
            {
                id: 'old-binding',
                bindingId: 'old-binding',
                provider: 'mcp-oauth:old',
                canonicalProvider: 'github',
                authorizationMode: 'shared'
            },
            { id: 'native-binding', bindingId: 'native-binding', provider: 'github', authorizationMode: 'shared' }
        ]
        connectorBindings.mockResolvedValue(items)
        connectorDefinitions.mockResolvedValue([{ provider: 'mcp-oauth:old', canonicalProvider: 'github' }])
        const requirements = {
            test: { type: 'existing' as const, provider: 'github', resource: 'https://api.githubcopilot.com/mcp/' }
        }
        await expect(service.install({} as AgentPluginPackage, 'workspace', requirements)).resolves.toEqual({
            test: { bindingId: 'native-binding', provider: 'github' }
        })
        runtimeOptions.mockResolvedValue({ items })
        await expect(service.runtimeBindings({} as AgentPluginPackage, 'assistant', requirements)).resolves.toEqual({
            test: { bindingId: 'native-binding', provider: 'github' }
        })
        const previous = { test: { bindingId: 'old-binding', provider: 'mcp-oauth:old' } }
        await expect(
            service.runtimeBindings({} as AgentPluginPackage, 'assistant', requirements, previous)
        ).resolves.toEqual(previous)
    })

    it('shares one authorized snapshot across a page but refreshes it on the next request', async () => {
        jest.spyOn(service, 'register').mockReturnValue(new Map([['test', 'canva']]))
        runtimeOptions.mockResolvedValue({
            items: [{ ...reference, authorizationMode: 'shared' }]
        })
        const entries = ['first', 'second'].map((id) => ({
            pkg: { id } as AgentPluginPackage,
            requirements: { test: requirement }
        }))
        const result = await service.runtimeBindingsBatch(entries, 'assistant')
        expect(result.get('first')).toEqual({ test: reference })
        expect(result.get('second')).toEqual({ test: reference })
        expect(runtimeOptions).toHaveBeenCalledTimes(1)
        expect(runtimeOptions).toHaveBeenCalledWith('assistant')
        expect(credential).not.toHaveBeenCalled()

        runtimeOptions.mockResolvedValue({ items: [] })
        const revoked = await service.runtimeBindingsBatch(entries, 'assistant')
        expect(revoked.get('first')).toEqual({})
        expect(revoked.get('second')).toEqual({})
        expect(runtimeOptions).toHaveBeenCalledTimes(2)
    })

    it('passes only the exact dependency binding and validated actor to Connector', async () => {
        const provider = await resolveMcpConsumerAuthProvider(request)
        expect((await provider.tokens()).access_token).toBe('test-only')
        expect(credential).toHaveBeenLastCalledWith(reference, {
            ...scope,
            connectorBindingIds: ['connector'],
            allowWorkspaceBindingsInProject: true
        })
    })
    it('authorizes the shared client context through the real Connector boundary', async () => {
        const provider = await resolveMcpClientAuthProvider({
            toolset,
            serverName: request.serverName,
            server: request.server,
            runtimeContext: scope
        })
        expect((await provider.tokens()).access_token).toBe('test-only')
        expect(credential).toHaveBeenLastCalledWith(reference, {
            ...scope,
            workspaceId: 'workspace',
            connectorBindingIds: ['connector'],
            allowWorkspaceBindingsInProject: true
        })
    })

    it.each(['xpertId', 'conversationId', 'executionId'] as const)(
        'does not invent a missing %s when resolving shared client authorization',
        async (field) => {
            await expect(
                resolveMcpClientAuthProvider({
                    toolset,
                    serverName: request.serverName,
                    server: request.server,
                    runtimeContext: { ...scope, [field]: undefined }
                })
            ).rejects.toThrow()
            expect(credential).not.toHaveBeenCalled()
        }
    )

    it.each(['tenantId', 'organizationId', 'userId'] as const)(
        'rejects a foreign %s even when trusted fallback identity is supplied',
        async (field) => {
            await expect(
                resolveMcpClientAuthProvider({
                    toolset,
                    serverName: request.serverName,
                    server: request.server,
                    runtimeContext: { ...scope, [field]: 'foreign' },
                    fallbackIdentity: { tenantId: scope.tenantId, userId: scope.userId }
                })
            ).rejects.toThrow()
            expect(credential).not.toHaveBeenCalled()
        }
    )

    it('rechecks package revocation even for an existing MCP connection', async () => {
        const provider = await resolveMcpConsumerAuthProvider(request)
        owners.mockResolvedValue([])
        await expect(provider.tokens()).rejects.toThrow()
        expect(credential).toHaveBeenCalledTimes(1)
    })
    it('denies foreign actor scopes, forged binding IDs and changed server config', async () => {
        await expect(
            resolveMcpConsumerAuthProvider({ ...request, runtimeScope: { ...scope, organizationId: 'other' } })
        ).rejects.toThrow()
        await expect(
            resolveMcpConsumerAuthProvider({
                ...request,
                server: { ...request.server, auth: { ...auth, bindingId: 'other' } }
            })
        ).rejects.toThrow()
        currentToolset.mockResolvedValue({ ...toolset, schema: '{}' })
        await expect(resolveMcpConsumerAuthProvider(request)).rejects.toThrow()
        expect(credential).not.toHaveBeenCalled()
    })
})
