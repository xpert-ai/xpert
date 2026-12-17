import { Injectable } from '@nestjs/common'
import { ModelFeature, type TXpertTeamDraft } from '@xpert-ai/contracts'
import {
    AssistantCapabilityProvider,
    applyAssistantMiddleware,
    hasAssistantMiddleware,
    type AssistantCapabilityApplyContext,
    type IAssistantCapabilityProvider
} from '@xpert-ai/plugin-sdk'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
import { outboxDescription, outboxLabel } from './agent-outbox.middleware'
import { AGENT_OUTBOX } from './agent-outbox.schema'

@Injectable()
@AssistantCapabilityProvider(AGENT_OUTBOX)
export class AgentOutboxCapability implements IAssistantCapabilityProvider {
    readonly key = AGENT_OUTBOX
    readonly icon = builtinIconDefinition('outbox')
    readonly label = outboxLabel
    readonly description = outboxDescription
    readonly availableForBlankAssistant = true
    readonly supportsQuickCreation = true
    readonly templates = [{ templateId: 'xpert-bosi-desktop', required: false }]
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly guide = {
        category: 'conversation' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Review the delivery dates and notify me if any orders are late.',
                    zh_Hans: '检查交付日期，如果有逾期订单，给我发一条通知。'
                },
                result: {
                    en_US: 'Open the reminder to return to the conversation and review the late orders.',
                    zh_Hans: '点开逾期提醒，回到原会话查看订单明细。'
                }
            }
        ],
        usageNotes: {
            en_US: 'Personal reminders reach only you. Administrators configure senders and recipients for other types in Agent Outbox. Set your channels and quiet hours under Notifications.',
            zh_Hans:
                '个人提醒只发给本人。管理员在「Agent 发件箱」为其他类型指定触发人和收件人。每个人可在「通知投递设置」选择渠道和静默时段。'
        }
    }

    isEnabled(draft: TXpertTeamDraft) {
        return hasAssistantMiddleware(draft, this.key)
    }

    async check() {
        return { available: true }
    }

    async apply({ draft }: AssistantCapabilityApplyContext) {
        applyAssistantMiddleware(draft, {
            provider: this.key,
            key: 'Capability_AgentOutbox',
            title: 'Agent Outbox',
            instructions: '',
            preserveToolConcurrency: true
        })
    }
}
