import Handlebars from 'handlebars'
import {
    channelName,
    letterStartSUID,
    WorkflowNodeTypeEnum as Kind,
    type TXpertTeamDraft,
    type IWorkflowNode
} from '@xpert-ai/contracts'
import type { Operation } from '../settings.schema'
import { rejectGraph } from './agent-operations'
import { editableWorkflow } from './workflow-operations'
import { stateFields, stepOf } from './workflow-projection'
import { mapReferences, variablesFor, validReferences } from './workflow-variables'
import { outputs, type StepKind } from './workflow.schema'

const definitions = {
    'agent-workflow': [Kind.AGENT_WORKFLOW, 'AgentWorkflow_'],
    'if-else': [Kind.IF_ELSE, 'Router_'],
    answer: [Kind.ANSWER, 'Answer_'],
    end: [Kind.END, 'End_'],
    template: [Kind.TEMPLATE, 'Template_'],
    assigner: [Kind.ASSIGNER, 'Assigner_']
} as const
export const newWorkflowKey = (type: StepKind) => letterStartSUID(definitions[type][1])
type Change = Extract<Operation, { type?: 'createWorkflow' | 'updateWorkflow' | 'removeWorkflow' }>
export function editWorkflow(draft: TXpertTeamDraft, op: Change, created: Map<string, string>, touched: Set<string>) {
    const key = created.get(op.key) ?? op.key
    touched.add(key)
    if (op.type === 'removeWorkflow') {
        const node = editableWorkflow(draft, key)
        if (
            draft.nodes.some((n) => n.parentId === key) ||
            draft.connections.some((c) => c.from.split('/')[0] === key || c.to.split('/')[0] === key)
        )
            rejectGraph()
        draft.nodes.splice(draft.nodes.indexOf(node), 1)
        return
    }
    const channels = new Map([...created].map(([id, k]) => [channelName(id), channelName(k)]))
    const config = mapReferences(op.config, (path) => {
        const [root, ...parts] = path.split('.')
        return [channels.get(root) ?? root, ...parts].join('.')
    })
    const type = definitions[config.type][0]
    const fields = { ...config, type, title: op.title }
    if (op.type === 'createWorkflow') {
        const entity: IWorkflowNode = { key, id: key, ...fields }
        draft.nodes.push({ key, type: 'workflow', entity, position: { x: op.position.x, y: op.position.y } })
    } else {
        const node = editableWorkflow(draft, key)
        if (node.entity.type !== type) rejectGraph()
        node.entity = { ...node.entity, ...fields }
    }
}
function sources(draft: TXpertTeamDraft) {
    return draft.nodes.flatMap((n) => {
        const step = stepOf(n)
        return step ? [step] : []
    })
}
export function validateSteps(before: TXpertTeamDraft, draft: TXpertTeamDraft, touched: Set<string>) {
    const steps = sources(draft)
    const available = variablesFor(stateFields(draft), steps)
    const paths = new Set(available.map((v) => v.path))
    const removed = new Set(
        variablesFor([], sources(before))
            .filter((v) => v.owner && !paths.has(v.path))
            .map((v) => v.path)
    )
    const old = new Map(sources(before).map((n) => [n.key, n.config]))
    for (const n of steps) {
        const config = n.config
        if (!config) continue
        if (touched.has(n.key)) {
            if (
                !validReferences(
                    config,
                    available.filter((v) => v.owner !== n.key)
                )
            )
                rejectGraph()
            if (config.type === 'template') {
                try {
                    Handlebars.parse(config.code)
                } catch {
                    rejectGraph()
                }
            }
            if (
                config.type === 'agent-workflow' &&
                steps.some(
                    (s) =>
                        s.key !== n.key && s.config?.type === 'agent-workflow' && s.config.toolName === config.toolName
                )
            )
                rejectGraph()
            const prev = old.get(n.key)
            if (prev?.type === 'if-else') {
                const ports = outputs(config)
                for (const c of draft.connections) {
                    const [from, port] = c.from.split('/')
                    if (from === n.key && outputs(prev).includes(port) && !ports.includes(port)) rejectGraph()
                }
            }
        } else if (removed.size)
            mapReferences(config, (path) => {
                if (removed.has(path)) rejectGraph()
                return path
            })
    }
}
