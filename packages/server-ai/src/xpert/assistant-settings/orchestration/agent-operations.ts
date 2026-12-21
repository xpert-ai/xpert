import { bindTeamRole, assertRoleBinding } from '../../../copilot/llm-defaults'
import { BadRequestException } from '@nestjs/common'
import { t } from 'i18next'
import { agentUniqueName, type NodeOf, type TXpertTeamDraft, type TCopilotModel } from '@xpert-ai/contracts'
import { isEqual } from 'lodash'

export function rejectGraph(): never {
    throw new BadRequestException(t('server-ai:AssistantSettingsInvalid'))
}
export function editableAgent(draft: TXpertTeamDraft, id: string): NodeOf<'agent'> {
    const node = draft.nodes.find((n) => n.key === id)
    if (!node || node.type !== 'agent' || node.readonly || node.entity.options?.hidden) rejectGraph()
    return node
}

// The list can reparent a single ordinary delegation. Complex relationships belong to the canvas.
export function simpleDelegation(draft: TXpertTeamDraft, key: string) {
    const incoming = draft.connections.filter((c) => c.type === 'agent' && c.to === key)
    const node = draft.nodes.find((n) => n.key === key)
    if (node?.type !== 'agent' || node.readonly || incoming.length > 1 || incoming[0]?.readonly) return false
    const parent = incoming[0]?.from ?? node.entity.leaderKey
    if (!parent) return false
    const source = draft.nodes.find((n) => n.key === parent)
    return (
        source?.type === 'agent' &&
        !source.readonly &&
        !source.entity.options?.hidden &&
        (source.parentId || '') === (node.parentId || '') &&
        !draft.connections.some((c) => c.type === 'agent' && c.from === key && c.to === parent)
    )
}

type AgentPatch = {
    title?: string
    description?: string
    prompt?: string
    disableMessageHistory?: boolean
    defaultModelRole?: import('@xpert-ai/contracts').LlmDefaultRole
    copilotModel?: TCopilotModel | null
}
export function patchAgent(node: NodeOf<'agent'>, patch: AgentPatch): NodeOf<'agent'> {
    const entity = { ...node.entity }
    if (patch.title !== undefined) entity.title = patch.title.trim() || rejectGraph()
    if (patch.description !== undefined) entity.description = patch.description
    if (patch.prompt !== undefined) entity.prompt = patch.prompt
    if (patch.disableMessageHistory !== undefined)
        entity.options = { ...entity.options, disableMessageHistory: patch.disableMessageHistory }
    if (patch.copilotModel !== undefined || patch.defaultModelRole !== undefined) {
        assertRoleBinding(patch.defaultModelRole, patch.copilotModel)
        if (patch.defaultModelRole || entity.options?.defaultModelRole)
            entity.options = { ...entity.options, defaultModelRole: patch.defaultModelRole }
        entity.copilotModel = patch.copilotModel ?? null
        entity.copilotModelId = null
    }
    return { ...node, entity }
}

export function updateFields(draft: TXpertTeamDraft, key: string, value: AgentPatch) {
    const source = editableAgent(draft, key)
    const primary = draft.team.agent?.key === key
    if (primary && value.defaultModelRole) {
        assertRoleBinding(value.defaultModelRole, value.copilotModel)
        bindTeamRole(draft, value.defaultModelRole)
        value = { ...value, defaultModelRole: undefined, copilotModel: null }
    } else if (primary && value.copilotModel !== undefined) {
        if (draft.team.options?.modelSelection) delete draft.team.options.modelSelection.defaultModelRole
        const model = value.copilotModel
        if (
            !model ||
            draft.team.options?.modelSelection?.allowedModels?.some((m) =>
                model.referencedId
                    ? m.referencedId === model.referencedId
                    : m.copilotId === model.copilotId && m.model === model.model
            )
        )
            rejectGraph()
        draft.team.copilotModel = model
        draft.team.copilotModelId = undefined
    }
    const updated = patchAgent(source, value)
    draft.nodes[draft.nodes.indexOf(source)] = updated
    if (primary) draft.team.agent = patchAgent({ ...source, entity: draft.team.agent }, value).entity
}

export function removeAgent(draft: TXpertTeamDraft, node: NodeOf<'agent'>) {
    const key = node.key
    const name = agentUniqueName(node.entity)
    const config = draft.team.agentConfig
    if (draft.team.agent?.key === key || config?.mute?.some((path) => path.length > 1 && path.includes(key)))
        rejectGraph()
    for (const c of draft.connections) {
        if (c.from.split('/')[0] !== key && c.to.split('/')[0] !== key) continue
        if (c.readonly || !(c.type === 'agent' || c.type === 'edge')) rejectGraph()
        const a = editableAgent(draft, c.from),
            b = editableAgent(draft, c.to)
        if ((a.parentId || '') !== (b.parentId || '')) rejectGraph()
    }
    draft.connections = draft.connections.filter((c) => c.from !== key && c.to !== key)
    draft.nodes = draft.nodes.filter((n) => n !== node)
    if (config) {
        if (config.interruptBefore) config.interruptBefore = config.interruptBefore.filter((n) => n !== name)
        if (config.interruptAfter) config.interruptAfter = config.interruptAfter.filter((n) => n !== name)
        if (config.endNodes) config.endNodes = config.endNodes.filter((n) => n !== name)
        if (config.mute) config.mute = config.mute.filter((path) => !isEqual(path, [key]))
    }
}
