import { WorkspaceSkillsManagementMiddleware } from './index'

describe('WorkspaceSkillsManagementMiddleware', () => {
    it('exposes bounded tools without model or tool hooks', () => {
        const management = {
            catalog: jest.fn(),
            inspect: jest.fn(),
            readFile: jest.fn(),
            installPreview: jest.fn(),
            install: jest.fn()
        }
        const strategy = new WorkspaceSkillsManagementMiddleware(management as never)
        expect(strategy.getToolNames().sort()).toEqual([
            'workspace_skill_inspect',
            'workspace_skill_install',
            'workspace_skill_install_preview',
            'workspace_skill_read_file',
            'workspace_skills_catalog'
        ])
        const middleware = strategy.createMiddleware({}, { workspaceId: 'workspace-1' } as never)
        expect(middleware.tools.map((item) => item.name).sort()).toEqual(strategy.getToolNames().sort())
        expect(middleware).not.toHaveProperty('wrapModelCall')
        expect(middleware).not.toHaveProperty('wrapToolCall')
        expect(middleware.tools.every((item) => item.metadata?.toolName)).toBe(true)
        const read = middleware.tools.find((item) => item.name === 'workspace_skill_read_file')
        const schema = read?.schema
        expect(schema && typeof schema === 'object' && typeof Reflect.get(schema, 'safeParse') === 'function').toBe(
            true
        )
        if (!schema || typeof schema !== 'object') throw new Error('read schema is unavailable')
        const safeParse = Reflect.get(schema, 'safeParse')
        if (typeof safeParse !== 'function') throw new Error('read schema parser is unavailable')
        expect(safeParse.call(schema, { skillRef: { id: 'skill-1' }, path: '../secret' }).success).toBe(true)
        expect(
            safeParse.call(schema, { skillRef: { id: 'skill-1' }, path: 'scripts/run.sh', extra: true }).success
        ).toBe(false)
    })
})
