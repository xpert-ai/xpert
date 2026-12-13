import { WorkflowNodeTypeEnum as Kind, SKILLS_MIDDLEWARE_NAME, type TXpertTeamDraft } from '@xpert-ai/contracts'
import { saveMiddleware } from '../settings-middleware.utils'
import { projectOrchestration } from './graph-projection'

it('exposes only exact visible agent endpoints and safe summaries, without contracting workflow paths', () => {
    const draft: TXpertTeamDraft = {
        team: { agent: { key: 'a' } },
        nodes: ['a', 'b', 'c', 'd'].map((key, x) => ({
            type: 'agent',
            key,
            entity: { key, options: { hidden: key === 'd' } },
            position: { x, y: 0 },
            readonly: key === 'c'
        })),
        connections: [
            { key: 'a/b', type: 'agent', from: 'a', to: 'b' },
            { key: 'b/c', type: 'edge', from: 'b', to: 'c' },
            { key: 'a/d', type: 'agent', from: 'a', to: 'd' },
            { key: 'special', type: 'edge', from: 'a/fail', to: 'c' }
        ]
    }
    const mixed = saveMiddleware(draft, 'a', 'skills', {
        title: 'Private',
        provider: SKILLS_MIDDLEWARE_NAME,
        options: { skills: ['one', 'two'], token: 'private-value' }
    })
    mixed.connections.push({ type: 'agent', from: 'skills', to: 'c', key: 'skills/c' })
    const result = projectOrchestration(mixed, 'v1')
    expect(result.nodes.map((n) => n.key)).toEqual(['a', 'b', 'c'])
    expect(result.nodes[0]).toMatchObject({ primary: true, protected: true, refs: { skills: 2 } })
    expect(result.connections.map((e) => [e.key, e.readonly])).toEqual([
        ['a/b', false],
        ['b/c', true]
    ])
    expect(JSON.stringify(result)).not.toContain('private-value')
})

it('preserves paths through unsupported steps without disclosing their payloads or hidden agents', () => {
    const entity = { type: Kind.HTTP, id: 'fetch', key: 'fetch', title: 'Fetch', authorization: { token: 'secret' } }
    const draft: TXpertTeamDraft = {
        team: { agent: { key: 'a' } },
        nodes: [
            { type: 'workflow', key: 'fetch', entity, position: { x: 3, y: 8 } },
            ...['a', 'b', 'secret-agent'].map((key) => ({
                type: 'agent' as const,
                key,
                position: { x: 0, y: 0 },
                entity: { key, options: { hidden: key === 'secret-agent' } }
            }))
        ],
        connections: [
            { type: 'edge', key: 'a/fetch', from: 'a', to: 'fetch' },
            { type: 'edge', key: 'branch', from: 'fetch/fail', to: 'b' },
            { type: 'edge', key: 'hidden', from: 'fetch', to: 'secret-agent' }
        ]
    }
    const result = projectOrchestration(draft, 'r1')
    expect(result.workflows).toMatchObject([{ kind: 'http', readonly: true, position: { x: 3, y: 8 } }])
    expect(result.routes).toMatchObject([
        { from: 'a', to: 'fetch', readonly: true },
        { from: 'fetch', to: 'b', port: 'fail', readonly: true }
    ])
    expect(result.connections).toEqual([])
    expect(JSON.stringify(result)).not.toContain('secret')
})
