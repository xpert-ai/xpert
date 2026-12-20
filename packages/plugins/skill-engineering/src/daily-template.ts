import { ModelFeature, XpertTypeEnum, type TXpertTeamDraft } from '@xpert-ai/contracts'
import type { XpertTemplateContribution } from '@xpert-ai/plugin-sdk'
import { FEEDBACK_FEATURE, PLUGIN_NAME } from './constants'
import { label, en, zh } from './locales'
import { dailyPrompt } from './locales/instructions'
import { dailyAvatar } from './template-avatars'

/** The host composes tools and sandbox selection through the same capability as a manually created Assistant. */
export const dailyTemplate: XpertTemplateContribution = {
  key: 'skill-assisted-work',
  title: label('dailyTitle'),
  description: label('dailyDescription'),
  type: XpertTypeEnum.Agent,
  icon: { type: 'image', value: dailyAvatar.url, alt: en.dailyTitle },
  avatar: dailyAvatar,
  targetApps: ['xpert'],
  targetAppMeta: { xpert: { types: ['assistant'], capabilities: [FEEDBACK_FEATURE], requiredPlugins: [PLUGIN_NAME] } },
  manifest: { schemaVersion: 2, version: '1.0.1', execution: { modelFeatures: [ModelFeature.TOOL_CALL] } },
  capabilities: [{ key: 'skill-usage-feedback', required: true }],
  startPrompts: [zh.dailySkills, zh.dailyExecute, zh.dailyFeedback],
  dslContent: JSON.stringify({
    team: {
      name: en.dailyTitle,
      title: zh.dailyTitle,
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
          title: zh.dailyTitle,
          avatar: dailyAvatar,
          prompt: dailyPrompt
        }
      }
    ],
    connections: []
  } satisfies TXpertTeamDraft)
}
