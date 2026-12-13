import { SKILLS_MIDDLEWARE_NAME, type TXpertTeamDraft } from '@xpert-ai/contracts'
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
