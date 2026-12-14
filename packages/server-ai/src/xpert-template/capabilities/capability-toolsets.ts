import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'
import {
    XpertToolsetCategoryEnum,
    type AssistantCapabilityToolsetBinding,
    type IXpertToolset,
    type TXpertTeamDraft
} from '@xpert-ai/contracts'

/** Connections are authoritative; publication derives Agent toolsetIds from these edges. */
export function bindCapabilityToolsets(draft: TXpertTeamDraft, bindings: readonly AssistantCapabilityToolsetBinding[]) {
    for (const { requirement, toolset } of bindings) {
        bindWorkspaceToolset(draft, { ...toolset, category: XpertToolsetCategoryEnum.MCP }, requirement.targetAgentKey)
    }
}

/** Return whether either half of the binding was added, including repairs of incomplete graphs. */
export function bindWorkspaceToolset(
    draft: TXpertTeamDraft,
    toolset: IXpertToolset,
    agentKey = draft.team.agent?.key
): boolean {
    if (!draft.nodes.some((node) => node.type === 'agent' && node.key === agentKey))
        throw new ConflictException(t('server-ai:Error.CapabilityTargetMissing'))
    const existing = draft.nodes.find((node) => node.key === toolset.id)
    if (existing && (existing.type !== 'toolset' || existing.entity.id !== toolset.id))
        throw new ConflictException(t('server-ai:Error.AssistantCapabilityConflict'))
    const linked = draft.connections.some(
        (edge) => edge.type === 'toolset' && edge.from === agentKey && edge.to === toolset.id
    )
    const key = `${agentKey}/${toolset.id}`
    if (!linked && draft.connections.some((edge) => edge.key === key))
        throw new ConflictException(t('server-ai:Error.AssistantCapabilityConflict'))
    if (!existing)
        draft.nodes.push({
            key: toolset.id,
            type: 'toolset',
            position: { x: 320, y: draft.nodes.length * 160 },
            entity: toolset
        })
    if (!linked) draft.connections.push({ key, type: 'toolset', from: agentKey, to: toolset.id, required: true })
    return !existing || !linked
}
