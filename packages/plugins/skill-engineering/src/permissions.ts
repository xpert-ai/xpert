import {
  SkillEngineeringManagementRuntimeCapability,
  SkillEngineeringRuntimeCapability,
  ViewMiddlewareRuntimeCapability,
  type Permissions
} from '@xpert-ai/plugin-sdk'

export const permissions = [
  { type: 'runtime', capability: ViewMiddlewareRuntimeCapability.id, operations: ['resolve'] },
  {
    type: 'runtime',
    capability: SkillEngineeringRuntimeCapability.id,
    operations: [
      'mine',
      'recentReads',
      'verificationExecutions',
      'catalog',
      'get',
      'requests',
      'feedback',
      'choose',
      'verify',
      'triage'
    ]
  },
  {
    type: 'runtime',
    capability: SkillEngineeringManagementRuntimeCapability.id,
    operations: ['registrationOptions', 'register', 'freezeEvaluation']
  }
] satisfies Permissions
