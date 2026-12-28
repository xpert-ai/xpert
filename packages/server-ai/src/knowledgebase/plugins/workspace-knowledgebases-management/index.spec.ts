import { WorkspaceKnowledgebasesManagementMiddleware } from './index'

describe('WorkspaceKnowledgebasesManagementMiddleware', () => {
    it('exposes bounded knowledgebase tools without middleware hooks', async () => {
        const management = {
            catalog: jest.fn(),
            documentsStatus: jest.fn(),
            indexStatus: jest.fn(),
            startProcessing: jest.fn()
        }
        const strategy = new WorkspaceKnowledgebasesManagementMiddleware(management as never)
        expect(strategy.getToolNames().sort()).toEqual([
            'workspace_knowledgebase_documents',
            'workspace_knowledgebase_index_status',
            'workspace_knowledgebase_start_processing',
            'workspace_knowledgebases_catalog'
        ])
        const middleware = strategy.createMiddleware({}, { projectId: 'project-1' } as never)
        expect(middleware.tools.map((item) => item.name).sort()).toEqual(strategy.getToolNames().sort())
        expect(middleware).not.toHaveProperty('wrapModelCall')
        expect(middleware).not.toHaveProperty('wrapToolCall')
        expect(middleware.tools.every((item) => item.verboseParsingErrors === true)).toBe(true)
        await middleware.tools.find((item) => item.name === 'workspace_knowledgebases_catalog')?.invoke({})
        expect(management.catalog).toHaveBeenCalledWith('project-1', {})
    })
})
