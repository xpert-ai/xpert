import { BadRequestException, Injectable } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { ModelFeature, type TXpertTeamDraft } from '@xpert-ai/contracts'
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
import { checkVisiblePrimaryAgent, validatePrimaryAgentConnections } from '../interactive-agent'
import { PLAN_MODE_CAPABILITY, PLAN_MODE_MIDDLEWARE } from './constants'

@Injectable()
@AssistantCapabilityProvider(PLAN_MODE_CAPABILITY)
export class PlanModeCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = PLAN_MODE_CAPABILITY
    readonly icon = builtinIconDefinition('tasks')
    readonly supportsQuickCreation = true
    readonly availableForBlankAssistant = true
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'Plan mode', zh_Hans: '计划模式' }
    readonly description = {
        en_US: 'Propose a plan for review before carrying out the task. Approval does not grant additional permissions.',
        zh_Hans: '先制定计划供你确认，再按原有权限继续完成任务。'
    }
    readonly guide = {
        category: 'conversation' as const,
        examples: [
            {
                prompt: { en_US: 'Plan how to reorganize the handbook.', zh_Hans: '先拟一份整理员工手册的计划。' },
                result: {
                    en_US: 'Review the proposed plan and approve or reject it.',
                    zh_Hans: '查看计划，选择批准或拒绝。'
                }
            }
        ],
        usageNotes: {
            en_US: 'Select Plan mode when sending a message. Clarification is optional and separate from approval.',
            zh_Hans: '发消息时选择计划模式。回答澄清问题不会批准计划。'
        }
    }
    isEnabled(draft: TXpertTeamDraft) {
        return hasAssistantMiddleware(draft, PLAN_MODE_MIDDLEWARE)
    }
    async check({ draft }: AssistantCapabilityContext) {
        return checkVisiblePrimaryAgent(draft, t('server-ai:PlanMode.UnsupportedAgent'))
    }
    async apply(context: AssistantCapabilityApplyContext) {
        const availability = await this.check(context)
        if (!availability.available) throw new BadRequestException(availability.reason)
        const { draft } = context
        applyAssistantMiddleware(draft, {
            provider: PLAN_MODE_MIDDLEWARE,
            key: 'Capability_PlanMode',
            title: 'Plan mode',
            instructions: ''
        })
    }

    @OnEvent(EventNameXpertValidate, { suppressErrors: false })
    validateDraft({ draft }: XpertDraftValidateEvent) {
        return validatePrimaryAgentConnections(draft, PLAN_MODE_MIDDLEWARE, t('server-ai:PlanMode.UnsupportedAgent'))
    }
}
