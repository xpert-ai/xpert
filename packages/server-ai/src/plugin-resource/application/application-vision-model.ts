import type { TCopilotModel, TXpertTeamDraft } from '@xpert-ai/contracts'

/** A platform-owned visual binding is a capability fallback, never a primary
 * model replacement. Runtime still checks capabilities, model access and quota. */
export function applyApplicationVisionModel(draft: TXpertTeamDraft, vision?: TCopilotModel): void {
    if (!vision) return
    for (const node of draft.nodes) {
        if (node.type !== 'agent') continue
        node.entity.options = {
            ...node.entity.options,
            fallback: { enabled: true, copilotModel: structuredClone(vision) }
        }
        if (node.key === draft.team.agent?.key) draft.team.agent = node.entity
    }
}
