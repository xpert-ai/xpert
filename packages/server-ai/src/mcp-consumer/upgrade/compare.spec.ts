import { IXpertToolset, XpertToolsetCategoryEnum, WorkflowNodeTypeEnum, TXpertGraph } from '@xpert-ai/contracts'
import { compareCapabilities, Observation, matchesToolVersion } from './compare'
import { fingerprint, targetFingerprint, toolFingerprint } from './fingerprint'
import { isToolInstalled, assertCurrentTool } from './policy'
import { impactedNodes } from './impact'
import type { McpConsumer } from '../mcp-consumer'

const observe = (name: string, type = 'string'): Observation => ({
    name,
    server: 'docs',
    tool: { name, inputSchema: { type: 'object', properties: { query: { type } } }, description: 'Lookup' }
})
const read = observe('read')
const more = observe('write')
const service: IXpertToolset = {
    id: 'docs',
    name: 'Docs',
    category: XpertToolsetCategoryEnum.MCP,
    schema: JSON.stringify({ mcpServers: { docs: { url: 'https://example.test', headers: { key: 'private' } } } }),
    tools: [{ name: 'read', disabled: false, schema: read.tool.inputSchema, description: 'Lookup' }]
}
const initial = () => compareCapabilities(service, undefined, [read]).snapshot

describe('Workspace tool upgrades', () => {
    it('does not store secrets, change settings or report changes for matching legacy tools', () => {
        const snapshot = initial()
        expect(JSON.stringify(snapshot)).not.toContain('private')
        expect(snapshot.tools.read.explicit).toBe(false)
        expect(compareCapabilities(service, snapshot, [read]).changes).toEqual([])
        expect(fingerprint({ x: 1, y: 2 })).toEqual(fingerprint({ y: 2, x: 1 }))
        expect(isToolInstalled(service, undefined, 'read')).toBe(true)
    })
    it('installs new tools only for explicit bindings and rejects duplicate names', () => {
        const { changes, snapshot, updates } = compareCapabilities(service, initial(), [read, more])
        expect(changes.map((c) => c.kind)).toEqual(['added'])
        expect(updates).toEqual([more])
        expect(() => compareCapabilities(service, initial(), [read, more, more])).toThrow()
        expect(snapshot.tools.write.explicit).toBe(true)
        expect(service.tools).toHaveLength(1)
    })
    it('keeps additions explicit even if a service editor has already saved a row', () => {
        const synced = {
            ...service,
            tools: [
                ...service.tools,
                { name: 'write', disabled: false, schema: more.tool.inputSchema, description: 'Lookup' }
            ]
        }
        const before = initial()
        const { snapshot, changes } = compareCapabilities(synced, before, [read, more])
        expect(isToolInstalled(synced, before, 'write')).toBe(false)
        expect(changes[0].kind).toBe('added')
        expect(snapshot.tools.write.explicit).toBe(true)
        expect(compareCapabilities(synced, snapshot, [read, more]).changes).toEqual([])
    })
    it('preserves implicit legacy access when definitions change or return', () => {
        const changed = observe('read', 'integer')
        const { snapshot } = compareCapabilities(service, undefined, [changed])
        expect(snapshot.tools.read.explicit).toBe(false)
        const missing = compareCapabilities(service, snapshot, [])
        expect(missing.snapshot.tools.read.hash).toBeNull()
        expect(missing.changes[0].kind).toBe('missing')
        expect(isToolInstalled(service, missing.snapshot, 'read')).toBe(false)
        expect(compareCapabilities(service, missing.snapshot, []).changes).toEqual([])
        const restored = compareCapabilities(service, missing.snapshot, [read])
        expect(restored.changes[0].kind).toBe('changed')
        expect(restored.snapshot.tools.read.explicit).toBe(false)
        expect(service.tools[0].disabled).toBe(false)
    })
    it('stops a changed service, arguments or annotations before an old session can invoke it', async () => {
        const saved = initial()
        const changed = observe('read', 'integer')
        const other = { ...service, schema: '{"servers":{"docs":{"url":"https://other.test"}}}' }
        expect(isToolInstalled(other, saved, 'read')).toBe(false)
        expect(compareCapabilities(service, saved, [changed]).changes[0]).toMatchObject({
            before: read.tool.inputSchema,
            after: changed.tool.inputSchema
        })
        expect(
            matchesToolVersion(
                saved,
                'read',
                targetFingerprint(service),
                toolFingerprint('docs', { ...read.tool, annotations: { destructiveHint: true } })
            )
        ).toBe(false)
        const list = jest
            .fn()
            .mockResolvedValueOnce([read.tool])
            .mockResolvedValueOnce([changed.tool])
            .mockResolvedValueOnce([])
        const consumer = Object.assign(Object.create(null), {
            connection: { formatToolName: () => 'read' },
            tools: { list }
        }) as McpConsumer
        const call = () => assertCurrentTool(service, saved, consumer, 'docs', 'read')
        await expect(call()).resolves.toBeUndefined()
        await expect(call()).rejects.toThrow()
        await expect(call()).rejects.toThrow()
    })
    it('locates only impacted agents and workflow nodes', () => {
        const position = { x: 0, y: 0 }
        const flow = { id: 'flow', key: 'flow', type: WorkflowNodeTypeEnum.TOOL, toolsetId: 'docs', toolName: 'write' }
        const graph: TXpertGraph = {
            nodes: [
                { key: 'docs', type: 'toolset', entity: service, position },
                {
                    key: 'a',
                    type: 'agent',
                    entity: { key: 'a', options: { availableTools: { Docs: ['read'] } } },
                    position
                },
                { key: 'flow', type: 'workflow', position, entity: flow }
            ],
            connections: [{ key: 'a/docs', type: 'toolset', from: 'a', to: 'docs' }]
        }
        const tool = { toolsetId: 'docs', toolsetName: 'Docs', name: 'read', explicit: false }
        expect(impactedNodes(graph, tool)).toEqual(['a'])
        expect(impactedNodes(graph, { ...tool, name: 'write' })).toEqual(['flow'])
        expect(impactedNodes(graph, { ...tool, toolsetId: 'other', name: 'write' })).toEqual([])
    })
    it('respects legacy implicit access and main-agent draft selections without granting them to subagents', () => {
        const position = { x: 0, y: 0 }
        const graph: TXpertGraph = {
            nodes: [
                { key: 'docs', type: 'toolset', entity: service, position },
                { key: 'a', type: 'agent', entity: { key: 'a' }, position },
                { key: 'b', type: 'agent', entity: { key: 'b' }, position }
            ],
            connections: [
                { key: 'a/docs', type: 'toolset', from: 'a', to: 'docs' },
                { key: 'b/docs', type: 'toolset', from: 'b', to: 'docs' }
            ]
        }
        const tool = { toolsetId: 'docs', toolsetName: 'Renamed', name: 'read', explicit: false }
        expect(impactedNodes(graph, tool)).toEqual(['a', 'b'])
        const agent = { key: 'a', options: { availableTools: { Docs: ['write'] } } }
        const draft = { ...graph, team: { agent } }
        expect(impactedNodes(draft, tool)).toEqual(['b'])
        expect(impactedNodes(draft, { ...tool, name: 'write', explicit: true })).toEqual(['a'])
    })
})
