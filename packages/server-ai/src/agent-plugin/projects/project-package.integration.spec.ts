import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkProjectPipelineConfiguration, type AgentProjectApp } from '@xpert-ai/contracts'
import { parseAgentPlugin } from '../packages/agent-plugin-parser'
import { agentProjectDescriptors } from './project-app-descriptors'

const packageRoot = process.env.AGENT_PROJECT_PACKAGE_ROOT
;(packageRoot ? describe : describe.skip)('imported release-video file package', () => {
    let app: AgentProjectApp
    beforeAll(async () => {
        const plugin = await parseAgentPlugin(packageRoot)
        expect(plugin.diagnostics).toEqual([])
        expect(plugin.projectApps).toHaveLength(1)
        expect(plugin.templates).toHaveLength(1)
        app = plugin.projectApps[0]
    })
    it('uses existing Pipeline contracts for planning and production separated by human approval', () => {
        expect(checkProjectPipelineConfiguration(app.configuration, agentProjectDescriptors).issues).toEqual([])
        expect(Object.keys(app.declaration.stages)).toEqual(['plan', 'produce'])
        if (app.configuration.template.executionAuthority !== 'platform') throw new Error('Expected platform Pipeline')
        expect(app.configuration.template.nodes.filter((node) => node.kind === 'human_gate')).toHaveLength(1)
    })
    it('ships ordinary requirements and file outputs without business parsers', async () => {
        const markdown = await readFile(join(packageRoot, app.document.template), 'utf8')
        expect(markdown).toContain('介绍 XpertAI Project')
        expect(markdown.startsWith('---')).toBe(false)
        for (const name of ['metadataSchema', 'resultSchemas', 'receiptSchemas']) expect(app).not.toHaveProperty(name)
        expect(app.declaration.stages.plan.requireExecutionReview).toBe(false)
        expect(app.declaration.stages.produce.requireExecutionReview).toBe(true)
        for (const stage of Object.values(app.declaration.stages)) {
            expect(stage.files.length).toBeGreaterThan(0)
            for (const name of ['rules', 'resultSchema', 'verdictPath']) expect(stage).not.toHaveProperty(name)
            const instructions = await readFile(join(packageRoot, stage.instructions), 'utf8')
            expect(stage.instructions).toMatch(/^skills\/release-video\/references\/stages\//)
            expect(instructions).toContain('requirementsFile')
            expect(instructions).not.toMatch(/context.json|context.upstream/)
            expect(instructions).not.toMatch(/stage-result|payload.schema/)
        }
        expect(app.declaration).not.toHaveProperty('delivery')
        expect(app.declaration.stages.produce.files).toContain('video.mp4')
    })
})
