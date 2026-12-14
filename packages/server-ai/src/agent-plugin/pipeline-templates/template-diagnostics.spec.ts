import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import i18next from 'i18next'
import { AGENT_PROJECT_ADAPTERS as refs, checkProjectPipelineConfiguration } from '@xpert-ai/contracts'
import { parseAgentPlugin } from '../packages/agent-plugin-parser'
import { agentProjectDescriptors } from '../projects/project-app-descriptors'
import { writePipelineTemplateFixture } from './template-fixture'
import { describePipelineIssue } from './template-diagnostics'

describe('SOP input diagnostics', () => {
    let root: string
    beforeAll(async () => {
        await i18next.init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } })
    })
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'sop-diagnostics-'))
        await writePipelineTemplateFixture(root)
    })
    afterEach(async () => {
        await rm(root, { recursive: true, force: true })
    })
    it('explains expected and actual schemas, source ports and missing required inputs without changing validation', async () => {
        const { configuration } = (await parseAgentPlugin(root)).pipelineTemplates[0]
        if (configuration.template.executionAuthority !== 'platform') throw new Error('Expected native graph')
        const node = configuration.template.nodes[1]
        if (node.kind !== 'work') throw new Error('Expected review work node')
        node.inputBindings = { requirement: { from: 'node_output', nodeKey: 'produce', port: 'result' } }
        const checked = checkProjectPipelineConfiguration(configuration, agentProjectDescriptors)
        const issues = checked.issues.map((issue) =>
            describePipelineIssue(issue, 'app/pipeline.json', configuration, agentProjectDescriptors)
        )
        expect(checked.valid).toBe(false)
        const mismatch = issues.find((issue) => issue.code === 'INPUT_SCHEMA_MISMATCH')
        expect(mismatch).toMatchObject({
            path: ['app/pipeline.json', 'template', 'nodes', 1, 'inputBindings', 'requirement'],
            ref: refs.operation
        })
        expect(mismatch.message).toContain(`expected one ${refs.subjectSchema}`)
        expect(mismatch.message).toContain(`produce.result (${refs.evidenceSchema})`)
        expect(mismatch.message).toContain('Node "review"')
        const missing = issues.find((issue) => issue.code === 'OPERATION_INPUT_MISSING')
        expect(missing.path).toEqual(['app/pipeline.json', 'template', 'nodes', 1, 'inputBindings', 'previous'])
        expect(missing.message).toContain(`expected one ${refs.evidenceSchema}; actual missing`)
        expect(missing.message).toContain('Required inputs: requirement, previous')
        node.inputBindings = {
            requirement: { from: 'subject' },
            previous: { from: 'node_output', nodeKey: 'produce', port: 'result' }
        }
        expect(checkProjectPipelineConfiguration(configuration, agentProjectDescriptors).issues).toEqual([])
    })
})
