import { ModelFeature, XpertTypeEnum, type TXpertTeamDraft } from '@xpert-ai/contracts'
import type { XpertTemplateContribution } from '@xpert-ai/plugin-sdk'
import { FEEDBACK_FEATURE, PLUGIN_NAME, label } from './constants'
import { dailyAvatar } from './template-avatars'

/** The host composes tools and sandbox selection through the same capability as a manually created Assistant. */
export const dailyTemplate: XpertTemplateContribution = {
  key: 'skill-assisted-work',
  title: label('Skill-assisted work', '技能工作助手'),
  description: label(
    'Use Project skills, inspect actual results and share authorized improvement feedback.',
    '使用当前项目的技能完成工作，检查实际结果，并提交获准分享的改进反馈。'
  ),
  type: XpertTypeEnum.Agent,
  icon: { type: 'image', value: dailyAvatar.url, alt: 'Skill-assisted work' },
  avatar: dailyAvatar,
  targetApps: ['xpert'],
  targetAppMeta: { xpert: { types: ['assistant'], capabilities: [FEEDBACK_FEATURE], requiredPlugins: [PLUGIN_NAME] } },
  manifest: { schemaVersion: 2, version: '1.0.1', execution: { modelFeatures: [ModelFeature.TOOL_CALL] } },
  capabilities: [{ key: 'skill-usage-feedback', required: true }],
  startPrompts: [
    '查看当前项目可用的技能',
    '使用项目技能处理我提供的数据，并展示实际执行结果',
    '查看我的技能改进反馈与可用更新'
  ],
  dslContent: JSON.stringify({
    team: {
      name: 'Skill-assisted work',
      title: '技能工作助手',
      avatar: dailyAvatar,
      type: XpertTypeEnum.Agent,
      version: '2',
      agent: { key: 'skill-assisted-work' },
      agentConfig: { recursionLimit: 80 }
    },
    nodes: [
      {
        key: 'skill-assisted-work',
        type: 'agent',
        position: { x: 240, y: 80 },
        entity: {
          key: 'skill-assisted-work',
          title: '技能工作助手',
          avatar: dailyAvatar,
          prompt: `Help the user complete daily tasks with skills enabled in the current Project.
Use the platform-provided skill usage and feedback capability. Keep explanations consistent with actual tool output and report missing inputs or capabilities clearly.
Use the user's language. Preserve the business Project context; this Assistant does not create engineering resources, change Project types or grant maintenance permissions.`
        }
      }
    ],
    connections: []
  } satisfies TXpertTeamDraft)
}
