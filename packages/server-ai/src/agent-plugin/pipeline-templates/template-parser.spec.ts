import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import i18next from 'i18next'
import { parseAgentPlugin } from '../packages/agent-plugin-parser'
import { writePipelineTemplateFixture } from './template-fixture'

describe('independent Pipeline templates', () => {
    let root: string
    beforeAll(async () => {
        await i18next.init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } })
    })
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
    it('captures every localized stage instruction in the immutable file set', async () => {
        const fixture = await writePipelineTemplateFixture(root)
        ;(fixture.declaration.stages.produce as any).instructions = {
            en_US: 'skills/example/produce.en.md',
            zh_Hans: 'skills/example/produce.md'
        }
        await fixture.put('app/sop.json', fixture.declaration)
        await fixture.put('skills/example/produce.en.md', 'Produce the requested files in English.')
        const parsed = await parseAgentPlugin(root)
        expect(parsed.diagnostics).toEqual([])
        expect(parsed.pipelineTemplates[0].files).toEqual(
            expect.arrayContaining(['skills/example/produce.en.md', 'skills/example/produce.md'])
        )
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
        expect(invalid.diagnostics[0].issues).toContainEqual(
            expect.objectContaining({
                code: 'EXECUTOR_SLOT_UNUSED',
                path: ['app/pipeline.json', 'binding', 'executorBindings', 'unused']
            })
        )
        await fixture.put('app/pipeline.json', fixture.pipeline)
        await fixture.put('app/form.json', {
            templateRef: fixture.pipeline.binding.templateRef,
            description: { en_US: 'Test form' },
            assistantSlots: [],
            parameters: []
        })
        const form = await parseAgentPlugin(root)
        expect(form.diagnostics[0].issues).toContainEqual(
            expect.objectContaining({
                code: 'PIPELINE_CONFIGURATION_SLOTS_INCOMPLETE',
                path: ['app/form.json']
            })
        )
    })
    it('reports YAML syntax locations without quoting source content or host paths', async () => {
        const fixture = await writePipelineTemplateFixture(root)
        await fixture.put(
            'app/sop.json',
            'schemaVersion: 1\nkey: delivery\nversion: 1.0.0\ntitle:\n  en_US: PRIVATE_SOURCE_MARKER: Review\n'
        )
        const pkg = await parseAgentPlugin(root)
        expect(pkg.pipelineTemplates).toEqual([])
        expect(pkg.diagnostics[0].issues).toContainEqual({
            code: 'YAML_BLOCK_AS_IMPLICIT_KEY',
            path: ['app/sop.json'],
            message: expect.stringContaining('app/sop.json:5:10')
        })
        expect(JSON.stringify(pkg.diagnostics[0].issues)).not.toContain('PRIVATE_SOURCE_MARKER')
        expect(JSON.stringify(pkg.diagnostics[0].issues)).not.toContain(root)
    })
    it('locates invalid field types and missing referenced files in the actual package file', async () => {
        const fixture = await writePipelineTemplateFixture(root)
        await fixture.put('app/sop.json', {
            ...fixture.declaration,
            stages: { produce: { instructions: 42, files: ['report.md'] } }
        })
        const invalid = await parseAgentPlugin(root)
        expect(invalid.diagnostics[0].issues).toContainEqual({
            code: 'invalid_union',
            path: ['app/sop.json', 'stages', 'produce', 'instructions'],
            message: expect.stringContaining('Declaration constraint invalid_union')
        })
        await fixture.put('app/sop.json', { ...fixture.declaration, pipeline: 'app/missing.json' })
        const missing = await parseAgentPlugin(root)
        expect(missing.diagnostics[0].issues).toContainEqual({
            code: 'PIPELINE_RESOURCE_NOT_FOUND',
            path: ['app/missing.json'],
            message: expect.stringContaining('app/missing.json')
        })
        expect(JSON.stringify(missing.diagnostics[0].issues)).not.toContain(root)
    })
    it('identifies a non-work stage and names the valid graph node keys', async () => {
        const fixture = await writePipelineTemplateFixture(root)
        await fixture.put('app/sop.json', {
            ...fixture.declaration,
            stages: { ...fixture.declaration.stages, accepted: fixture.declaration.stages.review }
        })
        const pkg = await parseAgentPlugin(root)
        expect(pkg.diagnostics[0].issues).toContainEqual({
            code: 'PIPELINE_STAGE_NOT_WORK',
            path: ['app/sop.json', 'stages', 'accepted'],
            message: expect.stringContaining('Work node keys: produce, review')
        })
    })
})
