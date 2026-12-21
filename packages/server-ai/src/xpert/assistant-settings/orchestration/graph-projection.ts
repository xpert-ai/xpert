import { projectWorkflows } from './workflow-projection'
import {
    agentUniqueName,
    getEnabledTools,
    SKILLS_MIDDLEWARE_NAME,
    WorkflowNodeTypeEnum,
    type TXpertTeamDraft,
    type TXpertTeamConnection,
    type TXpertTeamNode,
    type NodeOf
} from '@xpert-ai/contracts'
import { projectAdvanced } from './advanced'
import { publicAgentAvatar, publicModel } from '../projection'
import { isSettingsMiddleware } from '../settings-middleware.utils'

export function visibleAgent(node: TXpertTeamNode): node is NodeOf<'agent'> {
    return node.type === 'agent' && !node.entity.options?.hidden
}

// Only exact node endpoints are editable. A workflow may target an agent, and /fail
// is a separate output even when both endpoints happen to belong to agents.
export function directLink(agents: Map<string, NodeOf<'agent'>>, edge: TXpertTeamConnection) {
    return (edge.type === 'agent' || edge.type === 'edge') && agents.has(edge.from) && agents.has(edge.to)
}

export function lockedLink(agents: Map<string, NodeOf<'agent'>>, edge: TXpertTeamConnection) {
    const source = agents.get(edge.from)
    const target = agents.get(edge.to)
    return (
        !source ||
        !target ||
        !!(edge.readonly || source.readonly || target.readonly) ||
        (source.parentId || '') !== (target.parentId || '')
    )
}

export const endpoint = (id: string) => id.split('/')[0]

function summarize(nodes: Map<string, TXpertTeamNode>, keys: Set<string>) {
    const refs = { tools: 0, knowledge: 0, middleware: 0, skills: 0, workflow: 0, experts: 0, other: 0 }
    for (const id of keys) {
        const n = nodes.get(id)
        if (n?.type === 'toolset') refs.tools += getEnabledTools(n.entity)?.length ?? 0
        else if (n?.type === 'knowledge') refs.knowledge++
        else if (n?.type === 'xpert') refs.experts++
        else if (n && isSettingsMiddleware(n)) {
            const skills = n.entity.options?.skills
            if (n.entity.provider === SKILLS_MIDDLEWARE_NAME && Array.isArray(skills)) refs.skills += skills.length
            else refs.middleware++
        } else if (n?.type === 'workflow' && n.entity.type === WorkflowNodeTypeEnum.SKILL) refs.skills++
        else if (n?.type === 'workflow') refs.workflow++
        else refs.other++
    }
    return refs
}

export function projectOrchestration(draft: TXpertTeamDraft, revision: string) {
    const all = new Map(draft.nodes.map((n) => [n.key, n]))
    const agents = new Map(draft.nodes.filter(visibleAgent).map((n) => [n.key, n]))
    const hidden = new Map<string, Set<string>>()
    function track(from: string, to: string) {
        const id = endpoint(from)
        if (!agents.has(id)) return
        if (!hidden.has(id)) hidden.set(id, new Set())
        hidden.get(id).add(endpoint(to))
    }
    const parents = new Set<string>()
    const connections = draft.connections.flatMap((c) => {
        if (c.type === 'agent') parents.add(c.from + '/' + c.to)
        if (!directLink(agents, c)) {
            track(c.from, c.to)
            track(c.to, c.from)
            return []
        }
        const { key, from, to, type, required } = c
        return [{ key, from, to, type, required, readonly: lockedLink(agents, c) }]
    })
    for (const n of draft.nodes) {
        if (n.type === 'agent' && n.entity.leaderKey && !parents.has(n.entity.leaderKey + '/' + n.key))
            track(n.entity.leaderKey, n.key)
    }
    const config = draft.team.agentConfig
    const nodes = [...agents.values()].map(({ key, entity, position, parentId, readonly }) => {
        const primary = key === draft.team.agent?.key
        const name = agentUniqueName(entity)
        const options = entity.options
        const refs = hidden.get(key) ?? new Set<string>()
        return {
            key,
            primary,
            position: { x: position.x, y: position.y },
            group: parentId || '',
            readonly: !!readonly,
            title: entity.title || entity.name || key,
            description: entity.description ?? '',
            prompt: entity.prompt ?? '',
            avatar: publicAgentAvatar(
                entity.avatar ?? (primary ? (draft.team.agent?.avatar ?? draft.team.avatar) : undefined)
            ),
            defaultModelRole: primary
                ? draft.team.options?.modelSelection?.defaultModelRole
                : entity.options?.defaultModelRole,
            copilotModel: publicModel(
                primary
                    ? (entity.copilotModel ?? draft.team.agent?.copilotModel ?? draft.team.copilotModel)
                    : entity.copilotModel
            ),
            ...projectAdvanced(entity),
            disableMessageHistory: !!options?.disableMessageHistory,
            sensitive: !!config?.interruptBefore?.includes(name),
            end: !!config?.endNodes?.includes(name),
            mute: !!config?.mute?.some((path) => path.length === 1 && path[0] === key),
            refs: summarize(all, refs),
            protected: refs.size > 0 || !!config?.mute?.some((path) => path.length > 1 && path.includes(key))
        }
    })
    return { revision, nodes, connections, ...projectWorkflows(draft, agents) }
}
