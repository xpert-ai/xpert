import { Injectable } from '@nestjs/common'
import { builtinIconDefinition } from '../../../shared/icons/builtin-icons'
import { ModelFeature, TXpertTeamDraft } from '@xpert-ai/contracts'
import {
    AssistantCapabilityApplyContext,
    AssistantCapabilityProvider,
    IAssistantCapabilityProvider,
    applyAssistantMiddleware,
    hasAssistantMiddleware
} from '@xpert-ai/plugin-sdk'
import { PROJECT_TASKS_MIDDLEWARE } from './constants'
import { PROJECT_MIDDLEWARE } from '../project/project.middleware'

const instructions = `Use Project Tasks to organize work in the current project: define goals, completion requirements, owners and dependencies before delegating. List authorized task runtimes before choosing an executor. Creating a task or changing its schedule does not start execution; explicitly dispatch it when appropriate. Runtime success is not task acceptance: inspect the current execution and deliverables, then explicitly accept the result or request rework with evidence. If a call's outcome is uncertain, inspect the task before requesting another attempt. When the user requests project work without an active project, call request_project_selection and wait for confirmation in the current conversation. Answer discussions and planning directly; never invent project context or bypass project permissions. Summarize task names, progress, results and next steps in user-facing replies; keep internal IDs and revisions in tool calls.`

@Injectable()
@AssistantCapabilityProvider(PROJECT_TASKS_MIDDLEWARE)
export class ProjectTasksCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = PROJECT_TASKS_MIDDLEWARE
    readonly icon = builtinIconDefinition('todo')
    readonly availableForBlankAssistant = true
    readonly supportsQuickCreation = true
    readonly templates = [{ templateId: 'xpert-bosi-desktop', required: false }]
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'Project tasks', zh_Hans: '项目任务' }
    readonly description = {
        en_US: 'Turn a discussion into tasks, delegate work and track progress.',
        zh_Hans: '把讨论拆成可分配的任务，跟踪每一项的进度。'
    }
    readonly guide = {
        category: 'project' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Split the release plan we discussed into three tasks due before Friday.',
                    zh_Hans: '把刚才讨论的发布计划拆成三项任务，排到周五前完成。'
                },
                result: {
                    en_US: 'Tuesday · Confirm scope\nWednesday · Run regression tests\nThursday · Prepare release notes',
                    zh_Hans: '周二 · 确认发布范围\n周三 · 完成回归测试\n周四 · 准备发布说明'
                }
            }
        ],
        usageNotes: {
            en_US: 'Tasks appear in the project’s Tasks tab. Choose or create a project in chat if needed. Delegation requires an authorized executor.',
            zh_Hans:
                '任务会出现在项目的「任务」页。需要时可在对话里选择或创建项目，委派任务需要有权使用对应的执行助手。'
        },
        relatedCapabilities: [
            {
                key: 'scheduler',
                hint: { en_US: 'Want an automatic progress check every week?', zh_Hans: '想每周自动检查进度？' }
            }
        ]
    }

    isEnabled(draft: TXpertTeamDraft) {
        return hasAssistantMiddleware(draft, PROJECT_TASKS_MIDDLEWARE)
    }

    async check() {
        return { available: true }
    }

    async apply({ draft }: AssistantCapabilityApplyContext) {
        applyAssistantMiddleware(draft, {
            provider: PROJECT_TASKS_MIDDLEWARE,
            key: 'Capability_ProjectTasks',
            title: 'Project Tasks',
            instructions
        })
        applyAssistantMiddleware(draft, {
            provider: PROJECT_MIDDLEWARE,
            key: 'Capability_Project',
            title: 'Projects',
            instructions: '',
            preserveToolConcurrency: true
        })
    }
}
