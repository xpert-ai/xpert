import type { TXpertTeamDraft, TXpertTeamConnection } from '@xpert-ai/contracts'
import type { Operation } from '../settings.schema'
import { rejectGraph } from './agent-operations'
import { stepOf, matchesRoute } from './workflow-projection'
import { routeType } from './workflow.schema'

export function editableWorkflow(draft: TXpertTeamDraft, id: string) {
    const node = draft.nodes.find((n) => n.key === id)
    const step = stepOf(node)
    if (!node || node.type !== 'workflow' || !step?.config || step.readonly) rejectGraph()
    return node
}

type Change = Extract<Operation, { type?: 'connectWorkflow' | 'reconnectWorkflow' | 'disconnectWorkflow' }>
export function editRoute(
    draft: TXpertTeamDraft,
    op: Change,
    resolve: (s: string) => string,
    original: TXpertTeamDraft
) {
    const edges = draft.connections
    const get = (key: string) => stepOf(draft.nodes.find((n) => n.key === key))
    let old: TXpertTeamConnection | undefined
    if (op.type !== 'connectWorkflow') {
        const found = edges.filter((c) => c.key === op.key)
        if (found.length !== 1 || found[0].readonly) rejectGraph()
        old = found[0]
        const [id, port, ...rest] = old.from.split('/')
        // A saved branch may have been renamed or removed earlier in this same edit.
        // Check the old link against the original scope, then the new port against the edited graph.
        const source = original.connections.find((c) => c.key === old.key)
        const a = source?.from === old.from ? stepOf(original.nodes.find((n) => n.key === id)) : get(id),
            b = get(old.to)
        if (rest.length || !a || !b || !matchesRoute(a, b, old.type, port)) rejectGraph()
        if (op.type === 'disconnectWorkflow') {
            edges.splice(edges.indexOf(old), 1)
            return
        }
    }
    const source = resolve(op.from),
        to = resolve(op.to)
    const type = routeType(get(source), get(to), op.port)
    if (!type) rejectGraph()
    const from = op.port ? source + '/' + op.port : source
    const key = from + '/' + to
    if (edges.some((c) => c !== old && (c.key === key || (c.to === to && (c.from === from || type === 'workflow')))))
        rejectGraph()
    const next: TXpertTeamConnection = { ...old, type, from, to, key }
    if (old) edges[edges.indexOf(old)] = next
    else edges.push(next)
}
