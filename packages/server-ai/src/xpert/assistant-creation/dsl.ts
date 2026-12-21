import { llmRoleSchema } from '../../copilot/llm-defaults'
import { parseDocument, stringify } from 'yaml'
import { isEqual } from 'lodash'
import { z } from 'zod'
import type { TXpertTeamDraft } from '@xpert-ai/contracts'
import { graphChange } from '../assistant-settings/settings.schema'
import { projectOrchestration } from '../assistant-settings/orchestration/graph-projection'
import { applyOrchestration } from '../assistant-settings/orchestration/operations'
import { workflowConfig, outputs } from '../assistant-settings/orchestration/workflow.schema'
import { stepOf } from '../assistant-settings/orchestration/workflow-projection'

const key = z.string().min(1).max(256)
const position = z.object({ x: z.number().finite(), y: z.number().finite() }).strict()
const model = z
    .object({
        copilotId: z.string().uuid().optional(),
        model: key.optional(),
        modelType: key.optional(),
        referencedId: key.optional()
    })
    .strict()
const agent = z
    .object({
        title: key,
        description: z.string().max(32000).default(''),
        prompt: z.string().max(32000).default(''),
        disableMessageHistory: z.boolean().default(false),
        defaultModelRole: llmRoleSchema.optional(),
        copilotModel: model.nullable().default(null)
    })
    .strict()
const node = z.discriminatedUnion('type', [
    z.object({ key, type: z.literal('agent'), position, entity: agent }).strict(),
    z
        .object({
            key,
            type: z.literal('workflow'),
            position,
            entity: z.object({ title: key, config: workflowConfig }).strict()
        })
        .strict()
])
const link = z
    .object({ type: z.enum(['agent', 'edge', 'workflow']), from: key, to: key, required: z.boolean().optional() })
    .strict()
const schema = z
    .object({
        team: z.object({ agent: z.object({ key }).strict() }).strict(),
        nodes: z.array(node).min(1).max(512),
        connections: z.array(link).max(1000),
        readonly: z
            .object({
                nodes: z.array(z.object({ key, type: key }).strict()),
                connections: z.array(z.object({ key, type: key, from: key, to: key }).strict())
            })
            .strict()
            .optional()
    })
    .strict()

/** An editable connection. A workflow source can include its output port in the form nodeKey/port. */
type Link = z.output<typeof link>

/** An author-correctable DSL problem that the editor can return as a validation diagnostic. */
export class DslError extends Error {}
function reject(message: string): never {
    throw new DslError(message)
}
function unique<T>(values: T[], id: (v: T) => string) {
    const result = new Map<string, T>()
    for (const value of values) {
        const k = id(value)
        if (result.has(k)) reject('Duplicate key ' + k)
        result.set(k, value)
    }
    return result
}
const endpoints = (c: Link) => c.from + '/' + c.to

/**
 * Project editable fields and opaque references for protected bindings. Keep the full draft on the server
 * so applying a change preserves credentials, hidden options and unsupported resources.
 */
function documentOf(draft: TXpertTeamDraft) {
    const graph = projectOrchestration(draft, '')
    const managed = draft.team.options?.assistantCapabilities?.instructions
    const agents = graph.nodes
        .filter((n) => !n.readonly && !n.group)
        .map((n) => {
            const { title, description, disableMessageHistory, copilotModel: m } = n
            const prompt =
                n.primary && managed && n.prompt.endsWith(managed) ? n.prompt.slice(0, -managed.length) : n.prompt
            const copilotModel = m
                ? { model: m.model, copilotId: m.copilotId, referencedId: m.referencedId, modelType: m.modelType }
                : null
            return {
                key: n.key,
                type: 'agent',
                position: n.position,
                entity: {
                    title,
                    description,
                    prompt,
                    disableMessageHistory,
                    copilotModel,
                    ...(n.defaultModelRole ? { defaultModelRole: n.defaultModelRole } : {})
                }
            }
        })
    const workflows = graph.workflows
        .filter((n) => n.config && !n.readonly)
        .map((n) => ({
            key: n.key,
            type: 'workflow',
            position: n.position,
            entity: { title: n.title, config: n.config }
        }))
    const nodes = [...agents, ...workflows]
    const keys = new Set(nodes.map((n) => n.key))
    const links = new Set(
        [...graph.routes, ...graph.connections]
            .filter((c) => !c.readonly && keys.has(c.from) && keys.has(c.to))
            .map((c) => c.key)
    )
    const connections = draft.connections
        .filter((c) => links.has(c.key))
        .map(({ from, to, type, required }) => ({ from, to, type, required: type === 'agent' ? required : undefined }))
    return schema.parse(
        JSON.parse(
            JSON.stringify({
                team: { agent: { key: draft.team.agent?.key } },
                nodes,
                connections,
                readonly: {
                    nodes: draft.nodes.filter((n) => !keys.has(n.key)).map(({ key, type }) => ({ key, type })),
                    connections: draft.connections
                        .filter((c) => !links.has(c.key))
                        .map(({ key, type, from, to }) => ({ key, type, from, to }))
                }
            })
        )
    )
}

/** Serialize the editor projection. Pair it with the revision of the same draft when accepting changes. */
export function exportDsl(draft: TXpertTeamDraft) {
    return stringify(documentOf(draft), { lineWidth: 0 })
}

