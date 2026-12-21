import { patchAgent, rejectGraph, simpleDelegation } from './orchestration/agent-operations'
import { isEqual } from 'lodash'
import { publicModel } from './public-model'
import { BadRequestException } from '@nestjs/common'
import { t } from 'i18next'
import type { IXpert, NodeOf, TCopilotModel, TXpertTeamDraft } from '@xpert-ai/contracts'

export const delegationAgents = (draft: TXpertTeamDraft) =>
    draft.nodes.filter((node): node is NodeOf<'agent'> => node.type === 'agent' && !node.entity.options?.hidden)

export function eligibleParents(draft: TXpertTeamDraft, key?: string) {
    const excluded = new Set(key ? [key] : [])
    let size = -1
    while (size !== excluded.size) {
        size = excluded.size
        for (const edge of draft.connections) {
            if (edge.type === 'agent' && excluded.has(edge.from)) excluded.add(edge.to)
        }
        for (const node of delegationAgents(draft)) {
            if (node.entity.leaderKey && excluded.has(node.entity.leaderKey)) excluded.add(node.key)
        }
    }
    return delegationAgents(draft).filter((node) => !excluded.has(node.key))
}

export function attachExternalExpert(draft: TXpertTeamDraft, expert: IXpert, parentKey: string): TXpertTeamDraft {
    const parent = delegationAgents(draft).find((node) => node.key === parentKey)
    if (
        !parent ||
        !expert.id ||
        !expert.version ||
        expert.id === draft.team.id ||
        (expert.name === draft.team.name && expert.workspaceId === draft.team.workspaceId) ||
        draft.nodes.some((node) => node.key === expert.id || (node.type === 'xpert' && node.entity.id === expert.id))
    ) {
        throw new BadRequestException(t('server-ai:AssistantSettingsInvalid'))
    }
    const position = {
        x: parent.position.x + 360,
        y: parent.position.y + 240 + draft.nodes.filter((node) => node.type === 'xpert').length * 180
    }
    const primary = expert.graph?.nodes.find((node) => node.key === expert.agent?.key)
    const node: NodeOf<'xpert'> = {
        type: 'xpert',
        key: expert.id,
        entity: structuredClone(expert),
        position,
        size: { width: 280, height: 210 },
        expanded: false,
        nodes: primary ? [{ ...structuredClone(primary), position: { x: position.x + 20, y: position.y + 40 } }] : []
    }
    return {
        ...draft,
        nodes: [...draft.nodes, node],
        connections: [
            ...draft.connections,
            { type: 'xpert', key: `${parentKey}/${node.key}`, from: parentKey, to: node.key, required: true }
        ]
    }
}

export function detachExternalExpert(draft: TXpertTeamDraft, key: string): TXpertTeamDraft {
    if (!draft.nodes.some((node) => node.type === 'xpert' && node.key === key)) return draft
    return {
        ...draft,
        team: {
            ...draft.team,
            agentConfig: {
                ...draft.team.agentConfig,
                mute: draft.team.agentConfig?.mute?.filter((path) => !path.includes(key))
            }
        },
        nodes: draft.nodes.filter((node) => node.key !== key),
        connections: draft.connections.filter((edge) => edge.from !== key && edge.to !== key)
    }
}

export interface SubAgentSettings {
    title: string
    description: string
    prompt: string
    parentKey: string
    disableMessageHistory: boolean
    required: boolean
    defaultModelRole?: import('@xpert-ai/contracts').LlmDefaultRole
    copilotModel: TCopilotModel | null
}

export function updateSubAgent(draft: TXpertTeamDraft, key: string, value: SubAgentSettings): TXpertTeamDraft {
    const existing = draft.nodes.find((n) => n.key === key)
    if (
        key === draft.team.agent?.key ||
        (existing && (existing.type !== 'agent' || existing.readonly || existing.entity.options?.hidden))
    )
        rejectGraph()
    const incoming = draft.connections.find((c) => c.type === 'agent' && c.to === key)
    const parent = eligibleParents(draft, key).find((n) => n.key === value.parentKey)
    if (
        !parent ||
        parent.readonly ||
        (existing && (!simpleDelegation(draft, key) || (existing.parentId || '') !== (parent.parentId || '')))
    )
        rejectGraph()
    if (draft.connections.some((c) => c !== incoming && c.from === parent.key && c.to === key)) rejectGraph()
    const source: NodeOf<'agent'> =
        existing?.type === 'agent'
            ? existing
            : {
                  type: 'agent',
                  key,
                  parentId: parent.parentId,
                  entity: { key, name: key },
                  position: {
                      x: parent.position.x + 320,
                      y: parent.position.y + 220 + delegationAgents(draft).length * 120
                  }
              }
    const sameModel =
        source.entity.options?.defaultModelRole === value.defaultModelRole &&
        isEqual(publicModel(source.entity.copilotModel), publicModel(value.copilotModel))
    const node = patchAgent(source, { ...value, copilotModel: existing && sameModel ? undefined : value.copilotModel })
    node.entity.leaderKey = parent.key
    const same = incoming?.from === parent.key
    const next: TXpertTeamDraft['connections'][number] = {
        ...incoming,
        type: 'agent',
        key: same ? incoming.key : parent.key + '/' + key,
        from: parent.key,
        to: key,
        required: value.required
    }
    return {
        ...draft,
        nodes: existing ? draft.nodes.map((n) => (n === existing ? node : n)) : [...draft.nodes, node],
        connections:
            same && !!incoming.required === value.required
                ? draft.connections
                : incoming
                  ? draft.connections.map((c) => (c === incoming ? next : c))
                  : [...draft.connections, next]
    }
}
