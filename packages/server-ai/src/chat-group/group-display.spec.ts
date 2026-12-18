import { groupDisplayContent } from './group-display'
import { projectGroupDisplayStream } from './group-display-stream'
import { lastValueFrom, of, toArray } from 'rxjs'

const app = (text = 'Public result') => ({
    id: 'app',
    type: 'component',
    data: {
        type: 'McpApp',
        appInstanceId: 'private-app',
        appInstanceToken: 'private-token',
        toolInput: { password: 'hidden' },
        toolResult: {
            content: [
                { type: 'text', text },
                { type: 'resource', resource: { uri: 'private://data' } }
            ],
            structuredContent: { total: 42, _meta: { private: true }, authorization: 'secret' },
            _meta: { secret: true }
        }
    }
})
const widget = {
    id: 'widget',
    type: 'component',
    data: {
        type: 'Widget',
        widgets: [
            {
                name: 'result',
                messages: [
                    {
                        surfaceUpdate: {
                            surfaceId: 'surface',
                            components: [{ id: 'root', component: { Text: { text: { literalString: '42' } } } }]
                        }
                    },
                    { beginRendering: { surfaceId: 'surface', root: 'root' } }
                ]
            }
        ]
    }
}
const card = {
    type: 'resource_card',
    id: 'ignored',
    messageId: 'private-message',
    executionId: 'private-execution',
    data: {
        resource: { namespace: 'test', type: 'report', id: 'r1' },
        title: 'Inventory',
        icon: { type: 'emoji', value: '📊' },
        open: { target: 'workbench.view', viewKey: 'reports' }
    }
}

