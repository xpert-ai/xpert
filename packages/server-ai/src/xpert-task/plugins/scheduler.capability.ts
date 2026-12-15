import { Injectable } from '@nestjs/common'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
import { ModelFeature, type TXpertTeamDraft } from '@xpert-ai/contracts'
import {
    applyAssistantMiddleware,
    AssistantCapabilityProvider,
    hasAssistantMiddleware,
    type AssistantCapabilityApplyContext,
    type IAssistantCapabilityProvider
} from '@xpert-ai/plugin-sdk'

@Injectable()
@AssistantCapabilityProvider('scheduler')
export class SchedulerCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = 'scheduler'
    readonly icon = builtinIconDefinition('schedule')
    readonly availableForBlankAssistant = true
    readonly supportsQuickCreation = true
    readonly templates = [{ templateId: 'xpert-bosi-desktop', required: false }]
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'Scheduled tasks', zh_Hans: '计划任务' }
    readonly description = {
        en_US: 'Run checks on a schedule and notify you when something changes.',
        zh_Hans: '让助理按时重复检查，在有变化时通知你。'
    }
    readonly guide = {
        category: 'project' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Check release progress every Friday at 4 pm and let me know if anything falls behind.',
                    zh_Hans: '每周五下午四点检查发布进度，有延期再提醒我。'
                },
                result: {
                    en_US: 'Weekly check scheduled for Friday at 4 pm. Sample alert “Regression testing is two days overdue.”',
                    zh_Hans: '每周五 16:00 检查一次。发现延期时收到提醒「回归测试已逾期两天」。'
                }
            }
        ],
        usageNotes: {
            en_US: 'Checks can reuse an existing chat or start a new one. Checking project tasks also requires access to those tasks.',
            zh_Hans: '可在已有聊天中检查，也可每次新建聊天。检查项目任务还需要相应的能力和项目权限。'
        },
        relatedCapabilities: [
            {
                key: 'project-tasks',
                hint: { en_US: 'Only need a due date for each task?', zh_Hans: '只想给工作设置截止日期？' }
            }
        ]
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
            key: 'Capability_Scheduler',
            title: 'Scheduled tasks',
            instructions:
                'When ongoing work needs a later check, use create_scheduler. For recurring difference checks choose current_conversation, existing_conversation or new_chat according to the requested destination. Set intervalMinutes when the requested frequency differs from 30 minutes. Review existing tasks before creating another follow-up.'
        })
    }
}
