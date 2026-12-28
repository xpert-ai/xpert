import { WorkspaceToolsetsManagementMiddleware } from './index'

describe('WorkspaceToolsetsManagementMiddleware', () => {
    it('exposes bounded catalog, inspect, capabilities, binding preview, and confirmed binding apply tools', () => {
        const management = {
            catalog: jest.fn(),
            inspect: jest.fn(),
            mcpCapabilities: jest.fn(),
            bindingPreview: jest.fn(),
            bindingApply: jest.fn()
        }
        const strategy = new WorkspaceToolsetsManagementMiddleware(management as never)
        expect(strategy.getToolNames().sort()).toEqual([
            'workspace_mcp_binding_apply',
            'workspace_mcp_binding_preview',
            'workspace_mcp_capabilities',
            'workspace_toolset_inspect',
            'workspace_toolsets_catalog'
        ])
        const middleware = strategy.createMiddleware({}, { workspaceId: 'workspace-1' } as never)
        expect(middleware.tools.map((item) => item.name).sort()).toEqual(strategy.getToolNames().sort())
        expect(middleware).not.toHaveProperty('wrapModelCall')
        expect(middleware).not.toHaveProperty('wrapToolCall')
        expect(middleware.tools.every((item) => item.metadata?.toolName && item.metadata?.toolDisplay)).toBe(true)
        expect(middleware.tools.every((item) => item.verboseParsingErrors === true)).toBe(true)
        const catalog = middleware.tools.find((item) => item.name === 'workspace_toolsets_catalog')
        const schema = catalog?.schema
        expect(schema && typeof schema === 'object' && typeof Reflect.get(schema, 'safeParse') === 'function').toBe(
            true
        )
        if (!schema || typeof schema !== 'object') throw new Error('catalog schema is unavailable')
        const safeParse = Reflect.get(schema, 'safeParse')
        if (typeof safeParse !== 'function') throw new Error('catalog schema parser is unavailable')
        expect(safeParse.call(schema, { extra: true }).success).toBe(false)
    })
})
