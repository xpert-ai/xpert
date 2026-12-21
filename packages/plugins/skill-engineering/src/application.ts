import type { PluginMarketplaceContribution } from '@xpert-ai/contracts'
import { FEATURE, ICON, MAINTAINER, NAMESPACE, PROVIDER, VIEW_KEY } from './constants'
import { label } from './locales'
import { leadTemplate } from './template'
import { dailyTemplate } from './daily-template'

const maintenanceView = PROVIDER + '__' + VIEW_KEY

/** Setup and repair use the host App lifecycle; skill registration and Project adoption remain explicit domain actions. */
export const skillEngineeringApplication = {
  type: 'app',
  name: NAMESPACE,
  displayName: label('appTitle'),
  description: label('appDescription'),
  icon: ICON,
  appRoles: [
    {
      key: MAINTAINER,
      title: label('maintainerTitle'),
      requiredFeatures: [FEATURE],
      access: {
        tools: [
          'skill_engineering_catalog',
          'skill_engineering_get',
          'skill_engineering_read_file',
          'skill_engineering_requests',
          'skill_engineering_triage',
          'skill_engineering_author',
          'skill_engineering_submit',
          'skill_engineering_start_delivery'
        ].map((toolName) => ({ provider: PROVIDER, toolName, operations: ['call'], projection: 'maintenance.v1' })),
        views: [
          {
            viewKey: maintenanceView,
            pages: [
              {
                pageKey: VIEW_KEY,
                projection: 'maintenance.v1',
                actions: ['feedback', 'triage', 'choice', 'verify', 'register', 'freeze-evaluation'].map(
                  (actionKey) => ({
                    actionKey,
                    operations: ['call']
                  })
                )
              }
            ]
          }
        ],
        landing: { viewKey: maintenanceView, pageKey: VIEW_KEY }
      }
    }
  ],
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
          title: label('dailyAssistantTitle')
        }
      ]
    },
    workspace: { mode: 'dedicated', name: label('workspaceTitle'), sharing: 'private' },
    modelRequirements: { primary: true },
    entry: { type: 'assistant-chat' },
    presentation: {
      screenshots: ['./assets/skill-engineering-cover.svg'],
      tagline: label('appTagline'),
      longDescription: label('appLongDescription'),
      features: [
        {
          key: 'triage',
          title: label('triageTitle'),
          description: label('triageDescription')
        },
        {
          key: 'delivery',
          title: label('deliveryTitle'),
          description: label('deliveryDescription')
        }
      ],
      useCases: [label('repairExample'), label('enhancementExample')],
      dataScope: label('dataScope'),
      initializationSummary: label('initializationSummary'),
      initializationSteps: [label('confirmRoleStep'), label('publishStep'), label('configureStep')]
    }
  },
  projectTypes: [{ key: NAMESPACE, title: label('projectTitle'), binding: { kind: 'project' } }]
} satisfies PluginMarketplaceContribution
