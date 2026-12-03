import type { TXpertTeamDraft } from '@xpert-ai/contracts'
import { applyApplicationVisionModel } from './application-vision-model'

describe('application visual model binding', () => {
    it('routes all graph Agents without replacing primary models, other options or caller data', () => {
        const draft: TXpertTeamDraft = {
            team: { agent: { key: 'main' } },
            nodes: [
                {
                    key: 'main',
                    type: 'agent',
                    position: { x: 0, y: 0 },
                    entity: { key: 'main', copilotModel: { model: 'text' }, options: { parallelToolCalls: false } }
                },
                { key: 'child', type: 'agent', position: { x: 0, y: 1 }, entity: { key: 'child', copilotModel: null } }
            ],
            connections: []
        }
        const before = structuredClone(draft)
        applyApplicationVisionModel(draft)
        expect(draft).toEqual(before)
        const model = { copilotId: 'scoped-connection', model: 'vision' }
        applyApplicationVisionModel(draft, model)
        model.model = 'changed-outside'
        expect(draft.team.agent.options).toMatchObject({
            parallelToolCalls: false,
            fallback: { enabled: true, copilotModel: { model: 'vision' } }
        })
        expect(draft.nodes.flatMap((node) => (node.type === 'agent' ? [node.entity.copilotModel] : []))).toEqual([
            { model: 'text' },
            null
        ])
        expect(draft.nodes[1].entity).toMatchObject({ options: { fallback: { copilotModel: { model: 'vision' } } } })
    })
})
