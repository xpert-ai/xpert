import { newWorkflowKey, editWorkflow, validateSteps } from './workflow-mutations'
import { editRoute, editableWorkflow } from './workflow-operations'
import { applyAdvanced } from './advanced'
import { editLink, validateTopology } from './connection-operations'
import { letterStartSUID, type TXpertTeamDraft } from '@xpert-ai/contracts'
import type { Operation } from '../settings.schema'
import { editableAgent, patchAgent, rejectGraph, removeAgent, updateFields } from './agent-operations'

// Resolve client IDs only inside this batch. Keep the complete draft authoritative for all
// off-canvas data and apply every operation before the caller's single revision-checked write.
export function applyOrchestration(source: TXpertTeamDraft, operations: Operation[]) {
    const draft = structuredClone(source)
    const created = new Map<string, string>()
    const resolve = (key: string) => created.get(key) ?? key
    for (const op of operations) {
        if (op.type !== 'create' && op.type !== 'createWorkflow') continue
        if (created.has(op.key) || draft.nodes.some((n) => n.key === op.key)) rejectGraph()
        created.set(op.key, op.type === 'create' ? letterStartSUID('Agent_') : newWorkflowKey(op.config.type))
    }
    const touched = new Set<string>()
    const removed = new Set<string>()
    const changed = new Set<string>()
    for (const op of operations) {
        switch (op.type) {
            case 'create': {
                const key = resolve(op.key)
                draft.nodes.push(
                    patchAgent(
                        {
                            key,
                            type: 'agent',
                            position: { x: op.position.x, y: op.position.y },
                            entity: { key, name: key }
                        },
                        op.value
                    )
                )
                applyAdvanced(draft, editableAgent(draft, key), op.value)
                break
            }
            case 'createWorkflow':
            case 'updateWorkflow':
            case 'removeWorkflow':
                editWorkflow(draft, op, created, touched)
                break
            case 'connectWorkflow':
            case 'reconnectWorkflow':
            case 'disconnectWorkflow':
                editRoute(draft, op, resolve, source)
                break
            case 'moveWorkflow': {
                const node = editableWorkflow(draft, resolve(op.key))
                node.position = { ...node.position, ...op.position }
                break
            }
            case 'move': {
                const node = editableAgent(draft, resolve(op.key))
                node.position = { ...node.position, ...op.position }
                break
            }
            case 'update':
                updateFields(draft, resolve(op.key), op.value)
                applyAdvanced(draft, editableAgent(draft, resolve(op.key)), op.value)
                break
            case 'remove': {
                const node = editableAgent(draft, resolve(op.key))
                for (const c of draft.connections) if (c.from === node.key && c.type === 'agent') changed.add(c.to)
                removed.add(node.key)
                removeAgent(draft, node)
                break
            }
            case 'connect':
            case 'reconnect':
            case 'disconnect':
            case 'setRequired':
                editLink(draft, op, resolve, changed)
                break
        }
    }
    if (operations.some((op) => !['move', 'update', 'setRequired'].includes(op.type))) validateTopology(draft)
    for (const key of changed) {
        const node = draft.nodes.find((n) => n.key === key)
        if (node?.type === 'agent')
            node.entity.leaderKey = draft.connections.find((c) => c.type === 'agent' && c.to === key)?.from
    }
    // Old drafts can carry a parent reference without a matching connection.
    if (
        removed.size &&
        draft.nodes.some((n) => n.type === 'agent' && n.entity.leaderKey && removed.has(n.entity.leaderKey))
    )
        rejectGraph()
    if (touched.size || removed.size) validateSteps(source, draft, touched)
    return draft
}
