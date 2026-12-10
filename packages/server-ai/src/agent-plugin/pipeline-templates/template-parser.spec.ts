import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseAgentPlugin } from '../packages/agent-plugin-parser'
import { writePipelineTemplateFixture } from './template-fixture'

describe('independent Pipeline templates', () => {
    let root: string
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'pipeline-template-'))
    })
    afterEach(async () => {
        await rm(root, { recursive: true, force: true })
    })
    it('imports a file template targeting an existing project type without a Project App', async () => {
        await writePipelineTemplateFixture(root)
        const pkg = await parseAgentPlugin(root)
        expect(pkg.diagnostics).toEqual([])
        expect(pkg.projectApps).toEqual([])
        expect(pkg.pipelineTemplates).toHaveLength(1)
        expect(pkg.pipelineTemplates[0].configuration.template.projectTypes[0].applicationKey).toBe('example-existing')
        expect(pkg.pipelineTemplates[0].files).toContain('skills/example/SKILL.md')
    })
    it('includes instructions and Skill auxiliary files in content identity', async () => {
        const fixture = await writePipelineTemplateFixture(root)
        const first = (await parseAgentPlugin(root)).pipelineTemplates[0].contentDigest
        await fixture.put('skills/example/check.sh', 'check version 1')
        const second = (await parseAgentPlugin(root)).pipelineTemplates[0].contentDigest
        await fixture.put('skills/example/produce.md', 'Changed instructions')
        const third = (await parseAgentPlugin(root)).pipelineTemplates[0].contentDigest
        expect(new Set([first, second, third]).size).toBe(3)
    })
    it.each(['identity', 'resource', 'stage'])('isolates invalid %s components with diagnostics', async (failure) => {
        const fixture = await writePipelineTemplateFixture(root)
        if (failure === 'identity') {
            fixture.pipeline.template.key = 'another-source'
            fixture.pipeline.binding.templateRef = 'another-source@1.0.0'
            await fixture.put('app/pipeline.json', fixture.pipeline)
        } else if (failure === 'resource') {
            await fixture.put('app/sop.json', { ...fixture.declaration, resources: ['../outside'] })
        } else await fixture.put('app/sop.json', { ...fixture.declaration, stages: {} })
        const pkg = await parseAgentPlugin(root)
        expect(pkg.pipelineTemplates).toEqual([])
        expect(pkg.diagnostics.some(({ code }) => code === 'invalid_pipeline_template')).toBe(true)
    })
    it('requires extension version 4 and rejects duplicate component keys', async () => {
        const fixture = await writePipelineTemplateFixture(root)
        fixture.manifest.extensions.xpertai.version = 3
        await fixture.put('plugin.json', fixture.manifest)
        expect((await parseAgentPlugin(root)).diagnostics[0].code).toBe('invalid_extension')
        fixture.manifest.extensions.xpertai.version = 4
        fixture.manifest.extensions.xpertai.pipelineTemplates.push({ key: 'delivery', path: 'app/sop.json' })
        await fixture.put('plugin.json', fixture.manifest)
        expect((await parseAgentPlugin(root)).diagnostics[0].code).toBe('invalid_extension')
    })
    it('preserves native correction codes instead of reducing them to a generic custom issue', async () => {
        const fixture = await writePipelineTemplateFixture(root)
        const executor = Object.values(fixture.pipeline.binding.executorBindings)[0]
        await fixture.put('app/pipeline.json', {
            ...fixture.pipeline,
            binding: {
                ...fixture.pipeline.binding,
                executorBindings: { ...fixture.pipeline.binding.executorBindings, unused: executor }
            }
        })
        const invalid = await parseAgentPlugin(root)
        expect(invalid.diagnostics[0].issues).toContainEqual({
            code: 'EXECUTOR_SLOT_UNUSED',
            path: ['app/pipeline.json', 'binding', 'executorBindings', 'unused']
        })
        await fixture.put('app/pipeline.json', fixture.pipeline)
        await fixture.put('app/form.json', {
            templateRef: fixture.pipeline.binding.templateRef,
            description: { en_US: 'Test form' },
            assistantSlots: [],
            parameters: []
        })
        const form = await parseAgentPlugin(root)
        expect(form.diagnostics[0].issues).toContainEqual({
            code: 'PIPELINE_CONFIGURATION_SLOTS_INCOMPLETE',
            path: ['app/form.json']
        })
    })
})
