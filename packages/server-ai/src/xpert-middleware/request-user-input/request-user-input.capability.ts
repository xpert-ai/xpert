import { BadRequestException, Injectable } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { ModelFeature, WorkflowNodeTypeEnum, type IWFNMiddleware, type TXpertTeamDraft } from '@xpert-ai/contracts'
import {
    AssistantCapabilityProvider,
    applyAssistantMiddleware,
    hasAssistantMiddleware,
    type AssistantCapabilityApplyContext,
    type AssistantCapabilityContext,
    type IAssistantCapabilityProvider
} from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
import { EventNameXpertValidate, type XpertDraftValidateEvent } from '../../xpert/shared/types'
import { REQUEST_USER_INPUT_MIDDLEWARE_NAME } from './constants'

@Injectable()
@AssistantCapabilityProvider('request-user-input')
export class RequestUserInputCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = 'request-user-input'
    readonly icon = builtinIconDefinition('question')
    readonly supportsQuickCreation = true
    readonly availableForBlankAssistant = true
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'Ask for user input', zh_Hans: '向用户提问' }
    readonly description = {
        en_US: 'Pause to ask for missing information and wait for your reply before continuing.',
        zh_Hans: '缺少关键信息时，先停下来问你，等你回答再继续。'
    }
    readonly guide = {
        category: 'conversation' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Draft an announcement for our new release.',
                    zh_Hans: '帮我起草一份新版本上线通知。'
                },
                result: {
                    en_US: 'The assistant asks “Is this for colleagues or customers?” and waits for your choice before drafting.',
                    zh_Hans: '助理先问「通知发给内部同事，还是所有客户？」等你选好受众再起草正文。'
                }
            }
        ],
        usageNotes: {
            en_US: 'The primary assistant can ask during a task. When it does, the task waits for your reply.',
            zh_Hans: '执行过程中，主助理可以就需要你决定的事项提问。任务会等待你的答复。'
        }
    }
    isEnabled(draft: TXpertTeamDraft) {
        return hasAssistantMiddleware(draft, REQUEST_USER_INPUT_MIDDLEWARE_NAME)
    }
    async check({ draft }: AssistantCapabilityContext) {
        const agent = draft.nodes.find((node) => node.type === 'agent' && node.key === draft.team.agent?.key)
        if (agent?.type !== 'agent') throw new BadRequestException(t('server-ai:Error.TemplateCapabilityDraftInvalid'))
        const options = agent.entity.options
        const available = !options?.hidden && !options?.structuredOutputMethod
        return { available, reason: available ? undefined : t('server-ai:UserInput.UnsupportedAgent') }
    }
    async apply(context: AssistantCapabilityApplyContext) {
        const availability = await this.check(context)
        if (!availability.available) throw new BadRequestException(availability.reason)
        const { draft } = context
        applyAssistantMiddleware(draft, {
            provider: REQUEST_USER_INPUT_MIDDLEWARE_NAME,
            key: 'Capability_RequestUserInput',
            title: 'Ask for user input',
            instructions: ''
        })
    }

    @OnEvent(EventNameXpertValidate, { suppressErrors: false })
    validateDraft({ draft }: XpertDraftValidateEvent) {
        const middlewareKeys = new Set(
            draft.nodes
                .filter(
                    (node) =>
                        node.type === 'workflow' &&
                        node.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE &&
                        (node.entity as IWFNMiddleware).provider === REQUEST_USER_INPUT_MIDDLEWARE_NAME
                )
                .map(({ key }) => key)
        )
        for (const connection of draft.connections) {
            if (connection.type !== 'workflow' || !middlewareKeys.has(connection.to.split('/')[0])) continue
            const node = draft.nodes.find((node) => node.type === 'agent' && node.key === connection.from)
            if (
                node?.type !== 'agent' ||
                node.key !== draft.team.agent?.key ||
                node.entity.options?.hidden ||
                node.entity.options?.structuredOutputMethod
            ) {
                throw new BadRequestException(t('server-ai:UserInput.UnsupportedAgent'))
            }
        }
        return []
    }
}
