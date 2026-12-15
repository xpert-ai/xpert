import {
    AiModelTypeEnum,
    ModelFeature,
    RealtimeModelOption,
    TXpertTeamDraft,
    resolveI18nText
} from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
import { QueryBus } from '@nestjs/cqrs'
import { AssistantCapabilityProvider, IAssistantCapabilityProvider, RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { FindCopilotModelsQuery } from '../../copilot/queries'
import { CopilotWithProviderDto } from '../../copilot/dto'
import { modelSelectionMetadata } from '../../copilot-model/model-selection-metadata'

@Injectable()
export class RealtimeModelCatalog {
    constructor(private readonly queries: QueryBus) {}

    async list(): Promise<RealtimeModelOption[]> {
        const copilots = await this.queries.execute<FindCopilotModelsQuery, CopilotWithProviderDto[]>(
            new FindCopilotModelsQuery(AiModelTypeEnum.REALTIME)
        )
        return copilots.flatMap((copilot) =>
            copilot.providerWithModels.models.flatMap((model) => {
                if (
                    !model.realtime?.voices.length ||
                    !model.realtime.voices.some((v) => v.id === model.realtime.defaultVoice)
                )
                    return []
                return [
                    {
                        ...model.realtime,
                        ...modelSelectionMetadata(copilot, model, RequestContext.getLanguageCode()),
                        id: `${copilot.id}/${encodeURIComponent(model.model)}`,
                        label: `${resolveI18nText(copilot.providerWithModels.label, RequestContext.getLanguageCode()) || copilot.providerWithModels.provider} / ${resolveI18nText(model.label, RequestContext.getLanguageCode()) || model.model}`,
                        copilotModel: { copilotId: copilot.id, model: model.model, modelType: AiModelTypeEnum.REALTIME }
                    }
                ]
            })
        )
    }
}

@Injectable()
@AssistantCapabilityProvider('realtime-voice')
export class RealtimeVoiceCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = 'realtime-voice'
    readonly icon = builtinIconDefinition('voice')
    readonly availableForBlankAssistant = true
    readonly templates = [{ templateId: 'xpert-bosi-desktop', required: false }]
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'Realtime voice calls', zh_Hans: '实时语音通话' }
    readonly description = {
        en_US: 'Talk to Bosi in real time to give instructions and add details as you go.',
        zh_Hans: '和 Bosi 实时通话，边说边补充需求、交办任务。'
    }
    readonly guide = {
        category: 'conversation' as const,
        examples: [
            {
                prompt: {
                    en_US: 'I’ll talk through today’s progress. Turn it into a daily report when I finish.',
                    zh_Hans: '我口述一下今天的进展，等我说完帮我整理成日报。'
                },
                result: {
                    en_US: 'The assistant organizes your update into completed work, open issues and plans for tomorrow.',
                    zh_Hans: '通话中可以随时补充内容。说完后，助理按已完成、待解决和明日计划整理日报。'
                }
            }
        ],
        usageNotes: {
            en_US: 'Choose a supported realtime model and voice. Allow microphone access when you call.',
            zh_Hans: '需配置可用的实时语音模型和音色，通话时还需要麦克风权限。'
        }
    }
    constructor(private readonly catalog: RealtimeModelCatalog) {}
    isEnabled(draft: TXpertTeamDraft) {
        return draft.team.features?.realtimeVoice?.enabled === true
    }
    async check() {
        const available = (await this.catalog.list()).length > 0
        return { available, reason: available ? undefined : t('server-ai:Error.RealtimeModelRequired') }
    }
    async apply({ draft }: { draft: TXpertTeamDraft }) {
        draft.team.features = { ...draft.team.features, realtimeVoice: { enabled: true } }
    }
}
