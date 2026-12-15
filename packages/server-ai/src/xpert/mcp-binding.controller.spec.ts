import { TXpertTeamDraft, XpertToolsetCategoryEnum, XpertTypeEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { targetFingerprint } from '../mcp-consumer/upgrade/fingerprint'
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
            commandBus: { execute: jest.fn().mockRejectedValue(new Error('denied')) },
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
        expect(await targets()).toEqual([
            { id: 'assistant', title: 'Published title', linked: true, enabled: ['read'] }
        ])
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

    it('hides restricted business area assistants from the target chooser', async () => {
        const { controller, findAll, assistant } = setup()
        findAll.mockResolvedValue({ items: [{ ...assistant, businessAreaId: 'private' }] })
        await expect(controller.targets('ws', 'mcp')).resolves.toEqual([])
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
        expect(assistant.draft.nodes.slice(1)).toEqual([original.nodes[1], node])
        expect(assistant.draft.team.agent.options.availableTools).toEqual({ 'Custom name': ['read'] })
        expect(assistant.draft.connections).toEqual([existing, expect.objectContaining({ from: 'main', to: 'mcp' })])
    })

    it('refuses a changed tool selection or a different workspace without writing any draft', async () => {
        const { controller, update } = setup()
        await expect(controller.bind('assistant', { ...input, enabled: ['write'] })).rejects.toThrow()
        await expect(controller.bind('assistant', { ...input, workspaceId: 'elsewhere' })).rejects.toThrow()
        expect(update).not.toHaveBeenCalled()
    })

    it('composes a selection without writing the draft or returning tool secrets', async () => {
        const { controller, update, findOne } = setup()
        findOne.mockResolvedValue({
            id: 'mcp',
            name: 'Demo',
            category: XpertToolsetCategoryEnum.MCP,
            tools: [{ name: 'read' }, { name: 'more' }],
            schema: 'private'
        })
        const preview = await controller.compose('assistant', input)
        expect(preview).toMatchObject({
            agentKey: 'main',
            key: 'Demo',
            node: { key: 'mcp' },
            edge: { from: 'main', to: 'mcp' }
        })
        expect(preview).not.toHaveProperty('nodes')
        expect(preview).not.toHaveProperty('team')
        expect(JSON.stringify(preview)).not.toContain('private')
        expect(update).not.toHaveBeenCalled()
    })
    function withOfflineTools() {
        const context = setup()
        const schema = JSON.stringify({ mcpServers: { docs: { url: 'https://example.test' } } })
        context.findOne.mockResolvedValue({
            ...scope,
            id: 'mcp',
            name: 'Demo',
            category: XpertToolsetCategoryEnum.MCP,
            schema,
            tools: ['read', 'more', 'offline', 'added', 'disabled'].map((name) => ({
                name,
                disabled: name === 'disabled'
            })),
            mcpToolSnapshot: {
                target: targetFingerprint({ schema }),
                tools: {
                    read: { hash: 'r', explicit: false },
                    more: { hash: 'm', explicit: true },
                    offline: { hash: null, explicit: false },
                    added: { hash: null, explicit: true },
                    disabled: { hash: 'd', explicit: false }
                }
            }
        })
        return context
    }

    it('retains only previously bound inactive tools during edits and clears them on unlink', async () => {
        const { controller, assistant, update } = withOfflineTools()
        await controller.bind('assistant', input)
        const draft = assistant.draft
        expect(draft.team.agent.options.availableTools.Demo).toEqual(['read'])
        draft.team.agent.options.availableTools.Demo = ['read', 'offline', 'disabled']
        for (const name of ['offline', 'added', 'disabled', 'unknown']) {
            await expect(controller.bind('assistant', { ...input, enabled: ['more', name] })).rejects.toThrow()
        }
        const preview = await controller.compose('assistant', { ...input, enabled: ['more'] })
        expect(preview).toMatchObject({ enabled: ['more', 'offline', 'disabled'] })
        expect(update).toHaveBeenCalledTimes(1)
        await controller.bind('assistant', { ...input, enabled: ['more'] })
        const availableTools = { Demo: ['more', 'offline', 'disabled'] }
        expect(assistant.draft.team.agent.options.availableTools).toEqual(availableTools)
        expect(assistant.draft.nodes[0].entity).toMatchObject({ options: { availableTools } })
        await controller.unlink('assistant', 'ws', 'mcp')
        expect(assistant.draft.team.agent.options.availableTools).toEqual({})
    })

    it('retains legacy offline tools without granting newly installed tools implicitly', async () => {
        const { controller, assistant } = withOfflineTools()
        await controller.bind('assistant', input)
        const draft = assistant.draft
        delete draft.team.agent.options.availableTools.Demo
        const main = draft.nodes[0]
        if (main.type === 'agent') delete main.entity.options.availableTools.Demo
        await controller.bind('assistant', input)
        expect(assistant.draft.team.agent.options.availableTools).toEqual({ Demo: ['read', 'offline'] })
    })

    it('keeps selections independent and removes only the main edge', async () => {
        const a = setup()
        const b = setup()
        for (const { findOne } of [a, b])
            findOne.mockResolvedValue({
                id: 'mcp',
                name: 'Demo',
                category: XpertToolsetCategoryEnum.MCP,
                tools: [
                    { name: 'read', disabled: false },
                    { name: 'more', disabled: false }
                ]
            })
        await a.controller.bind('assistant', input)
        await b.controller.bind('assistant', { ...input, enabled: ['more'] })
        expect(b.assistant.draft.team.agent.options.availableTools).toEqual({ Demo: ['more'] })
        const sub = { ...existing, key: 'sub/mcp', from: 'sub', to: 'mcp' }
        a.assistant.draft.connections.push(sub)
        await a.controller.unlink('assistant', 'ws', 'mcp')
        expect(a.assistant.draft.connections).toEqual([existing, sub])
        expect(a.assistant.draft.nodes.map((n) => n.key)).toContain('mcp')
        expect(a.assistant.draft.team.agent.options.availableTools).toEqual({})
        expect(b.assistant.draft.team.agent.options.availableTools).toEqual({ Demo: ['more'] })
    })
    it('keeps tool restrictions from both the draft team and the main node when binding and unbinding', async () => {
        const draft = structuredClone(original)
        draft.team.agent.options = { availableTools: { Other: ['read_only'], Shared: ['old'] } }
        const node = draft.nodes[0]
        if (node.type !== 'agent') throw new Error('Missing main node')
        node.entity = { key: 'main', options: { availableTools: { Local: ['search'], Shared: ['current'] } } }
        const { controller, assistant } = setup(draft)
        await expect(controller.targets('ws', 'other')).resolves.toMatchObject([{ enabled: ['read_only'] }])

        const preserved = { Other: ['read_only'], Local: ['search'], Shared: ['current'] }
        await controller.bind('assistant', input)
        expect(assistant.draft.team.agent.options.availableTools).toEqual({ ...preserved, Demo: ['read'] })
        expect(assistant.draft.nodes[0].entity).toMatchObject({
            options: { availableTools: { ...preserved, Demo: ['read'] } }
        })
        await controller.unlink('assistant', 'ws', 'mcp')
        expect(assistant.draft.team.agent.options.availableTools).toEqual(preserved)
        expect(assistant.draft.nodes[0].entity).toMatchObject({ options: { availableTools: preserved } })
    })

    it('unlinks all duplicate main edges, retaining independent references and their node', async () => {
        const { controller, assistant } = setup()
        await controller.bind('assistant', input)
        const duplicate = { ...existing, key: 'dup', to: 'mcp' }
        const child = { ...duplicate, key: 'child/mcp', from: 'child' }
        assistant.draft.connections.push(duplicate, child)
        await controller.unlink('assistant', 'ws', 'mcp')
        expect(assistant.draft.connections).toEqual([existing, child])
        expect(assistant.draft.nodes.some((node) => node.key === 'mcp')).toBe(true)
        await expect(controller.targets('ws', 'mcp')).resolves.toMatchObject([{ linked: false }])
    })

    it.each(['readonly', 'managed'])('blocks edits if a later duplicate edge is %s', async (protection) => {
        const { controller, assistant, update } = setup()
        await controller.bind('assistant', input)
        const duplicate = { ...existing, key: 'dup', to: 'mcp', readonly: protection === 'readonly' }
        assistant.draft.connections.push(duplicate)
        if (protection === 'managed') {
            assistant.draft.team.options = {
                assistantCapabilities: {
                    version: 1,
                    agentKey: 'main',
                    selected: [],
                    nodes: [],
                    connections: [{ key: duplicate.key, after: duplicate }],
                    instructions: ''
                }
            }
        }
        update.mockClear()
        await expect(controller.targets('ws', 'mcp')).resolves.toMatchObject([{ linked: true, locked: true }])
        await expect(controller.compose('assistant', { ...input, enabled: null })).rejects.toThrow()
        await expect(controller.unlink('assistant', 'ws', 'mcp')).rejects.toThrow()
        expect(update).not.toHaveBeenCalled()
    })

    it('rejects duplicates, empty, missing and locked selections', async () => {
        const { controller, assistant, update } = setup()
        for (const enabled of [[], ['read', 'read'], ['gone']])
            await expect(controller.bind('assistant', { ...input, enabled })).rejects.toThrow()
        assistant.draft.nodes[0].readonly = true
        await expect(controller.bind('assistant', input)).rejects.toThrow()
        expect(update).not.toHaveBeenCalled()
    })
})
