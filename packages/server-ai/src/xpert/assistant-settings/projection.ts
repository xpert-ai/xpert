import {
    DEFAULT_XPERT_AGENT_RECURSION_LIMIT,
    XpertWorkbenchInitialLayoutEnum,
    toXpertOpenerAction,
    normalizeMiddlewareNodes,
    type IconDefinition,
    type TAvatar,
    type TXpertTeamDraft
} from '@xpert-ai/contracts'
import { BadRequestException } from '@nestjs/common'
import { t } from 'i18next'
import type { Xpert } from '../xpert.entity'
import { publicModel } from './public-model'
export { publicModel } from './public-model'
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

export function projectSettings(draft: TXpertTeamDraft) {
    const { team } = draft
    const main = draft.nodes?.find((node) => node.type === 'agent' && node.key === team.agent?.key)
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
            primary: publicModel(
                (main?.type === 'agent' ? main.entity.copilotModel : undefined) ??
                    team.agent?.copilotModel ??
                    team.copilotModel
            ),
            defaultModelRole: o?.modelSelection?.defaultModelRole,
            allowed: (o?.modelSelection?.allowedModels ?? []).map(publicModel)
        },
        conversation: {
            opener: {
                enabled: !!f?.opener?.enabled,
                message: f?.opener?.message ?? '',
                questions: (f?.opener?.questions ?? []).map((q) => {
                    const action = toXpertOpenerAction(q)
                    if ('url' in action)
                        return {
                            label: action.label ?? '',
                            url: action.url,
                            ...(action.prompt ? { prompt: action.prompt } : {})
                        }
                    if ('viewKey' in action) return { label: action.label ?? '', viewKey: action.viewKey }
                    return { label: action.label ?? '', prompt: action.prompt }
                })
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
