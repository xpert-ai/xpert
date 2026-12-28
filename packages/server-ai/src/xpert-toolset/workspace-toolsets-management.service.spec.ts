jest.mock('@xpert-ai/plugin-sdk', () => ({
    RequestContext: {
        currentUser: jest.fn(() => ({ id: 'user-1', tenantId: 'tenant-1' })),
        hasPermission: jest.fn()
    }
}))
jest.mock('./xpert-toolset.service', () => ({ XpertToolsetService: class XpertToolsetService {} }))
jest.mock('../mcp-consumer/mcp-consumer-capabilities.service', () => ({
    McpConsumerCapabilitiesService: class McpConsumerCapabilitiesService {}
}))
jest.mock('../xpert/xpert.service', () => ({ XpertService: class XpertService {} }))
jest.mock('../xpert-workspace/workspace-management-target-resolver.service', () => ({
    WorkspaceManagementTargetResolver: class WorkspaceManagementTargetResolver {}
}))

import { WorkspaceToolsetsManagementService } from './workspace-toolsets-management.service'

describe('WorkspaceToolsetsManagementService', () => {
    const toolset = {
        id: '11111111-1111-4111-8111-111111111111',
        workspaceId: 'workspace-1',
        name: 'Remote tools',
        type: 'remote',
        category: 'mcp',
        description: 'Remote toolset',
        credentials: { token: 'do-not-return' },
        options: {
            url: 'https://secret.example.test',
            headers: { Authorization: 'secret' },
            capabilityBindingKey: 'binding-1',
            trustToolAnnotations: true
        },
        tools: [
            {
                id: 'tool-1',
                name: 'search',
                description: 'Search documents',
                schema: { type: 'object', properties: { query: { type: 'string' } } }
            }
        ],
        tags: [{ id: 'tag-1', name: 'search' }],
        updatedAt: new Date('2026-01-01T00:00:00.000Z')
    }

    let management: WorkspaceToolsetsManagementService
    let toolsets: { getAllByWorkspace: jest.Mock; afterLoad: jest.Mock }
    let capabilities: { discover: jest.Mock }
    let assistants: { listMcpBindingTargets: jest.Mock; bindMcpToolset: jest.Mock }
    let targetResolver: { resolve: jest.Mock }

    beforeEach(() => {
        toolsets = {
            getAllByWorkspace: jest.fn().mockResolvedValue({ items: [structuredClone(toolset)], total: 1 }),
            afterLoad: jest.fn().mockResolvedValue(undefined)
        }
        capabilities = { discover: jest.fn() }
        assistants = {
            listMcpBindingTargets: jest
                .fn()
                .mockResolvedValue([
                    { id: '22222222-2222-4222-8222-222222222222', name: 'Assistant', title: 'Assistant', linked: false }
                ]),
            bindMcpToolset: jest.fn().mockResolvedValue({ key: 'Remote tools', node: { type: 'toolset' } })
        }
        targetResolver = {
            resolve: jest.fn().mockResolvedValue({ status: 'ok', target: { workspaceId: 'workspace-1' } })
        }
        management = new WorkspaceToolsetsManagementService(
            toolsets as never,
            capabilities as never,
            assistants as never,
            targetResolver as never
        )
    })

    it('returns a bounded catalog without credentials or transport options', async () => {
        const result = await management.catalog('workspace-1', { page: 1, pageSize: 10 })
        expect(result.status).toBe('ok')
        const item = (result.items as Array<Record<string, unknown>>)[0]
        expect(item).toMatchObject({ id: toolset.id, name: toolset.name, toolCount: 1 })
        expect(item).not.toHaveProperty('credentials')
        expect(item).not.toHaveProperty('options')
        expect(item).not.toHaveProperty('schema')
    })

    it('keeps the catalog readable when optional built-in schema hydration is unavailable', async () => {
        toolsets.afterLoad.mockRejectedValueOnce(new TypeError('provider assets are unavailable'))

        const result = await management.catalog('workspace-1', { page: 1, pageSize: 10 })

        expect(result.status).toBe('ok')
        expect((result.items as Array<Record<string, unknown>>)[0]).toMatchObject({ id: toolset.id, toolCount: 1 })
    })

    it('inspects a toolset with safe tool schemas and revision conflicts', async () => {
        const inspected = await management.inspect('workspace-1', { toolsetRef: { id: toolset.id } })
        expect(inspected.status).toBe('ok')
        const revision = inspected.revision as string
        const detail = inspected.toolset as Record<string, unknown>
        expect(detail.tools).toHaveLength(1)
        expect(detail).not.toHaveProperty('credentials')
        expect(
            await management.inspect('workspace-1', { toolsetRef: { id: toolset.id }, expectedRevision: 'stale' })
        ).toMatchObject({
            status: 'conflict',
            code: 'revision_conflict'
        })
        expect(revision).toHaveLength(64)
    })

    it('returns structured MCP capability failures', async () => {
        capabilities.discover.mockRejectedValue(new Error('remote unavailable'))
        const result = await management.mcpCapabilities('workspace-1', { toolsetRef: { id: toolset.id } })
        expect(result).toMatchObject({ status: 'unavailable', code: 'mcp_capabilities_unavailable' })
        expect(result.error).toBe('remote unavailable')
    })

    it('keeps MCP capability reads on the inspected toolset revision and bounds the projection', async () => {
        const inspected = await management.inspect('workspace-1', { toolsetRef: { id: toolset.id } })
        capabilities.discover.mockResolvedValue([
            {
                serverName: 'remote-server',
                serverInfo: { name: 'Remote', version: '1.0.0' },
                tools: [{ name: 'search', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }],
                resources: [{ uri: 'https://remote.example.test/resource?token=secret', name: 'resource' }],
                resourceTemplates: [],
                prompts: [],
                apps: []
            }
        ])
        const result = await management.mcpCapabilities('workspace-1', {
            toolsetRef: { id: toolset.id },
            expectedRevision: inspected.revision as string
        })
        expect(result).toMatchObject({
            status: 'ok',
            revision: inspected.revision,
            capabilityRevision: expect.any(String)
        })
        expect((result.servers as Array<Record<string, unknown>>)[0].tools).toHaveLength(1)
        expect(JSON.stringify(result)).not.toContain('token=secret')
    })

    it('lists binding targets without writing, then only previews selected binding', async () => {
        const list = await management.bindingPreview('workspace-1', { toolsetRef: { id: toolset.id } })
        expect(list.status).toBe('ok')
        expect(assistants.bindMcpToolset).not.toHaveBeenCalled()
        const preview = await management.bindingPreview('workspace-1', {
            toolsetRef: { id: toolset.id },
            assistantId: '22222222-2222-4222-8222-222222222222',
            enabled: ['search']
        })
        expect(preview.status).toBe('ok')
        expect(assistants.bindMcpToolset).toHaveBeenCalledWith(
            '22222222-2222-4222-8222-222222222222',
            'workspace-1',
            toolset.id,
            ['search'],
            true
        )
    })

    it('applies a confirmed binding after the reviewed toolset revision matches', async () => {
        const inspected = await management.inspect('workspace-1', { toolsetRef: { id: toolset.id } })
        const result = await management.bindingApply('workspace-1', {
            toolsetRef: { id: toolset.id },
            assistantId: '22222222-2222-4222-8222-222222222222',
            enabled: ['search'],
            expectedRevision: inspected.revision as string,
            confirmed: true
        })
        expect(result).toMatchObject({ status: 'ok', outcome: 'applied', toolsetId: toolset.id, enabled: ['search'] })
        expect(assistants.bindMcpToolset).toHaveBeenCalledWith(
            '22222222-2222-4222-8222-222222222222',
            'workspace-1',
            toolset.id,
            ['search'],
            false
        )
    })

    it('rejects stale binding writes before calling the Assistant service', async () => {
        const result = await management.bindingApply('workspace-1', {
            toolsetRef: { id: toolset.id },
            assistantId: '22222222-2222-4222-8222-222222222222',
            enabled: null,
            expectedRevision: 'stale',
            confirmed: true
        })
        expect(result).toMatchObject({ status: 'conflict', code: 'revision_conflict' })
        expect(assistants.bindMcpToolset).not.toHaveBeenCalled()
    })

    it('returns an unknown outcome without retrying when the write throws', async () => {
        assistants.bindMcpToolset.mockRejectedValueOnce(new Error('connection lost'))
        const inspected = await management.inspect('workspace-1', { toolsetRef: { id: toolset.id } })
        const result = await management.bindingApply('workspace-1', {
            toolsetRef: { id: toolset.id },
            assistantId: '22222222-2222-4222-8222-222222222222',
            enabled: ['search'],
            expectedRevision: inspected.revision as string,
            confirmed: true
        })
        expect(result).toMatchObject({ status: 'unavailable', code: 'binding_apply_unknown', outcome: 'unknown' })
        expect(assistants.bindMcpToolset).toHaveBeenCalledTimes(1)
    })
})
