import { WorkspaceConnectorsManagementMiddleware } from './index'

describe('WorkspaceConnectorsManagementMiddleware', () => {
    it('exposes bounded connector and plugin resource tools without hooks', async () => {
        const management = {
            catalog: jest.fn(),
            inspect: jest.fn(),
            health: jest.fn(),
            pluginResourcesCatalog: jest.fn()
        }
        const strategy = new WorkspaceConnectorsManagementMiddleware(management as never)
        expect(strategy.getToolNames().sort()).toEqual(
            [
                'workspace_connector_health',
                'workspace_connector_inspect',
                'workspace_connectors_catalog',
                'workspace_plugin_resources_catalog'
            ].sort()
        )
        const middleware = strategy.createMiddleware({}, { projectId: 'project-1' } as never)
        expect(middleware).not.toHaveProperty('wrapModelCall')
        expect(middleware).not.toHaveProperty('wrapToolCall')
        expect(middleware.tools.every((item) => item.verboseParsingErrors === true)).toBe(true)
        await middleware.tools.find((item) => item.name === 'workspace_connectors_catalog')?.invoke({})
        expect(management.catalog).toHaveBeenCalledWith('project-1', {})
    })
})
