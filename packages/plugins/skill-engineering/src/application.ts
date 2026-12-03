import type { PluginMarketplaceContribution } from '@xpert-ai/contracts'
import { ICON, NAMESPACE, label } from './constants'
import { leadTemplate } from './template'
import { dailyTemplate } from './daily-template'

/** Setup and repair use the host App lifecycle; skill registration and Project adoption remain explicit domain actions. */
export const skillEngineeringApplication = {
  type: 'app',
  name: NAMESPACE,
  displayName: label('Skill Engineering', '技能工程'),
  description: label(
    'Turn shared skill feedback into governed improvements.',
    '将技能使用反馈转化为可评测、可审核的改进。'
  ),
  icon: ICON,
  appConfig: {
    scope: 'organization',
    assistantTemplateKey: leadTemplate.key,
    assistantSuite: {
      version: '1.0.0',
      coordinatorAgentKey: 'skill-engineering-lead',
      coordinatorRoleKeys: [],
      roles: [],
      standaloneAssistants: [
        {
          key: 'daily',
          templateKey: dailyTemplate.key,
          primaryAgentKey: 'skill-assisted-work',
          title: label('Skill-assisted Work', '技能工作助手')
        }
      ]
    },
    workspace: { mode: 'dedicated', name: label('Skill engineering', '技能工程'), sharing: 'private' },
    modelRequirements: { primary: true },
    entry: { type: 'assistant-chat' },
    presentation: {
      screenshots: ['./assets/skill-engineering-cover.svg'],
      tagline: label('From observed problems to verified skill updates', '从实际问题到可验证的技能更新'),
      longDescription: label(
        'A maintenance Assistant coordinates feedback triage, Git candidates and independent evaluation within your authorized skills and Projects.',
        '维护 Assistant 在你获授权的技能与项目中分诊反馈、准备 Git 候选变更并跟踪独立评测。'
      ),
      features: [
        {
          key: 'triage',
          title: label('Evidence-based triage', '依据执行证据分诊'),
          description: label('Inspect shared feedback and exact skill files.', '核对已分享的反馈与准确的技能文件。')
        },
        {
          key: 'delivery',
          title: label('Governed delivery', '受管交付流程'),
          description: label(
            'Prepare candidates and track evaluation; human review and release remain explicit.',
            '准备候选并跟踪评测，审核与发布由负责人明确操作。'
          )
        }
      ],
      useCases: [
        label('Repair a script defect reported by a skill user.', '修复技能用户反馈的脚本缺陷。'),
        label(
          'Prepare a bounded skill enhancement for independent evaluation.',
          '为明确的技能增强需求准备候选并进行独立评测。'
        )
      ],
      dataScope: label(
        'Setup creates a private Workspace, a maintenance Assistant and a separate daily work Assistant. App updates maintain both; existing skill, repository and Project permissions still apply. Only explicitly shared feedback is available.',
        '初始化创建私有工作空间、技能工程负责人和独立的技能工作助手，应用更新统一维护两者。仍遵循既有技能、仓库及项目权限，仅处理明确分享的反馈。'
      ),
      initializationSummary: label(
        'Create both Assistants, then configure the skills and delivery participants you need.',
        '创建技能维护与日常使用两个助手，再配置所需技能与交付参与者。'
      ),
      initializationSteps: [
        label('Check the primary model and required plugin tools.', '检查主模型与所需插件工具。'),
        label(
          'Create or repair the private Workspace and publish both Assistants.',
          '创建或修复私有工作空间，并发布两个 Assistant。'
        ),
        label(
          'Open the Assistant; register skills and configure repositories and participants through their management flows.',
          '打开 Assistant；通过相应管理流程登记技能、配置仓库与参与者。'
        )
      ]
    }
  },
  projectTypes: [
    { key: NAMESPACE, title: label('Skill engineering project', '技能工程项目'), binding: { kind: 'project' } }
  ]
} satisfies PluginMarketplaceContribution
