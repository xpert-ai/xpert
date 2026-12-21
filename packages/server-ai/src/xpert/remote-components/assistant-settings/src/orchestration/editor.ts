import type { BasicFields } from '../subagent-dialog'
import type { Agent, CanvasGeometry, Graph, Point } from './model'

export function basicFields({
    title,
    description,
    prompt,
    copilotModel,
    defaultModelRole,
    disableMessageHistory
}: Agent): BasicFields {
    return { title, description, prompt, copilotModel, defaultModelRole, disableMessageHistory }
}

export function editableFields(a: Agent) {
    const { sensitive, end, mute, retry, attachment, fallback, parameters, promptTemplates } = a
    return { ...basicFields(a), sensitive, end, mute, retry, attachment, fallback, parameters, promptTemplates }
}
function initialFields(n: Agent) {
    return {
        ...basicFields(n),
        sensitive: n.sensitive || undefined,
        end: n.end || undefined,
        mute: n.mute || undefined,
        retry: n.retry.enabled ? n.retry : undefined,
        fallback: n.fallback.enabled ? n.fallback : undefined,
        attachment: n.attachment.enabled ? n.attachment : undefined,
        parameters: n.parameters.length ? n.parameters : undefined,
        promptTemplates: n.promptTemplates.length ? n.promptTemplates : undefined
    }
}
export function duplicateFields(n: Agent) {
    return {
        ...editableFields(n),
        parameters: n.parameters.map((p) => ({ ...p, original: undefined })),
        promptTemplates: n.promptTemplates.map((p) => ({ ...p, original: undefined }))
    }
}
export function changesFor(initial: Graph, current: Graph) {
    if (initial === current) return
    const operations: object[] = []
    const before = new Map(initial.nodes.map((n) => [n.key, n]))
    const after = new Map(current.nodes.map((n) => [n.key, n]))
    for (const n of current.nodes) {
        const original = before.get(n.key)
        if (original === n) continue
        if (!original) operations.push({ type: 'create', key: n.key, position: n.position, value: initialFields(n) })
        else {
            if (original.position.x !== n.position.x || original.position.y !== n.position.y)
                operations.push({ type: 'move', key: n.key, position: n.position })
            const fields = editableFields(n)
            const value = Object.fromEntries(
                Object.entries(fields).filter(
                    ([k, v]) => JSON.stringify(v) !== JSON.stringify(original[k as keyof typeof fields])
                )
            )
            if (original.defaultModelRole !== n.defaultModelRole) value.copilotModel = n.copilotModel
            if (Object.keys(value).length) operations.push({ type: 'update', key: n.key, value })
        }
    }
    for (const c of initial.routes)
        if (!current.routes.some((n) => n.key === c.key)) operations.push({ type: 'disconnectWorkflow', key: c.key })
    for (const step of current.workflows) {
        const prev = initial.workflows.find((n) => n.key === step.key)
        const { key, title, config, position } = step
        if (!prev) operations.push({ type: 'createWorkflow', key, title, config, position })
        else if (title !== prev.title || JSON.stringify(config) !== JSON.stringify(prev.config))
            operations.push({ type: 'updateWorkflow', key, title, config })
        if (prev && (prev.position.x !== step.position.x || prev.position.y !== step.position.y))
            operations.push({ type: 'moveWorkflow', key: step.key, position: step.position })
    }
    for (const c of current.routes) {
        const prev = initial.routes.find((n) => n.key === c.key)
        const { from, to, port } = c
        if (!prev) operations.push({ type: 'connectWorkflow', from, to, port })
        else if (prev.from !== from || prev.to !== to || prev.port !== port)
            operations.push({ type: 'reconnectWorkflow', key: c.key, from, to, port })
    }
    const originalLinks = new Map(initial.connections.map((c) => [c.key, c]))
    const kept = new Set(current.connections.map((c) => c.key))
    for (const c of initial.connections) if (!kept.has(c.key)) operations.push({ type: 'disconnect', key: c.key })
    for (const edge of current.connections) {
        const original = originalLinks.get(edge.key)
        const { key, from, to, required } = edge
        if (!original)
            operations.push({
                type: 'connect',
                from,
                to,
                connectionType: edge.type,
                required: edge.type === 'agent' ? (required ?? undefined) : undefined
            })
        else if (original.from !== from || original.to !== to)
            operations.push({
                type: 'reconnect',
                key,
                from,
                to,
                required: edge.type === 'agent' ? (required ?? undefined) : undefined
            })
        else if (!!original.required !== !!required) operations.push({ type: 'setRequired', key, required: !!required })
    }
    for (const n of initial.workflows)
        if (!current.workflows.some((item) => item.key === n.key))
            operations.push({ type: 'removeWorkflow', key: n.key })
    for (const n of initial.nodes) if (!after.has(n.key)) operations.push({ type: 'remove', key: n.key })
    if (operations.length) return { kind: 'orchestration', operations }
}

export function canRemove(graph: Graph, agent: Agent) {
    return (
        !agent.primary &&
        !agent.readonly &&
        !agent.protected &&
        !graph.routes.some((c) => c.from === agent.key || c.to === agent.key) &&
        !graph.connections.some((c) => c.readonly && (c.from === agent.key || c.to === agent.key))
    )
}

export function newAgent(graph: Graph, parent: Agent, key: string, geometry: CanvasGeometry, position?: Point): Agent {
    const { nodeWidth, rowHeight, rowGap, columnGap } = geometry
    const pt = { x: parent.position.x, y: parent.position.y + rowHeight + rowGap }
    while (
        graph.nodes.some(
            (n) =>
                Math.abs(n.position.x - pt.x) < nodeWidth + columnGap / 3 &&
                Math.abs(n.position.y - pt.y) < rowHeight + rowGap / 2
        )
    )
        pt.x += nodeWidth + columnGap
    return {
        key,
        title: '',
        description: '',
        prompt: '',
        position: position ?? pt,
        group: parent.group,
        primary: false,
        readonly: false,
        protected: false,
        parameters: [],
        promptTemplates: [],
        retry: { enabled: false, stopAfterAttempt: 3 },
        attachment: { enabled: false, variable: 'human.files', resolution: 'high' },
        fallback: { enabled: false, copilotModel: null },
        sensitive: false,
        mute: false,
        end: false,
        copilotModel: null,
        disableMessageHistory: false,
        refs: { skills: 0, middleware: 0, knowledge: 0, tools: 0, workflow: 0, experts: 0, other: 0 }
    }
}
export function insertAgent(graph: Graph, agent: Agent, parent: string, type: 'agent' | 'edge' = 'agent'): Graph {
    return {
        ...graph,
        nodes: [...graph.nodes, agent],
        connections: [
            ...graph.connections,
            {
                key: parent + '/' + agent.key,
                from: parent,
                to: agent.key,
                type,
                required: type === 'agent' ? true : undefined,
                readonly: false
            }
        ]
    }
}
export function remove(graph: Graph, agent: Agent): Graph {
    return {
        ...graph,
        nodes: graph.nodes.filter((n) => n.key !== agent.key),
        connections: graph.connections.filter((c) => c.from !== agent.key && c.to !== agent.key)
    }
}
