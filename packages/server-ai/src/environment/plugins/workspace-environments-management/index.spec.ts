import { WorkspaceEnvironmentsManagementMiddleware } from './index'

describe('WorkspaceEnvironmentsManagementMiddleware', () => {
    it('exposes bounded environment tools without middleware hooks', async () => {
        const management = {
            catalog: jest.fn(),
            inspect: jest.fn(),
            default: jest.fn()
        }
        const strategy = new WorkspaceEnvironmentsManagementMiddleware(management as never)
        expect(strategy.getToolNames().sort()).toEqual([
            'workspace_environment_default',
            'workspace_environment_inspect',
            'workspace_environment_set_default',
            'workspace_environment_update_variables',
            'workspace_environments_catalog'
        ])
        const middleware = strategy.createMiddleware({}, { projectId: 'project-1' } as never)
        expect(middleware.tools.map((item) => item.name).sort()).toEqual(strategy.getToolNames().sort())
        expect(middleware).not.toHaveProperty('wrapModelCall')
        expect(middleware).not.toHaveProperty('wrapToolCall')
        expect(middleware.tools.every((item) => item.verboseParsingErrors === true)).toBe(true)
        const catalog = middleware.tools.find((item) => item.name === 'workspace_environments_catalog')
        await catalog?.invoke({})
        expect(management.catalog).toHaveBeenCalledWith('project-1', {})
        const defaultTool = middleware.tools.find((item) => item.name === 'workspace_environment_default')
        await defaultTool?.invoke({})
        expect(management.default).toHaveBeenCalledWith('project-1', {})
    })
})
