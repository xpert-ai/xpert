import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import catalog from './templates.json'
import { BOSI_BASE_TEMPLATE_ID } from './capabilities/bosi-template'
import { parseCapabilityTemplateDraft } from './capabilities/template-draft'

describe('ClawXpert default template', () => {
    it('requires only the remaining default plugins', () => {
        const template = catalog.templates['zh-Hans'].recommendedApps.find(({ id }) => id === BOSI_BASE_TEMPLATE_ID)

        expect(template?.dependencies?.plugins).toEqual([
            '@xpert-ai/plugin-dangling-tool-call',
            '@xpert-ai/plugin-loop-guard',
            '@xpert-ai/plugin-web-tools',
            '@xpert-ai/plugin-model-retry'
        ])
    })

    it('removes View Image without leaving dangling graph connections or layout configuration', () => {
        const draft = parseCapabilityTemplateDraft(
            readFileSync(join(__dirname, 'templates/xpert-my-claw-xpert.yaml'), 'utf8')
        )

        expect(draft.nodes).not.toContainEqual(
            expect.objectContaining({ entity: expect.objectContaining({ provider: 'ViewImageMiddleware' }) })
        )
        expect(draft.team.options?.workflow).not.toHaveProperty('Middleware_jNrKMo464z')

        const nodeKeys = new Set(draft.nodes.map(({ key }) => key))
        for (const connection of draft.connections) {
            expect(nodeKeys.has(connection.from)).toBe(true)
            expect(nodeKeys.has(connection.to)).toBe(true)
        }
    })
})
