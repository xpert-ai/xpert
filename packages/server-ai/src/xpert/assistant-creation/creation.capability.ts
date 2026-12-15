import { Injectable } from '@nestjs/common'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
import { ModelFeature, type TXpertTeamDraft } from '@xpert-ai/contracts'
import {
    AssistantCapabilityProvider,
    type AssistantCapabilityApplyContext,
    type IAssistantCapabilityProvider,
    applyAssistantMiddleware,
    hasAssistantMiddleware
} from '@xpert-ai/plugin-sdk'
import { CREATION } from './policy'

export const label = { en_US: 'Create assistants', zh_Hans: '创建助手' }
export const description = {
    en_US: 'Create a reusable assistant in a separate conversation. Configure authoring and publication in Assistant settings.',
    zh_Hans: '创建可独立对话的助手。在专家设置中配置编排模式和发布权限。'
}

/** Opt-in capability for persistent assistants. Applying it installs the middleware on the creator's draft. */
@Injectable()
@AssistantCapabilityProvider(CREATION)
export class CreationCapability implements IAssistantCapabilityProvider {
    readonly key = CREATION
    readonly icon = builtinIconDefinition('agent')
    readonly availableForBlankAssistant = true
    readonly supportsQuickCreation = true
    readonly templates = [{ templateId: 'xpert-bosi-desktop', required: false }]
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = label
    readonly description = description
    readonly guide = {
        category: 'resources' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Create a release assistant that turns change logs into release notes for customers.',
                    zh_Hans: '建一个「发布小助手」，专门把更新记录整理成面向客户的发布说明。'
                },
                result: {
                    en_US: 'A separate assistant is ready for future conversations about release notes.',
                    zh_Hans: '新助手「发布小助手」有独立的职责说明，之后可以单独与它对话。'
                }
            }
        ],
        usageNotes: {
            en_US: 'Check the authoring mode and publishing permissions in Assistant settings. Creating an assistant does not grant publishing rights.',
            zh_Hans: '可在专家设置里配置编排模式和发布权限。具备创建能力不会自动获得发布权限。'
        }
    }
    isEnabled(draft: TXpertTeamDraft) {
        return hasAssistantMiddleware(draft, CREATION)
    }
    async check() {
        return { available: true }
    }
    async apply({ draft }: AssistantCapabilityApplyContext) {
        applyAssistantMiddleware(draft, {
            provider: CREATION,
            key: 'Capability_AssistantCreation',
            title: 'Create assistants',
            instructions:
                'Use get_assistant_creation_options before creating a persistent assistant. Check existing assistants first. For one-off delegation use a temporary task. Do not create during planning or advice. Write only reusable instructions, never copy private examples, chat history or secrets. Report the exact receipt status and include the returned links. A draft is not ready to chat.'
        })
    }
}
