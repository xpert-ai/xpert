import { projectOrchestration } from './graph-projection'
import { type TXpertTeamDraft, SKILLS_MIDDLEWARE_NAME, XpertParameterTypeEnum } from '@xpert-ai/contracts'
import { applyOrchestration } from './operations'
import { saveMiddleware } from '../settings-middleware.utils'
import { graphChange } from '../settings.schema'

const value = { title: 'Agent', description: '', prompt: '', copilotModel: null, disableMessageHistory: false }
const position = { x: 1, y: 2 }
function fixture(): TXpertTeamDraft {
    return saveMiddleware(
        {
            team: {
                agent: { key: 'main' },
                agentConfig: { recursionLimit: 100, interruptBefore: ['report'], mute: [['report']] }
            },
            nodes: ['main', 'search', 'report', 'other'].map((key, x) => ({
                type: 'agent',
                key,
                entity: { key, title: key, prompt: 'initial', options: { parallelToolCalls: false } },
                position: { x, y: 0, width: 311 }
            })),
            connections: [
                { type: 'agent', key: 'main/search', from: 'main', to: 'search' },
                { type: 'agent', key: 'main/report', from: 'main', to: 'report' },
                { type: 'agent', key: 'search/report', from: 'search', to: 'report', required: true }
            ]
        },
        'search',
        'skills',
        { provider: SKILLS_MIDDLEWARE_NAME, title: 'Protected', options: { skills: ['research'] } }
    )
}
describe('orchestration operations', () => {
    it('preserves mixed links, independent options and geometry on field edits', () => {
        const before = fixture()
        const next = applyOrchestration(before, [
            { type: 'update', key: 'report', value: { prompt: 'edited' } },
            { type: 'move', key: 'report', position }
        ])
        expect(next.connections).toEqual(before.connections)
        expect(next.nodes[2]).toMatchObject({
            position: { ...position, width: 311 },
            entity: { title: 'report', prompt: 'edited', options: { parallelToolCalls: false } }
        })
        expect(next.nodes.at(-1)).toEqual(before.nodes.at(-1))
        expect(before.nodes[2].entity).toMatchObject({ prompt: 'initial' })
    })
    it('resolves temporary IDs and synchronizes the primary model on the same draft', () => {
        const model = { model: 'demo', copilotId: 'cp' }
        const after = applyOrchestration(fixture(), [
            { type: 'create', key: 'new_1', value, position },
            { type: 'connect', from: 'main', to: 'new_1', connectionType: 'agent', required: true },
            { type: 'update', key: 'main', value: { copilotModel: model, title: 'Renamed' } }
        ])
        expect(after.team.agent).toMatchObject({ title: 'Renamed', copilotModel: model })
        expect(after.team.copilotModel).toEqual(model)
        const key = after.nodes.at(-1).key
        expect(key).not.toEqual('new_1')
        expect(after.connections.at(-1)).toMatchObject({ key: 'main/' + key, to: key, from: 'main' })
    })
    it('refuses primary, hidden, readonly and resource-linked removals and rolls back the whole batch', () => {
        const before = fixture()
        before.nodes[3].readonly = true
        for (const key of ['main', 'search', 'other', 'skills'])
            expect(() =>
                applyOrchestration(before, [
                    { type: 'move', key: 'report', position },
                    { type: 'remove', key }
                ])
            ).toThrow()
        expect(before.nodes[2].position.x).toBe(2)
        const after = applyOrchestration(before, [{ type: 'remove', key: 'report' }])
        expect(after.connections.some((c) => c.to === 'report')).toBe(false)
        expect(after.team.agentConfig).toMatchObject({ mute: [], interruptBefore: [] })
    })
    it('protects legacy references without an edge but allows removing normal delegations', () => {
        const draft = fixture()
        const node = draft.nodes[3]
        if (node.type !== 'agent') throw new Error()
        node.entity.leaderKey = 'report'
        expect(projectOrchestration(draft, 'r').nodes.find((n) => n.key === 'report')?.protected).toBe(true)
        expect(() => applyOrchestration(draft, [{ type: 'remove', key: 'report' }])).toThrow()
        draft.connections.push({ type: 'agent', key: 'report/other', from: 'report', to: 'other' })
        const next = applyOrchestration(draft, [
            { type: 'disconnect', key: 'report/other' },
            { type: 'remove', key: 'report' }
        ])
        expect(next.nodes[2].entity).toMatchObject({ leaderKey: undefined })
    })
    it('preserves private fallback model fields on enable and disable', () => {
        const draft = fixture()
        const node = draft.nodes[2]
        if (node.type !== 'agent') throw new Error()
        const model = { model: 'demo', copilotId: 'cp', id: 'internal' }
        node.entity.options = { fallback: { enabled: true, copilotModel: model } }
        const next = applyOrchestration(draft, [
            {
                type: 'update',
                key: 'report',
                value: { fallback: { enabled: false, copilotModel: { model: 'demo', copilotId: 'cp' } } }
            }
        ])
        expect(next.nodes[2].entity).toMatchObject({ options: { fallback: { enabled: false, copilotModel: model } } })
    })
    it('rejects protected fields, forged identities and nonfinite positions at the private boundary', () => {
        for (const op of [
            { type: 'move', key: 'report', position: { x: Infinity, y: 0 } },
            { type: 'update', key: 'report', value: { readonly: false } },
            { type: 'create', value, key: 'main', position }
        ])
            expect(graphChange.safeParse({ kind: 'orchestration', operations: [op] }).success).toBe(false)
    })
})

