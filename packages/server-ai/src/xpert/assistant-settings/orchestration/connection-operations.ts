import type { TXpertTeamConnection, TXpertTeamDraft } from '@xpert-ai/contracts'
import { validateAgentSubgraphBuildCycles } from '../../../xpert-agent/graph-validator'
import { editableAgent, rejectGraph } from './agent-operations'
import type { Operation } from '../settings.schema'

type ConnectionChange = Extract<Operation, { type?: 'connect' | 'reconnect' | 'disconnect' | 'setRequired' }>
function checkEndpoints(draft: TXpertTeamDraft, from: string, to: string) {
    const source = editableAgent(draft, from),
        target = editableAgent(draft, to)
    if (source === target || (source.parentId || '') !== (target.parentId || '')) rejectGraph()
}

export function editLink(
    draft: TXpertTeamDraft,
    op: ConnectionChange,
    resolve: (key: string) => string,
    changed: Set<string>
) {
    const edges = draft.connections
    let old: TXpertTeamConnection | undefined
    if (op.type !== 'connect') {
        const matches = edges.filter((c) => c.key === op.key)
        old = matches[0]
        if (matches.length !== 1 || old.readonly || !(old.type === 'agent' || old.type === 'edge')) rejectGraph()
        checkEndpoints(draft, old.from, old.to)
        if (op.type === 'setRequired') {
            if (old.type !== 'agent') rejectGraph()
            old.required = op.required
            return
        }
        if (old.type === 'agent') changed.add(old.to)
        if (op.type === 'disconnect') {
            edges.splice(edges.indexOf(old), 1)
            return
        }
    }
    const from = resolve(op.from),
        to = resolve(op.to)
    checkEndpoints(draft, from, to)
    const type = op.type === 'connect' ? op.connectionType : old.type
    const key = from + '/' + to
    // Studio uses the endpoint pair as identity even for different port types.
    if (edges.some((c) => c !== old && (c.key === key || (c.from === from && c.to === to)))) rejectGraph()
    const next: TXpertTeamConnection = { ...old, key, from, to, type }
    if (type === 'agent') {
        if (op.required !== undefined) next.required = op.required
        else if (!old) next.required = true
        changed.add(to)
    } else if (op.required !== undefined) rejectGraph()
    if (old) edges[edges.indexOf(old)] = next
    else edges.push(next)
}

export function validateTopology(draft: TXpertTeamDraft) {
    // Validate the complete runtime graph, including hidden workflow entries and legal primary Swarms.
    if (validateAgentSubgraphBuildCycles(draft).length) rejectGraph()
}
