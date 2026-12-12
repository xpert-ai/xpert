import {
    DEFAULT_XPERT_AGENT_RECURSION_LIMIT,
    XpertWorkbenchInitialLayoutEnum,
    toXpertOpenerPrompt,
    normalizeMiddlewareNodes,
    type IconDefinition,
    type TAvatar,
    type TCopilotModel,
    type TXpertTeamDraft
} from '@xpert-ai/contracts'
import { BadRequestException } from '@nestjs/common'
import { t } from 'i18next'
import type { Xpert } from '../xpert.entity'
import { isFileMemoryEnabled } from './settings-middleware.utils'

export function editableDraft(xpert: Xpert): TXpertTeamDraft {
    const { draft, graph, agents, ...team } = xpert
    const source = draft ?? graph
    if (!source?.nodes || !source.connections)
        throw new BadRequestException(t('server-ai:Error.TemplateCapabilityDraftInvalid'))
    return structuredClone({
        ...draft,
        team: {
            ...team,
            ...draft?.team,
            id: xpert.id,
            workspaceId: xpert.workspaceId,
            agent: draft?.team?.agent ?? xpert.agent
        },
        nodes: normalizeMiddlewareNodes(source.nodes),
        connections: source.connections
    })
}

export function publicIcon(icon?: IconDefinition) {
    if (!icon?.value || typeof icon.value !== 'string') return undefined
    const { type, value, color } = icon
    return { type, value, color }
}

export function publicAgentAvatar(avatar?: TAvatar) {
    if (!avatar) return undefined
    const { url, background, emoji } = avatar
    return { url, background, emoji: emoji && { id: emoji.id, unified: emoji.unified } }
}

export function publicModel(value?: TCopilotModel) {
    if (!value) return null
    const { copilotId, referencedId, modelType, model, options } = value
    return {
        copilotId: copilotId ?? undefined,
        referencedId: referencedId ?? undefined,
        modelType: modelType ?? undefined,
        model: model ?? undefined,
        options: options ?? undefined
    }
}

export function projectSettings(draft: TXpertTeamDraft) {
    const { team } = draft
    const f = team.features
    const o = team.options
    const s = team.summarize
    return {
        general: {
            title: team.title ?? '',
            description: team.description ?? '',
            avatar: team.avatar ?? null,
            tags: (team.tags ?? []).map(({ id, name }) => ({ id, name }))
        },
        models: {
            primary: publicModel(team.copilotModel),
            allowed: (o?.modelSelection?.allowedModels ?? []).map(publicModel)
        },
        conversation: {
            opener: {
                enabled: !!f?.opener?.enabled,
                message: f?.opener?.message ?? '',
                questions: (f?.opener?.questions ?? []).map((q) => ({
                    label: typeof q === 'string' ? '' : (q.label ?? ''),
                    prompt: toXpertOpenerPrompt(q).prompt
                }))
            },
            frequentQuestions: !!f?.frequentQuestions?.enabled,
            suggestion: { enabled: !!f?.suggestion?.enabled, prompt: f?.suggestion?.prompt ?? '' },
            title: { enabled: !!f?.title?.enabled, instruction: f?.title?.instruction ?? '' }
        },
        workbench: {
            initialLayout: o?.workbench?.initialLayout ?? XpertWorkbenchInitialLayoutEnum.ChatkitMaximized,
            defaultViewKey: o?.workbench?.defaultViewKey ?? null,
            messagePresentation: o?.messagePresentation?.mode ?? null
        },
        files: {
            enabled: !!f?.attachment?.enabled,
            maxNum: f?.attachment?.maxNum ?? 3,
            fileTypes: f?.attachment?.fileTypes ?? []
        },
        speech: {
            ttsEnabled: !!f?.textToSpeech?.enabled,
            ttsModel: publicModel(f?.textToSpeech?.copilotModel),
            sttEnabled: !!f?.speechToText?.enabled,
            sttModel: publicModel(f?.speechToText?.copilotModel)
        },
        memory: {
            enabled: isFileMemoryEnabled(draft),
            summary: {
                enabled: !!s?.enabled,
                maxMessages: s?.maxMessages ?? 100,
                retainMessages: s?.retainMessages ?? 90,
                prompt: s?.prompt ?? ''
            }
        },
        runtime: { recursionLimit: team.agentConfig?.recursionLimit ?? DEFAULT_XPERT_AGENT_RECURSION_LIMIT }
    }
}
