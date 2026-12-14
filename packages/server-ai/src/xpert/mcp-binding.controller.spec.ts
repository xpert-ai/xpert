import { TXpertTeamDraft, XpertToolsetCategoryEnum, XpertTypeEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { McpBindingController } from './mcp-binding.controller'
import { XpertService } from './xpert.service'

jest.mock('./guards/xpert.guard', () => ({ XpertGuard: class XpertGuard {} }))
jest.mock('../xpert-workspace/guards/workspace-authoring.guard', () => ({ WorkspaceAuthoringGuard: class {} }))
jest.mock('../xpert-workspace', () => ({ XpertWorkspaceBaseService: class {} }))

describe('MCP assistant draft binding', () => {
    afterEach(() => jest.restoreAllMocks())

    const scope = { tenantId: 'tenant', organizationId: 'org', workspaceId: 'ws' }
    const input = { workspaceId: 'ws', toolsetId: 'mcp', enabled: ['read'] }
    const agent = { key: 'main' }
    const publishedConfig = { recursionLimit: 77, interruptBefore: ['submit'] }
    const existing = { key: 'main/other', type: 'toolset' as const, from: 'main', to: 'other' }
    const original: TXpertTeamDraft = {
        team: { agent, title: 'Pending title', agentConfig: { recursionLimit: 40 } },
        nodes: [
            { key: 'main', type: 'agent', entity: agent, position: { x: 0, y: 0 } },
            {
                key: 'other',
                type: 'toolset',
                entity: { id: 'other', name: 'Other', category: XpertToolsetCategoryEnum.MCP },
                position: { x: 1, y: 1 }
            }
        ],
        connections: [existing]
    }

    function setup(draft: TXpertTeamDraft | null = original) {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId)
        const assistant = structuredClone({
            ...scope,
            id: 'assistant',
            type: XpertTypeEnum.Agent,
            version: '1',
            agent,
            title: 'Published title',
            agentConfig: publishedConfig,
            copilotModel: { id: 'model', model: 'primary' },
            features: { suggestions: { enabled: true } },
            graph: { nodes: original.nodes, connections: original.connections },
            draft: structuredClone(draft)
        })
        const findOne = jest.fn().mockResolvedValue({
            id: 'mcp',
            name: 'Demo',
            category: XpertToolsetCategoryEnum.MCP,
            type: 'http',
            schema: 'private',
            tools: [
                { name: 'read', disabled: false },
                { name: 'write', disabled: true }
            ]
        })
        const lock = jest.fn(async () => structuredClone(assistant))
        const update = jest.fn(async (_where, patch: { draft: TXpertTeamDraft }) => Object.assign(assistant, patch))
        const repository = { findOne: lock, update }
        const manager = {
            findOne,
            transaction: jest.fn(async (write) => write({ getRepository: () => repository }))
        }
        const validate = jest.fn().mockResolvedValue([])
        const assertWorkspaceAuthoringAccess = jest.fn().mockResolvedValue({})
        const findAll = jest.fn().mockImplementation(async () => ({ items: [assistant] }))
        const service = Object.assign(Object.create(XpertService.prototype), {
            assertWorkspaceAuthoringAccess,
            findAll,
            findOne: jest.fn(async () => structuredClone(assistant)),
            repository: { manager },
            validate
        })
        return {
            controller: new McpBindingController(service),
            assistant,
            findOne,
            update,
            lock,
            validate,
            findAll,
            assertWorkspaceAuthoringAccess
        }
    }

    it('reads the saved draft on refresh without exposing graph, draft or credentials', async () => {
        const { controller, findAll, assertWorkspaceAuthoringAccess } = setup(null)
        const targets = () => controller.targets(scope.workspaceId, input.toolsetId)
        expect(await targets()).toMatchObject([{ linked: false }])
        expect(assertWorkspaceAuthoringAccess).toHaveBeenCalledWith(scope.workspaceId)
        expect(findAll).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { workspaceId: scope.workspaceId, type: XpertTypeEnum.Agent, latest: true }
            })
        )
        await controller.bind('assistant', input)
        expect(await targets()).toEqual([{ id: 'assistant', title: 'Published title', linked: true }])
    })

    it('respects draft removals, main agent scope and incomplete bindings', async () => {
        const { controller, assistant, findAll } = setup()
        const childEdge = { ...existing, from: 'child' }
        findAll.mockResolvedValueOnce({
            items: [
                { ...assistant, id: 'published', draft: null },
                { ...assistant, id: 'removed', draft: { ...original, connections: [] } },
                { ...assistant, id: 'child', draft: { ...original, connections: [childEdge] } },
                { ...assistant, id: 'incomplete', draft: { ...original, nodes: [original.nodes[0]] } },
                { ...assistant, id: 'legacy', draft: null, graph: null, toolsets: [{ id: 'other' }] },
                { ...assistant, id: 'inactive', active: false }
            ]
        })
        const targets = await controller.targets(scope.workspaceId, 'other')
        expect(targets.map(({ id, linked }) => [id, linked])).toEqual([
            ['published', true],
            ['removed', false],
            ['child', false],
            ['incomplete', false],
            ['legacy', true]
        ])
    })

    it('does not query assistants without workspace authoring access', async () => {
        const { controller, assertWorkspaceAuthoringAccess, findAll } = setup()
        assertWorkspaceAuthoringAccess.mockRejectedValueOnce(new Error('denied'))
        await expect(controller.targets(scope.workspaceId, input.toolsetId)).rejects.toThrow('denied')
        expect(findAll).not.toHaveBeenCalled()
    })

    it('appends only a reference, preserving pending edits and avoiding duplicate writes', async () => {
        const { controller, assistant, findOne, update, lock } = setup()
        await controller.bind('assistant', input)
        await controller.bind('assistant', input)
        expect(findOne).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ where: { ...scope, id: 'mcp', category: XpertToolsetCategoryEnum.MCP } })
        )
        const where = { ...scope, id: 'assistant', type: XpertTypeEnum.Agent }
        expect(lock).toHaveBeenCalledWith(
            expect.objectContaining({
                where,
                loadEagerRelations: false,
                lock: { mode: 'pessimistic_write' }
            })
        )
        expect(update).toHaveBeenCalledTimes(1)
        expect(update).toHaveBeenCalledWith(where, { draft: assistant.draft })
        expect(assistant.draft.team).toMatchObject(original.team)
        expect(assistant.draft.connections).toEqual([existing, expect.objectContaining({ from: 'main', to: 'mcp' })])
        expect(JSON.stringify(assistant.draft)).not.toContain('private')
    })

    it('seeds the first draft from the published configuration without changing the publication', async () => {
        const { controller, assistant } = setup(null)
        await controller.bind('assistant', input)
        expect(assistant.draft.team).toMatchObject({
            title: assistant.title,
            agent,
            agentConfig: publishedConfig,
            copilotModel: assistant.copilotModel,
            features: assistant.features
        })
        expect(assistant.draft.team).not.toHaveProperty('graph')
        expect(assistant.draft.team).not.toHaveProperty('draft')
        expect(assistant.graph).toEqual({ nodes: original.nodes, connections: original.connections })
        expect(assistant.draft.connections).toHaveLength(2)
    })

    it('rejects an intervening Studio save even when the published version has not changed', async () => {
        const { controller, assistant, validate, update } = setup()
        const edit = { key: 'main/edited', type: 'toolset' as const, from: 'main', to: 'edited' }
        validate.mockImplementationOnce(async () => {
            assistant.draft.connections.push(edit)
            return []
        })
        await expect(controller.bind('assistant', input)).rejects.toMatchObject({ status: 409 })
        expect(update).not.toHaveBeenCalled()
        expect(assistant.draft.connections).toEqual([existing, edit])
        expect(assistant.graph.connections).toEqual([existing])
    })

    it('rejects changes to the published graph while preparing a first draft', async () => {
        const { controller, assistant, validate, update } = setup(null)
        validate.mockImplementationOnce(async () => {
            assistant.graph.nodes[0].position.x = 123
            return []
        })
        await expect(controller.bind('assistant', input)).rejects.toMatchObject({ status: 409 })
        expect(update).not.toHaveBeenCalled()
        expect(assistant.draft).toBeNull()
    })

    it('persists a missing node once without duplicating its existing connection', async () => {
        const link = { key: 'main/mcp', type: 'toolset' as const, from: 'main', to: 'mcp' }
        const { controller, assistant, update } = setup({ ...original, connections: [existing, link] })
        await controller.bind('assistant', input)
        await controller.bind('assistant', input)
        expect(update).toHaveBeenCalledTimes(1)
        expect(assistant.draft.connections).toEqual([existing, link])
        expect(assistant.draft.nodes.map((node) => node.key)).toEqual(['main', 'other', 'mcp'])
    })

    it('restores a missing connection without replacing a customized toolset node', async () => {
        const { controller, assistant, update } = setup()
        const node = {
            key: 'mcp',
            type: 'toolset' as const,
            entity: { id: 'mcp', name: 'Custom name', category: XpertToolsetCategoryEnum.MCP },
            position: { x: 777, y: 321 }
        }
        assistant.draft.nodes.push(node)
        await controller.bind('assistant', input)
        await controller.bind('assistant', input)
        expect(update).toHaveBeenCalledTimes(1)
        expect(assistant.draft.nodes).toEqual([...original.nodes, node])
        expect(assistant.draft.connections).toEqual([existing, expect.objectContaining({ from: 'main', to: 'mcp' })])
    })

    it('refuses a changed tool selection or a different workspace without writing any draft', async () => {
        const { controller, update } = setup()
        await expect(controller.bind('assistant', { ...input, enabled: ['write'] })).rejects.toThrow()
        await expect(controller.bind('assistant', { ...input, workspaceId: 'elsewhere' })).rejects.toThrow()
        expect(update).not.toHaveBeenCalled()
    })
})
