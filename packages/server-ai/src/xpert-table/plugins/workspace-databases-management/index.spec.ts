import { WorkspaceDatabasesManagementMiddleware } from './index'

describe('WorkspaceDatabasesManagementMiddleware', () => {
    it('exposes bounded database tools without middleware hooks', async () => {
        const management = {
            catalog: jest.fn(),
            schemas: jest.fn(),
            tables: jest.fn(),
            health: jest.fn()
        }
        const strategy = new WorkspaceDatabasesManagementMiddleware(management as never)
        expect(strategy.getToolNames().sort()).toEqual([
            'workspace_database_health',
            'workspace_database_schemas',
            'workspace_database_tables',
            'workspace_databases_catalog'
        ])
        const middleware = strategy.createMiddleware({}, { projectId: 'project-1' } as never)
        expect(middleware.tools.map((item) => item.name).sort()).toEqual(strategy.getToolNames().sort())
        expect(middleware).not.toHaveProperty('wrapModelCall')
        expect(middleware).not.toHaveProperty('wrapToolCall')
        expect(middleware.tools.every((item) => item.verboseParsingErrors === true)).toBe(true)
        const catalog = middleware.tools.find((item) => item.name === 'workspace_databases_catalog')
        await catalog?.invoke({})
        expect(management.catalog).toHaveBeenCalledWith('project-1', {})
        const schemas = middleware.tools.find((item) => item.name === 'workspace_database_schemas')
        await schemas?.invoke({ databaseRef: { id: '00000000-0000-0000-0000-000000000002' } })
        expect(management.schemas).toHaveBeenCalledWith('project-1', {
            databaseRef: { id: '00000000-0000-0000-0000-000000000002' }
        })
    })
})
