import {
  ModelFeature,
  WorkflowNodeTypeEnum,
  XpertTypeEnum,
  type IWFNMiddleware,
  type TXpertTeamDraft
} from '@xpert-ai/contracts'
import type { XpertTemplateContribution } from '@xpert-ai/plugin-sdk'
import { FEATURE, MAINTAINER, NAMESPACE, PLUGIN_NAME, PROVIDER } from './constants'
import { label, en, zh } from './locales'
import { leadPrompt } from './locales/instructions'
import { leadAvatar } from './template-avatars'

const engineeringMiddleware: IWFNMiddleware = {
  id: 'skill-engineering-tools',
  key: 'skill-engineering-tools',
  type: WorkflowNodeTypeEnum.MIDDLEWARE,
  provider: PROVIDER,
  required: true,
  options: {}
}

export const leadTemplate: XpertTemplateContribution = {
  key: 'skill-engineering-lead',
  title: label('leadTitle'),
  description: label('leadDescription'),
  type: XpertTypeEnum.Agent,
  icon: { type: 'image', value: leadAvatar.url, alt: en.leadTitle },
  avatar: leadAvatar,
  targetApps: ['xpert'],
  targetAppMeta: { xpert: { types: ['assistant'], capabilities: [FEATURE], requiredPlugins: [PLUGIN_NAME] } },
  manifest: { schemaVersion: 2, version: '1.0.1', execution: { modelFeatures: [ModelFeature.TOOL_CALL] } },
  startPrompts: [zh.leadCatalog, zh.leadTriage, zh.leadCandidate],
  dslContent: JSON.stringify({
    team: {
      name: en.leadTitle,
      title: zh.leadTitle,
      avatar: leadAvatar,
      type: XpertTypeEnum.Agent,
      version: '2',
      agent: { key: 'skill-engineering-lead' },
      options: { suggestedAppRoles: [{ pluginName: PLUGIN_NAME, appName: NAMESPACE, roleKey: MAINTAINER }] },
      agentConfig: { recursionLimit: 80 }
    },
    nodes: [
      {
        key: 'skill-engineering-lead',
        type: 'agent',
        position: { x: 240, y: 80 },
        entity: {
          key: 'skill-engineering-lead',
          title: zh.leadTitle,
          avatar: leadAvatar,
          options: { parallelToolCalls: false, middlewares: { order: ['skill-engineering-tools'] } },
          prompt: leadPrompt
        }
      },
      {
        key: 'skill-engineering-tools',
        type: 'workflow',
        position: { x: 240, y: 300 },
        entity: engineeringMiddleware
      }
    ],
    connections: [
      {
        key: 'lead/engineering',
        from: 'skill-engineering-lead',
        to: 'skill-engineering-tools',
        type: 'workflow',
        required: true
      }
    ]
  } satisfies TXpertTeamDraft)
}