describe('group display projection allowlist', () => {
    it('projects only neutral server operation labels and the revision, discarding private schemas and text', () => {
        const action = {
            id: 'inventory:resource-card.review',
            title: { en_US: 'private label' },
            execution: 'server',
            target: 'resource-card',
            confirmation: 'none',
            enabled: false,
            inputSchema: { type: 'object', description: 'private schema' }
        }
        const observation = {
            ...card,
            data: {
                ...card.data,
                revision: 7,
                actions: [action],
                resource: { namespace: 'inventory', type: 'observation', id: 'private-item' },
                open: { target: 'workbench.view', viewKey: 'inventory__stock', selectionId: 'private-item' }
            }
        }
        const projection = groupDisplayContent([observation])
        expect(projection).toMatchObject([
            {
                data: {
                    revision: 7,
                    actions: [
                        {
                            id: action.id,
                            enabled: false,
                            title: { en_US: 'Request review', zh_Hans: expect.any(String), zh_Hant: expect.any(String) }
                        }
                    ]
                }
            }
        ])
        expect(JSON.stringify(projection)).not.toMatch(/private|inputSchema|selectionId|inventory__stock/)
        expect(groupDisplayContent(projection)).toEqual(projection)
        expect(
            JSON.stringify(groupDisplayContent([{ ...card, data: { ...card.data, revision: 7, actions: [action] } }]))
        ).not.toMatch(/actions|revision/)
    })
    it('preserves bounded public presentation facts without carrying action or session fields', () => {
        const presentation = {
            summary: 'Complete result',
            timestamp: '2026-11-09T01:00:00Z',
            timestampLabel: 'Queried',
            details: [{ label: 'Dataset', value: 'inventory' }],
            appInstanceToken: 'private-token'
        }
        const value = { ...widget, data: { ...widget.data, widgets: [{ ...widget.data.widgets[0], presentation }] } }
        const result = groupDisplayContent([value])
        expect(result).toHaveLength(1)
        expect(JSON.stringify(result)).toContain('Complete result')
        expect(JSON.stringify(result)).toContain('2026-11-09T01:00:00Z')
        expect(JSON.stringify(result)).not.toContain('private-token')
        value.data.widgets[0].presentation.summary = 'x'.repeat(501)
        expect(groupDisplayContent([value])).toEqual([])
    })
    it('selects explicit display types, redacts runtime authority, and ignores raw tools/reasoning', () => {
        const result = groupDisplayContent([
            app(),
            widget,
            card,
            { type: 'reasoning', text: 'private' },
            { type: 'component', id: 'step', data: { category: 'Tool', output: app(), artifact: card } },
            { type: 'component', id: 'unknown', data: { category: 'Dashboard', output: 'private' } }
        ])
        expect(result).toHaveLength(3)
        expect(result[0]).toMatchObject({
            data: {
                toolResult: { content: [{ type: 'text', text: 'Public result' }], structuredContent: { total: 42 } }
            }
        })
        expect(JSON.stringify(result)).not.toMatch(
            /private|hidden|secret|_meta|appInstance|toolInput|executionId|messageId/
        )
        expect(groupDisplayContent(result)).toEqual(result)
        expect(groupDisplayContent([], [{ id: 'app', ...app().data }])).toEqual([result[0]])
    })
    it('deduplicates content and legacy events and rejects malformed or oversized payloads', () => {
        expect(groupDisplayContent([app('latest')], [{ id: 'app', data: app('old').data }])).toHaveLength(1)
        expect(JSON.stringify(groupDisplayContent([app('latest')], [app('old')]))).toContain('latest')
        expect(
            groupDisplayContent([{ ...widget, data: { type: 'Widget', widgets: [{}] } }, app('x'.repeat(140000))])
        ).toEqual([])
        const cyclic = {}
        Object.assign(cyclic, { self: cyclic })
        expect(groupDisplayContent([cyclic])).toEqual([])
        expect(groupDisplayContent(Array.from({ length: 80 }, (_, i) => ({ ...app(), id: String(i) })))).toHaveLength(
            32
        )
    })
    it('recognizes a result arriving after a credential-bearing App startup descriptor', async () => {
        const events = [
            {
                type: 'event',
                event: 'on_message_start',
                data: { id: 'b6a86a5c-7cb7-41dc-8119-aa8f64b94731', role: 'ai' }
            },
            {
                type: 'message',
                data: { id: 'app', type: 'component', data: { type: 'McpApp', appInstanceToken: 'private-token' } }
            },
            { type: 'message', data: { id: 'app', type: 'component', data: { toolResult: app().data.toolResult } } }
        ].map((data) => ({ data }) as MessageEvent)
        const publish = jest.fn().mockResolvedValue(undefined)
        await lastValueFrom(projectGroupDisplayStream(of(...events), publish, jest.fn()))
        expect(publish).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(publish.mock.calls)).not.toContain('private-token')
    })
    it('publishes only typed producer results, merges partial App updates and tolerates a publication failure', async () => {
        const id = 'b6a86a5c-7cb7-41dc-8119-aa8f64b94731'
        const data = [
            { type: 'event', event: 'on_message_start', data: { id, role: 'ai' } },
            { type: 'message', data: 'token' },
            { type: 'message', data: app() },
            {
                type: 'event',
                event: 'on_tool_message',
                data: { id: 'app', data: { toolResult: { content: [{ type: 'text', text: 'updated' }] } } }
            },
            { type: 'message', data: { type: 'component', id: 'tool', data: { category: 'Tool', output: 'private' } } }
        ].map((data) => ({ data }) as MessageEvent)
        const publish = jest.fn().mockResolvedValue(undefined).mockRejectedValueOnce(new Error('temporary'))
        const failed = jest.fn()
        expect(await lastValueFrom(projectGroupDisplayStream(of(...data), publish, failed).pipe(toArray()))).toEqual(
            data
        )
        expect(publish).toHaveBeenCalledTimes(2)
        expect(publish.mock.calls[1][0]).toBe(id)
        expect(JSON.stringify(publish.mock.calls[1][1])).toContain('updated')
        expect(failed).toHaveBeenCalledTimes(1)
    })
})
it('omits private observations and keeps a validated public read-only surface without private anchors', () => {
    const card = (namespace: string) => ({
        type: 'resource_card',
        executionId: 'private',
        messageId: 'private',
        data: {
            resource: { namespace, type: namespace === 'public' ? 'report' : 'observation', id: 'snapshot' },
            title: 'Public note',
            open: { target: 'workbench.view', viewKey: 'public' },
            presentation: {
                kind: 'a2ui',
                version: '0.8',
                messages: [
                    {
                        surfaceUpdate: {
                            surfaceId: 's',
                            components: [{ id: 'label', component: { Text: { text: { literalString: 'Note' } } } }]
                        }
                    },
                    { beginRendering: { surfaceId: 's', root: 'label' } }
                ]
            }
        }
    })
    expect(groupDisplayContent([card('inventory')])).toEqual([])
    const original = card('inventory')
    original.data.resource.id = 'a'.repeat(64)
    const view = {
        target: 'workbench.view',
        viewKey: 'stock__movement',
        selectionId: original.data.resource.id
    }
    const source = { ...original, data: { ...original.data, open: view } }
    const stockRecord = {
        ...source,
        data: {
            ...source.data,
            resource: { ...source.data.resource, id: 'batch-77' },
            open: { ...view, selectionId: 'batch-77' }
        }
    }
    const inventory = groupDisplayContent([stockRecord])
    const dispatch = groupDisplayContent([
        {
            ...stockRecord,
            data: { ...stockRecord.data, resource: { ...stockRecord.data.resource, namespace: 'dispatch' } }
        }
    ])
    expect(inventory).toHaveLength(1)
    expect(dispatch).toHaveLength(1)
    expect(inventory[0].id).not.toBe(dispatch[0].id)
    expect(JSON.stringify(inventory)).not.toMatch(/batch-77|stock__movement|inventory|selectionId/)
    const snapshot = groupDisplayContent([source])
    expect(snapshot).toHaveLength(1)
    const alternate = (namespace: string, viewKey: string) =>
        groupDisplayContent([
            {
                ...source,
                data: {
                    ...source.data,
                    resource: { ...source.data.resource, namespace },
                    open: { ...view, viewKey }
                }
            }
        ])[0].id
    expect(alternate('dispatch', view.viewKey)).not.toBe(snapshot[0].id)
    expect(alternate(source.data.resource.namespace, 'stock__other')).not.toBe(snapshot[0].id)
    expect(snapshot[0]).toMatchObject({ data: { resource: { namespace: 'group-record', type: 'observation' } } })
    expect(groupDisplayContent(snapshot)).toEqual(snapshot)
    const redecorated = { ...snapshot[0], data: { ...snapshot[0].data, title: 'private', description: 'private' } }
    expect(groupDisplayContent([redecorated])).toEqual(snapshot)
    for (const secret of ['private', 'Public note', 'selectionId', 'literalString', original.data.resource.id]) {
        expect(JSON.stringify(snapshot)).not.toContain(secret)
    }
    expect(
        groupDisplayContent([{ ...source, data: { ...source.data, open: { ...view, selectionId: 'other' } } }])
    ).toEqual([])
    const result = groupDisplayContent([card('public')])
    expect(JSON.stringify(result)).toContain('literalString')
    expect(JSON.stringify(result)).not.toContain('private')
})
