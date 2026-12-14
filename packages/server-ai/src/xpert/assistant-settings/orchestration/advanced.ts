import {
    agentUniqueName,
    letterStartSUID,
    normalizeXpertAgentConfig,
    XpertParameterTypeEnum,
    type IXpertAgent,
    type NodeOf,
    type TXpertParameter,
    type TXpertTeamDraft
} from '@xpert-ai/contracts'
import { isEqual } from 'lodash'
import { publicModel } from '../public-model'
import type { AdvancedPatch } from '../settings.schema'
import { rejectGraph } from './agent-operations'

export function projectAdvanced(agent: IXpertAgent) {
    const opts = agent.options
    const attachment = opts?.attachment ?? opts?.vision
    return {
        retry: { enabled: !!opts?.retry?.enabled, stopAfterAttempt: opts?.retry?.stopAfterAttempt ?? 3 },
        fallback: { enabled: !!opts?.fallback?.enabled, copilotModel: publicModel(opts?.fallback?.copilotModel) },
        attachment: {
            enabled: !!attachment?.enabled,
            variable: attachment?.variable || 'human.files',
            resolution: attachment?.resolution ?? 'high'
        },
        promptTemplates: (agent.promptTemplates ?? []).map(({ role, text }, original) => ({
            original,
            role,
            text: text ?? ''
        })),
        // Keep defaults (including secrets), nested schemas and translated descriptions server-side.
        parameters: (agent.parameters ?? []).map((p, original) => ({
            original,
            name: p.name,
            type: p.type,
            optional: !!p.optional,
            description: typeof p.description === 'string' ? p.description : p.description ? null : '',
            options: p.type === XpertParameterTypeEnum.SELECT ? p.options : undefined
        }))
    }
}
function previous<T>(list: T[] | undefined, index: number | undefined, used: Set<number>) {
    if (index === undefined) return
    if (used.has(index) || !list?.[index]) rejectGraph()
    used.add(index)
    return list[index]
}

function updateConfig(draft: TXpertTeamDraft, agent: IXpertAgent, change: AdvancedPatch) {
    if (change.mute === undefined && change.sensitive === undefined && change.end === undefined) return
    const name = agentUniqueName(agent)
    const config: TXpertTeamDraft['team']['agentConfig'] = draft.team.agentConfig ?? normalizeXpertAgentConfig()
    for (const [field, flag] of [
        ['interruptBefore', change.sensitive],
        ['endNodes', change.end]
    ] as const) {
        if (flag === undefined) continue
        const items = new Set(config[field])
        if (flag) items.add(name)
        else items.delete(name)
        config[field] = [...items]
    }
    if (change.mute !== undefined) {
        config.mute = (config.mute ?? []).filter((p) => p.length !== 1 || p[0] !== agent.key)
        if (change.mute) config.mute.push([agent.key])
    }
    draft.team.agentConfig = config
}

export function applyAdvanced(draft: TXpertTeamDraft, node: NodeOf<'agent'>, change: AdvancedPatch) {
    const agent = node.entity
    const extra: Partial<IXpertAgent> = {}
    if (change.parameters) {
        const used = new Set<number>()
        const names = new Set<string>()
        extra.parameters = change.parameters.map((p) => {
            if (names.has(p.name)) rejectGraph()
            names.add(p.name)
            const old = previous(agent.parameters, p.original, used)
            if (old && p.type !== old.type) rejectGraph()
            const next: TXpertParameter = { ...old, name: p.name, type: p.type, optional: p.optional }
            if (p.description !== null) next.description = p.description
            if (p.type === XpertParameterTypeEnum.SELECT) {
                if (!p.options?.length) rejectGraph()
                next.options = p.options
            }
            return next
        })
    }
    if (change.promptTemplates) {
        const used = new Set<number>()
        extra.promptTemplates = change.promptTemplates.map((p) => {
            const original = previous(agent.promptTemplates, p.original, used)
            return { ...original, id: original?.id ?? letterStartSUID('Prompt_'), role: p.role, text: p.text }
        })
    }
    const options: IXpertAgent['options'] = {}
    if (change.attachment)
        options.attachment = {
            ...agent.options?.attachment,
            enabled: change.attachment.enabled,
            variable: change.attachment.variable,
            resolution: change.attachment.resolution
        }
    if (change.retry)
        options.retry = {
            ...agent.options?.retry,
            enabled: change.retry.enabled,
            stopAfterAttempt: change.retry.stopAfterAttempt
        }
    if (change.fallback)
        options.fallback = {
            ...agent.options?.fallback,
            enabled: change.fallback.enabled,
            copilotModel: isEqual(
                publicModel(agent.options?.fallback?.copilotModel),
                publicModel(change.fallback.copilotModel)
            )
                ? agent.options?.fallback?.copilotModel
                : change.fallback.copilotModel
        }
    const merge = (source: IXpertAgent) => ({
        ...source,
        ...extra,
        ...(Object.keys(options).length ? { options: { ...source.options, ...options } } : {})
    })
    node.entity = merge(agent)
    if (draft.team.agent?.key === node.key) draft.team.agent = merge(draft.team.agent)
    updateConfig(draft, agent, change)
}
