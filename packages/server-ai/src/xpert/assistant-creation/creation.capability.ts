import { Injectable } from '@nestjs/common'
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
    zh_Hans: '创建可独立对话的助手。在助理设置中配置编排模式和发布权限。'
}

/** Opt-in capability for persistent assistants. Applying it installs the middleware on the creator's draft. */
@Injectable()
@AssistantCapabilityProvider(CREATION)
export class CreationCapability implements IAssistantCapabilityProvider {
    readonly key = CREATION
    readonly availableForBlankAssistant = true
    readonly supportsQuickCreation = true
    readonly templates = [{ templateId: 'xpert-bosi-desktop', required: false }]
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = label
    readonly description = description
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
