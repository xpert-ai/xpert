import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseProjectApp } from './project-app-parser'
import { writeProjectApprovalFixture } from './project-approval.fixture'

describe('file Pipeline approval import', () => {
    let root: string
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'project-approval-'))
    })
    afterEach(() => rm(root, { recursive: true, force: true }))

    it('passes previous file evidence across a human gate without making approval a work stage', async () => {
        await writeProjectApprovalFixture(root)
        const app = await parseProjectApp(root, 'app/project.json')
        if (app.configuration.template.executionAuthority !== 'platform') throw new Error('Expected platform Pipeline')
        expect(Object.keys(app.declaration.stages)).toEqual(['produce', 'review'])
        expect(app.configuration.template.nodes.find((node) => node.key === 'review')?.inputBindings?.previous).toEqual(
            { from: 'node_output', nodeKey: 'produce', port: 'result' }
        )
    })
    it.each(['rework', 'cancelled'])('cannot dispatch production after %s', async (outcome) => {
        const { put, pipeline } = await writeProjectApprovalFixture(root)
        pipeline.template.edges.find((edge) => edge.outcome === outcome)!.to = 'review'
        await put('app/pipeline.json', pipeline)
        await expect(parseProjectApp(root, 'app/project.json')).rejects.toThrow()
    })
    it.each(['selector', 'assignment', 'policy', 'input'])('rejects an invalid approval %s', async (change) => {
        const { put, pipeline } = await writeProjectApprovalFixture(root)
        const gate = pipeline.template.nodes.find((node) => node.kind === 'human_gate')!
        if (gate.kind !== 'human_gate') throw new Error('Missing gate')
        if (change === 'selector') pipeline.binding.roleBindings.approver.selectionKey = 'anyone'
        if (change === 'assignment') delete pipeline.binding.roleBindings.approver.approval
        if (change === 'policy') gate.policyRef = 'package.javascript@1'
        if (change === 'input') gate.inputBindings = { previous: { from: 'subject' } }
        await put('app/pipeline.json', pipeline)
        await expect(parseProjectApp(root, 'app/project.json')).rejects.toThrow()
    })
})
