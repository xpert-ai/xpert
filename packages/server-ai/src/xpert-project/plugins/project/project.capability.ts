import { Injectable } from '@nestjs/common'
import { builtinIconDefinition } from '../../../shared/icons/builtin-icons'
import { ModelFeature, type TXpertTeamDraft } from '@xpert-ai/contracts'
import {
    AssistantCapabilityProvider,
    applyAssistantMiddleware,
    hasAssistantMiddleware,
    type AssistantCapabilityApplyContext,
    type IAssistantCapabilityProvider
} from '@xpert-ai/plugin-sdk'
import { PROJECT_MIDDLEWARE } from './project.middleware'

export const PROJECT_CAPABILITY = 'project-management'

@Injectable()
@AssistantCapabilityProvider(PROJECT_CAPABILITY)
export class ProjectCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = PROJECT_CAPABILITY
    readonly icon = builtinIconDefinition('project')
    readonly availableForBlankAssistant = true
    readonly supportsQuickCreation = true
    readonly templates = [{ templateId: 'xpert-bosi-desktop', required: false }]
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'Project management', zh_Hans: '项目管理' }
    readonly description = {
        en_US: 'Create or choose a project to keep related conversations together.',
        zh_Hans: '新建或选择项目，把相关对话归到一起。'
    }
    readonly guide = {
        category: 'project' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Create a Spring Release project and move this conversation there.',
                    zh_Hans: '新建一个「春季发布」项目，把这段讨论移进去。'
                },
                result: {
                    en_US: 'Find this discussion in Conversations under Spring Release.',
                    zh_Hans: '已创建「春季发布」。在项目的「对话」里可以找到这次讨论。'
                }
            }
        ],
        usageNotes: {
            en_US: 'Creating a project requires permission. Moving a conversation does not automatically create tasks.',
            zh_Hans: '创建项目需要相应权限。移动对话不会自动生成任务。'
        },
        relatedCapabilities: [
            {
                key: 'project-tasks',
                hint: { en_US: 'Want to turn the discussion into action items?', zh_Hans: '想把讨论拆成待办？' }
            }
        ]
    }

    isEnabled(draft: TXpertTeamDraft) {
        return hasAssistantMiddleware(draft, PROJECT_MIDDLEWARE)
    }

    async check() {
        return { available: true }
    }

    async apply({ draft }: AssistantCapabilityApplyContext) {
        applyAssistantMiddleware(draft, {
            provider: PROJECT_MIDDLEWARE,
            key: 'Capability_Project',
            title: 'Projects',
            instructions: '',
            preserveToolConcurrency: true
        })
    }
}
