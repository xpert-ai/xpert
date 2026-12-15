import { WorkflowNodeTypeEnum, type IXpert, type TXpertGraph, type TXpertTeamDraft } from '@xpert-ai/contracts'

type InstalledTool = { toolsetId: string; toolsetName: string; name: string; explicit: boolean }

export function impactedNodes(
    graph: (TXpertGraph & Partial<Pick<TXpertTeamDraft, 'team'>>) | undefined,
    { toolsetId: id, toolsetName, name, explicit }: InstalledTool
) {
    if (!graph?.nodes || !graph.connections) return []
    const service = graph.nodes.find((n) => n.type === 'toolset' && n.key === id)
    const boundName = service?.type === 'toolset' ? service.entity.name : toolsetName
    const primary = graph.team?.agent
    return graph.nodes.flatMap((node) => {
        if (
            node.type === 'workflow' &&
            node.entity.type === WorkflowNodeTypeEnum.TOOL &&
            'toolsetId' in node.entity &&
            node.entity.toolsetId === id &&
            'toolName' in node.entity &&
            node.entity.toolName === name
        )
            return [node.key]
        if (
            node.type !== 'agent' ||
            !graph.connections.some((edge) => edge.type === 'toolset' && edge.from === node.key && edge.to === id)
        )
            return []
        const tools = node.entity.options?.availableTools
        const fallback = primary?.key === node.key ? primary.options?.availableTools : undefined
        const selected = tools?.[boundName] ?? tools?.[toolsetName] ?? fallback?.[boundName] ?? fallback?.[toolsetName]
        const usesTool = selected?.length ? selected.includes(name) : !explicit
        return usesTool ? [node.key] : []
    })
}

export function impact(items: Pick<IXpert, 'id' | 'title' | 'name' | 'draft' | 'graph'>[], tool: InstalledTool) {
    return items.flatMap((item) => {
        const published = impactedNodes(item.graph, tool)
        const draft = impactedNodes(item.draft, tool)
        return published.length || draft.length
            ? [{ id: item.id, title: item.title || item.name, published, draft }]
            : []
    })
}
