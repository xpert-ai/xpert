import { AGENT_PROJECT_ADAPTERS as refs, type AgentProjectApp } from '@xpert-ai/contracts'
import { projectApprovalSelection } from './project-approval.constants'

/** File work remains sequential. Human gates branch only to approval or explicit non-production exits. */
export function validateProjectFileFlow(configuration: AgentProjectApp['configuration']) {
    const { template, binding } = configuration
    if (template.executionAuthority !== 'platform') throw new Error('PROJECT_APP_PIPELINE_UNSUPPORTED')
    const visited = new Set<string>()
    const visit = (key: string, previousKey?: string) => {
        const node = template.nodes.find((item) => item.key === key)
        if (!node || visited.has(key)) throw new Error('PROJECT_APP_LINEAR_PIPELINE_REQUIRED')
        visited.add(key)
        const edges = template.edges.filter((edge) => edge.from === key)
        if (node.kind === 'terminal') {
            if (edges.length) throw new Error('PROJECT_APP_LINEAR_PIPELINE_REQUIRED')
            return
        }
        const previous = node.inputBindings?.previous
        if (
            previousKey
                ? previous?.from !== 'node_output' || previous.nodeKey !== previousKey || previous.port !== 'result'
                : Boolean(previous)
        )
            throw new Error('PROJECT_APP_STAGE_PREDECESSOR_INVALID')
        if (node.kind === 'human_gate') {
            const candidate = binding.roleBindings[node.candidateRoleKey]
            if (
                !previousKey ||
                node.policyRef !== refs.approval ||
                candidate?.kind !== 'human' ||
                candidate.selectionKey !== projectApprovalSelection ||
                !candidate.approval ||
                Object.keys(node.inputBindings ?? {}).join() !== 'previous' ||
                Object.keys(node.outputPorts ?? {}).length
            )
                throw new Error('PROJECT_APP_APPROVAL_UNSUPPORTED')
            for (const edge of edges) {
                if (edge.outcome !== 'approved') {
                    const exit = template.nodes.find((item) => item.key === edge.to)
                    if (
                        exit?.kind !== 'terminal' ||
                        exit.outcome !== edge.outcome ||
                        exit.disposition === 'await_new_subject'
                    )
                        throw new Error('PROJECT_APP_APPROVAL_EXIT_INVALID')
                }
                visit(edge.to, previousKey)
            }
            return
        }
        if (node.kind !== 'work' || node.inputBindings?.requirement?.from !== 'subject')
            throw new Error('PROJECT_APP_STAGE_INPUTS_INVALID')
        if (edges.length !== 1) throw new Error('PROJECT_APP_LINEAR_PIPELINE_REQUIRED')
        visit(edges[0].to, key)
    }
    visit(template.roundPolicy.entryNodeKey)
    if (visited.size !== template.nodes.length) throw new Error('PROJECT_APP_LINEAR_PIPELINE_REQUIRED')
}
