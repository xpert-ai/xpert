import { WorkspaceXpertsManagementMiddleware } from './index'

describe('WorkspaceXpertsManagementMiddleware', () => {
    it('exposes bounded catalog, inspect, graph diff, and prompt update tools without hooks', async () => {
        const management = {
            catalog: jest.fn(),
            inspect: jest.fn(),
            diff: jest.fn(),
            updatePrompt: jest.fn()
        }
        const strategy = new WorkspaceXpertsManagementMiddleware(management as never)
        expect(strategy.getToolNames().sort()).toEqual([
            'workspace_xpert_graph_diff',
            'workspace_xpert_inspect',
            'workspace_xpert_update_prompt',
            'workspace_xperts_catalog'
        ])
        const middleware = strategy.createMiddleware({}, { projectId: '11111111-1111-4111-8111-111111111111' } as never)
        expect(middleware.tools.map((item) => item.name).sort()).toEqual(strategy.getToolNames().sort())
        expect(middleware).not.toHaveProperty('wrapModelCall')
        expect(middleware).not.toHaveProperty('wrapToolCall')
        expect(middleware.tools.every((item) => item.metadata?.toolName && item.metadata?.toolDisplay)).toBe(true)
        expect(middleware.tools.every((item) => item.verboseParsingErrors === true)).toBe(true)

        const catalog = middleware.tools.find((item) => item.name === 'workspace_xperts_catalog')
        const schema = catalog?.schema
        expect(schema && typeof schema === 'object' && typeof Reflect.get(schema, 'safeParse') === 'function').toBe(
            true
        )
        if (!schema || typeof schema !== 'object') throw new Error('catalog schema is unavailable')
        const safeParse = Reflect.get(schema, 'safeParse')
        if (typeof safeParse !== 'function') throw new Error('catalog schema parser is unavailable')
        expect(safeParse.call(schema, { extra: true }).success).toBe(false)

        const inspect = middleware.tools.find((item) => item.name === 'workspace_xpert_inspect')
        expect(inspect).toBeDefined()
        await inspect?.invoke({ assistantId: 'assistant-1' })
        expect(management.inspect).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', {
            assistantId: 'assistant-1'
        })

        const update = middleware.tools.find((item) => item.name === 'workspace_xpert_update_prompt')
        expect(update).toBeDefined()
        const updateSchema = update?.schema
        expect(
            updateSchema &&
                typeof updateSchema === 'object' &&
                typeof Reflect.get(updateSchema, 'safeParse') === 'function'
        ).toBe(true)
        await update?.invoke({
            assistantId: 'assistant-1',
            prompt: 'new prompt',
            expectedRevision: 'revision',
            confirmed: true
        })
        expect(management.updatePrompt).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', {
            assistantId: 'assistant-1',
            prompt: 'new prompt',
            expectedRevision: 'revision',
            confirmed: true
        })
    })
})
