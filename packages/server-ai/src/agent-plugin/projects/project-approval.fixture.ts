import { AGENT_PROJECT_ADAPTERS as refs, projectPipelineConfigurationSchema } from '@xpert-ai/contracts'
import { writeProjectAppFixture } from './project-app-fixture'
import { projectApprovalOutcomes, projectApprovalSelection } from './project-approval.constants'

export async function writeProjectApprovalFixture(root: string) {
    const base = await writeProjectAppFixture(root)
    const parsed = projectPipelineConfigurationSchema.parse(base.pipeline)
    if (parsed.template.executionAuthority !== 'platform') throw new Error('Expected a platform Pipeline')
    const pipeline = { ...parsed, template: parsed.template }
    pipeline.template.roles.push({ key: 'approver', allowedKinds: ['human'] })
    pipeline.template.lanes.push({ key: 'approver', roleKey: 'approver', label: 'Approver', order: 1 })
    pipeline.template.nodes.push({
        key: 'approve',
        kind: 'human_gate',
        label: 'Approve plan',
        stageKey: 'produce',
        laneKey: 'approver',
        candidateRoleKey: 'approver',
        policyRef: refs.approval,
        outcomes: [...projectApprovalOutcomes],
        inputBindings: { previous: { from: 'node_output', nodeKey: 'produce', port: 'result' } }
    })
    for (const outcome of ['rework', 'cancelled']) {
        pipeline.template.nodes.push({ key: outcome, kind: 'terminal', stageKey: 'produce', outcome })
        pipeline.template.roundPolicy.terminalOutcomes.push(outcome)
    }
    pipeline.template.edges = [
        { from: 'produce', to: 'approve' },
        { from: 'approve', to: 'review', outcome: 'approved' },
        { from: 'approve', to: 'rework', outcome: 'rework' },
        { from: 'approve', to: 'cancelled', outcome: 'cancelled' },
        { from: 'review', to: 'accepted' }
    ]
    pipeline.binding.roleBindings.approver = {
        kind: 'human',
        selectionKey: projectApprovalSelection,
        approval: { projectRoles: ['owner'] }
    }
    await base.put('app/pipeline.json', pipeline)
    return { ...base, pipeline }
}
