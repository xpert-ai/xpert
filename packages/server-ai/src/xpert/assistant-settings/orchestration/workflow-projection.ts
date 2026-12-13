import {
    WorkflowNodeTypeEnum as Kind,
    type TXpertTeamDraft,
    type NodeOf,
    type TXpertTeamNode
} from '@xpert-ai/contracts'
import { selector, routeType, workflowConfig, type Step } from './workflow.schema'

export function isCanvasWorkflow(node: TXpertTeamNode): node is NodeOf<'workflow'> {
    return node.type === 'workflow' && node.entity.type !== Kind.MIDDLEWARE && node.entity.type !== Kind.SKILL
}
export function stepOf(node?: TXpertTeamNode): Step | undefined {
    if (!node) return
    const { key, parentId, readonly } = node
    const common = { key, group: parentId ?? '', readonly: !!readonly || !!parentId }
    if (node.type === 'agent' && !node.entity.options?.hidden) return common
    if (!isCanvasWorkflow(node)) return
    const kind = node.entity.type
    const schema = workflowConfig.options.find((o) => o.shape.type.value === kind)
    const result = schema?.strip().safeParse(node.entity)
    if (!result?.success || node.entity.key !== key) return { ...common, kind, readonly: true }
    return { ...common, kind, config: result.data }
}
export function matchesRoute(a: Step, b: Step, type: string, port?: string) {
    const expected = routeType(a, b, port)
    return expected === type || (expected === 'workflow' && type === 'edge')
}

// Unsupported workflow configuration can include credentials. Project identity and topology only.
export function projectWorkflows(draft: TXpertTeamDraft, agents: Map<string, NodeOf<'agent'>>) {
    const visible = draft.nodes.filter(isCanvasWorkflow)
    const steps = new Map([...agents.values(), ...visible].map((n) => [n.key, stepOf(n)]))
    const protectedIds = new Set(draft.nodes.flatMap((n) => (n.parentId ? [n.parentId] : [])))
    const routes = draft.connections.flatMap((c) => {
        const [from, port, ...extra] = c.from.split('/')
        const a = steps.get(from),
            b = steps.get(c.to)
        const readonly = !!c.readonly || !!extra.length || !a || !b || !matchesRoute(a, b, c.type, port)
        if (readonly) {
            protectedIds.add(from)
            protectedIds.add(c.to.split('/')[0])
        }
        if (!a || !b || (!a.kind && !b.kind && !port) || !['edge', 'workflow'].includes(c.type)) return []
        return [{ key: c.key, from, to: c.to, type: c.type, port, readonly }]
    })
    const workflows = visible.map((n, index) => ({
        ...steps.get(n.key)!,
        title: n.entity.title || n.key,
        protected: protectedIds.has(n.key),
        position: { x: n.position?.x ?? index * 320, y: n.position?.y ?? 240 }
    }))
    return { workflows, routes, variables: stateFields(draft) }
}

export function stateFields(draft: TXpertTeamDraft) {
    const config = draft.team.agentConfig
    const fields = [
        ...(config?.stateVariables ?? []).map((v) => ({ path: v.name, type: v.type, writable: true })),
        ...(config?.parameters ?? []).map((v) => ({ path: v.name, type: v.type, writable: false }))
    ]
    return fields.filter(
        (v, i) =>
            v.path &&
            v.type &&
            selector.safeParse(v.path).success &&
            !v.path.includes('.') &&
            fields.findIndex((w) => w.path === v.path) === i
    )
}