describe('direct links', () => {
    it('changes only the specified incoming link and keeps the first incoming leader', () => {
        const draft = fixture()
        const after = applyOrchestration(draft, [
            { type: 'reconnect', key: 'search/report', from: 'other', to: 'report' },
            { type: 'setRequired', key: 'main/report', required: false },
            { type: 'connect', from: 'search', to: 'other', connectionType: 'edge' }
        ])
        expect(after.nodes[2].entity).toMatchObject({ leaderKey: 'main' })
        expect(after.connections[2]).toEqual({
            type: 'agent',
            key: 'other/report',
            from: 'other',
            to: 'report',
            required: true
        })
        expect(after.connections[1].required).toBe(false)
        expect(after.connections.at(-1)).toEqual({ type: 'edge', key: 'search/other', from: 'search', to: 'other' })
        expect(applyOrchestration(after, [{ type: 'disconnect', key: 'main/report' }]).nodes[2].entity).toMatchObject({
            leaderKey: 'other'
        })
    })
    it('blocks special ports, resource links, duplicate pairs across types, self, hidden and cross-group edits', () => {
        const draft = fixture()
        draft.nodes[3].parentId = 'group'
        draft.connections[0].readonly = true
        draft.connections.push({ type: 'edge', from: 'main/fail', to: 'report', key: 'fail' })
        for (const key of ['fail', 'main/search', 'search/skills'])
            expect(() => applyOrchestration(draft, [{ type: 'disconnect', key }])).toThrow()
        for (const to of ['main', 'report', 'other', 'skills'])
            expect(() =>
                applyOrchestration(draft, [{ type: 'connect', from: 'main', to, connectionType: 'edge' }])
            ).toThrow()
        const n = draft.nodes[2]
        if (n.type === 'agent') n.entity.options.hidden = true
        expect(() => applyOrchestration(draft, [{ type: 'move', key: n.key, position }])).toThrow()
    })
    it('permits a main swarm and rejects recursive nested subgraph construction', () => {
        const draft = fixture()
        expect(() =>
            applyOrchestration(draft, [{ type: 'connect', from: 'report', to: 'search', connectionType: 'agent' }])
        ).toThrow()
        expect(
            applyOrchestration(draft, [
                { type: 'connect', from: 'search', to: 'main', connectionType: 'agent' }
            ]).connections.at(-1)
        ).toMatchObject({ key: 'search/main' })
    })
})

it('validates delegation against horizontal entry paths even with no direct delegation cycle', () => {
    const draft = fixture()
    draft.connections.push({ type: 'edge', key: 'search/other', from: 'search', to: 'other' })
    expect(() =>
        applyOrchestration(draft, [{ type: 'connect', from: 'other', to: 'report', connectionType: 'edge' }])
    ).toThrow()
})

describe('advanced fields', () => {
    it('applies prompt templates, inputs, execution flags and options without overwriting nested or private data', () => {
        const draft = fixture()
        const node = draft.nodes[1]
        if (node.type !== 'agent') throw Error()
        node.entity.parameters = [
            { name: 'token', type: XpertParameterTypeEnum.SECRET, default: 'confidential' },
            { name: 'count', type: XpertParameterTypeEnum.NUMBER, maximum: 8 }
        ]
        node.entity.promptTemplates = [{ id: 'keep', role: 'human', text: 'Prompt' }]
        const projected = projectOrchestration(draft, 'v1')
        expect(JSON.stringify(projected)).not.toContain('confidential')
        const result = applyOrchestration(draft, [
            {
                type: 'update',
                key: 'search',
                value: {
                    parameters: [
                        { ...projected.nodes[1].parameters[1], name: 'amount' },
                        projected.nodes[1].parameters[0]
                    ],
                    promptTemplates: [
                        { original: 0, role: 'ai', text: 'Edited' },
                        { role: 'human', text: 'new' }
                    ],
                    sensitive: true,
                    mute: true,
                    end: true,
                    retry: { enabled: true, stopAfterAttempt: 4 },
                    fallback: { enabled: true, copilotModel: { copilotId: 'cp', model: 'alt' } },
                    attachment: { enabled: true, resolution: 'low', variable: 'human.files' }
                }
            }
        ])
        expect(result.nodes[1].entity).toMatchObject({
            parameters: [
                { name: 'amount', maximum: 8 },
                { name: 'token', default: 'confidential' }
            ],
            promptTemplates: [{ id: 'keep', role: 'ai', text: 'Edited' }, { id: expect.any(String) }],
            options: {
                parallelToolCalls: false,
                retry: { stopAfterAttempt: 4 },
                attachment: { resolution: 'low' },
                fallback: { copilotModel: { model: 'alt' } }
            }
        })
        expect(result.team.agentConfig).toMatchObject({
            interruptBefore: ['report', 'search'],
            mute: [['report'], ['search']],
            endNodes: ['search']
        })
        expect(() =>
            applyOrchestration(draft, [
                {
                    type: 'update',
                    key: 'search',
                    value: {
                        parameters: [{ ...projected.nodes[1].parameters[0], type: XpertParameterTypeEnum.STRING }]
                    }
                }
            ])
        ).toThrow()
    })
})
