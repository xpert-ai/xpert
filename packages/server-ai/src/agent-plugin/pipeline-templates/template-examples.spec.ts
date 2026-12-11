import { resolve } from 'node:path'
import { checkProjectPipelineConfiguration } from '@xpert-ai/contracts'
import { parseAgentPlugin } from '../packages/agent-plugin-parser'
import { agentProjectDescriptors } from '../projects/project-app-descriptors'

it('ships copyable JSON/YAML sequential and parallel SOPs for existing general projects', async () => {
    const pkg = await parseAgentPlugin(
        resolve(__dirname, '../../../../..', 'docs/examples/pipeline-authoring/file-sops')
    )
    expect(pkg.diagnostics).toEqual([])
    expect(pkg.pipelineTemplates.map(({ declaration }) => declaration.key)).toEqual(['delivery', 'parallel-drafts'])
    for (const { configuration } of pkg.pipelineTemplates)
        expect(checkProjectPipelineConfiguration(configuration, agentProjectDescriptors)).toMatchObject({
            valid: true,
            issues: []
        })
})