/** Validate a bounded YAML document before diffing. Duplicate keys and aliases would make edits ambiguous. */
function decode(text: string) {
    if (!text || text.length > 512000) reject('Expected YAML up to 512000 characters')
    const doc = parseDocument(text, { uniqueKeys: true, prettyErrors: false })
    const problem = doc.errors[0] ?? doc.warnings[0]
    if (problem) reject('YAML ' + problem.code + ' at offset ' + problem.pos[0])
    let raw: unknown
    try {
        raw = doc.toJS({ maxAliasCount: 0 })
    } catch {
        reject('YAML aliases are not supported')
    }
    const parsed = schema.safeParse(raw)
    if (!parsed.success)
        reject(
            parsed.error.issues
                .slice(0, 6)
                .map((issue) => issue.path.join('.') + ' ' + issue.code)
                .join(', ')
        )
    return parsed.data
}

/**
 * Translate a complete editable document into Settings graph operations without saving.
 * Omitting an editable node requests deletion. Preserve existing keys and use new_1, new_2, etc. for additions.
 * Disconnect old edges before removing nodes, then connect the replacements after both endpoints exist.
 */
export function candidate(source: TXpertTeamDraft, text: string) {
    const before = documentOf(source)
    const next = decode(text)
    if (!isEqual(before.team, next.team) || (next.readonly && !isEqual(next.readonly, before.readonly)))
        reject('Primary agent and readonly bindings are protected')
    const old = unique(before.nodes, (n) => n.key),
        nodes = unique(next.nodes, (n) => n.key)
    const links = unique(next.connections, endpoints),
        previous = unique(before.connections, endpoints)
    const operations: object[] = []
    const changes: string[] = []
    const models: Array<{ node: string; copilotId: string; model: string }> = []
    const route = (c: Link) =>
        c.from.includes('/') || nodes.get(c.from)?.type === 'workflow' || nodes.get(c.to)?.type === 'workflow'
    const direct = (c: Link) => old.get(c.from)?.type === 'agent' && old.get(c.to)?.type === 'agent'
    for (const [id, c] of previous) {
        if (isEqual(links.get(id), c)) continue
        const edge = source.connections.find((e) => e.from === c.from && e.to === c.to)
        operations.push({ type: direct(c) ? 'disconnect' : 'disconnectWorkflow', key: edge.key })
        changes.push('- ' + id)
    }
    for (const [key, n] of old) {
        if (nodes.has(key)) continue
        if (key === before.team.agent.key) reject('Missing primary agent ' + key)
        operations.push({ type: n.type === 'agent' ? 'remove' : 'removeWorkflow', key })
        changes.push('- ' + key)
    }
    for (const [key, n] of nodes) {
        const was = old.get(key)
        if (isEqual(was, n)) continue
        if (!was && !/^new_[0-9]+$/.test(key)) reject('Use new_1, new_2, ... for new nodes. Invalid ' + key)
        if (was && was.type !== n.type) reject('Cannot change type of ' + key)
        changes.push((was ? '~ ' : '+ ') + key)
        if (was && !isEqual(n.position, was.position))
            operations.push({ type: n.type === 'agent' ? 'move' : 'moveWorkflow', key, position: n.position })
        if (was && isEqual(was.entity, n.entity)) continue
        if (n.type === 'workflow') {
            const { title, config } = n.entity
            operations.push(
                was
                    ? { type: 'updateWorkflow', key, title, config }
                    : { type: 'createWorkflow', key, position: n.position, title, config }
            )
        } else {
            const value = { ...n.entity }
            const suffix = source.team.options?.assistantCapabilities?.instructions
            if (suffix && key === before.team.agent.key) value.prompt += suffix
            if (
                was &&
                isEqual(Reflect.get(was.entity, 'copilotModel'), value.copilotModel) &&
                Reflect.get(was.entity, 'defaultModelRole') === value.defaultModelRole
            )
                delete value.copilotModel
            if (value.copilotModel) {
                const m = value.copilotModel
                if (!m.copilotId || !m.model || m.referencedId || (m.modelType && m.modelType !== 'llm'))
                    reject('Select an available LLM for ' + key)
                models.push({ node: key, copilotId: m.copilotId, model: m.model })
            }
            operations.push(was ? { type: 'update', key, value } : { type: 'create', key, position: n.position, value })
        }
    }
    for (const [id, c] of links) {
        if (isEqual(previous.get(id), c)) continue
        const [from, port, ...extra] = c.from.split('/')
        if (extra.length || !nodes.has(from) || !nodes.has(c.to)) reject('Invalid connection ' + id)
        if (route(c)) {
            const target = nodes.get(c.to)
            const type =
                target?.type === 'workflow' && target.entity.config.type === 'agent-workflow' ? 'workflow' : 'edge'
            if (c.type !== type || c.required !== undefined) reject('Invalid route type ' + id)
            operations.push({ type: 'connectWorkflow', from, to: c.to, port })
        } else operations.push({ type: 'connect', from, to: c.to, connectionType: c.type, required: c.required })
        changes.push('+ ' + id)
    }
    if (!operations.length) return { draft: source, changes, models }
    const parsed = graphChange.safeParse({ kind: 'orchestration', operations })
    if (!parsed.success || parsed.data.kind !== 'orchestration')
        reject('Invalid graph operations for ' + changes.slice(0, 6).join(', '))
    let draft: TXpertTeamDraft
    try {
        draft = applyOrchestration(source, parsed.data.operations)
    } catch {
        reject('Check ports, variables, required bindings and cycles for ' + changes.slice(0, 6).join(', '))
    }
    for (const n of draft.nodes) {
        const step = stepOf(n)
        if (step?.config?.type === 'if-else' && !step.readonly) {
            for (const port of outputs(step.config))
                if (!draft.connections.some((c) => c.from === n.key + '/' + port))
                    reject('Missing connection ' + n.key + '/' + port)
        }
    }
    return { draft, changes, models }
}
