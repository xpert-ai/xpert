import {
    getEnabledTools,
    IXpertAgent,
    IXpertToolset,
    TXpertGraph,
    TXpertTeamDraft,
    XpertToolsetCategoryEnum
} from '@xpert-ai/contracts'
import { isEqual, pick } from 'lodash'
import { invalidSetup } from '../mcp-consumer/mcp-setup.schema'
import type { Snapshot } from '../mcp-consumer/upgrade/compare'
import { isToolInstalled } from '../mcp-consumer/upgrade/policy'
import { bindWorkspaceToolset } from '../xpert-template/capabilities/capability-toolsets'

export function bindingState(graph: TXpertGraph, key: string, id: string, team?: TXpertTeamDraft['team']) {
    const node = graph.nodes.find((n) => n.type === 'toolset' && n.key === id && n.entity.id === id)
    const agent = graph.nodes.find((n) => n.type === 'agent' && n.key === key)
    const edges = graph.connections.filter((e) => e.type === 'toolset' && e.from === key && e.to === id)
    const [edge] = edges
    const managed = team?.options?.assistantCapabilities
    const locked = !!(
        node?.readonly ||
        agent?.readonly ||
        edges.some((e) => e.readonly || managed?.connections.some((item) => item.key === e.key)) ||
        managed?.nodes.some((item) => item.key === id)
    )
    const enabled =
        node?.type === 'toolset' && agent?.type === 'agent'
            ? bindingTools(agent.entity, node.entity, team?.agent)
            : undefined
    return { linked: !!(node && edge), locked, enabled, agent, node, edge, edges }
}

function bindingTools(agent: IXpertAgent, item: IXpertToolset, primary?: IXpertAgent) {
    const previous = agent.options?.availableTools?.[item.name] ?? primary?.options?.availableTools?.[item.name]
    return previous?.length ? previous : undefined
}

/** Only the main agent's edge belongs to this editor. Never replace another agent's toolset node. */
export function editMcpBinding(
    draft: TXpertTeamDraft,
    item: IXpertToolset,
    selected: string[] | null,
    snapshot: Snapshot | undefined
) {
    const state = bindingState(draft, draft.team.agent?.key, item.id, draft.team)
    const agent = state.agent
    if (agent?.type !== 'agent' || state.locked || item.category !== XpertToolsetCategoryEnum.MCP) throw invalidSetup()
    const enabled = getEnabledTools(item)?.map((tool) => tool.name) ?? []
    const selectable = new Set(enabled.filter((name) => isToolInstalled(item, snapshot, name)))
    if (
        selected &&
        (!selected.length ||
            selected.length !== new Set(selected).size ||
            selected.some((name) => !selectable.has(name)))
    )
        throw invalidSetup()

    // Older drafts may keep different services' selections on the team and the canvas node.
    const teamTools = draft.team.agent.options?.availableTools
    const nodeTools = agent.entity.options?.availableTools
    const availableTools = { ...teamTools, ...nodeTools }
    const key = state.node?.type === 'toolset' ? state.node.entity.name || item.name : item.name
    if (!key || Object.prototype.hasOwnProperty.call(Object.prototype, key)) throw invalidSetup()
    if (draft.nodes.some((n) => n.type === 'toolset' && n.key !== item.id && n.entity.name === key))
        throw invalidSetup()
    let changed = false
    if (selected) {
        changed = bindWorkspaceToolset(draft, pick(item, ['id', 'name', 'type', 'category']))
        // The picker edits only current tools. Recover offline selections from the saved draft, never the request.
        const previous = state.enabled ?? enabled.filter((name) => snapshot?.tools[name]?.explicit === false)
        const retained = state.linked ? previous.filter((name) => !selectable.has(name)) : []
        availableTools[key] = [...new Set([...selected, ...retained])]
    } else {
        if (!state.linked) return false
        const mainEdges = new Set(state.edges)
        draft.connections = draft.connections.filter((edge) => !mainEdges.has(edge))
        const referenced =
            draft.connections.some((edge) => edge.to === item.id || edge.from === item.id) ||
            draft.nodes.some(
                (node) => node.type === 'workflow' && 'toolsetId' in node.entity && node.entity.toolsetId === item.id
            )
        if (!referenced) draft.nodes = draft.nodes.filter((n) => n !== state.node)
        delete availableTools[key]
        changed = true
    }
    if (!changed && isEqual(nodeTools, availableTools) && isEqual(teamTools, availableTools)) return false
    agent.entity = { ...agent.entity, options: { ...agent.entity.options, availableTools } }
    draft.team.agent = { ...draft.team.agent, options: { ...draft.team.agent.options, availableTools } }
    return true
}
