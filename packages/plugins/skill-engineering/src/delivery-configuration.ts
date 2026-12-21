import {
  SKILL_ENGINEERING_PROJECT_TYPE,
  skillPipelineRefs as refs,
  skillDeliveryStageSchema,
  projectPipelineConfigurationDeclarationSchema
} from '@xpert-ai/contracts'
import { zh } from './locales'

const stages = skillDeliveryStageSchema.options
const routed = new Set(['evaluation', 'review', 'adoption', 'verification'])
export const deliveryConfiguration = projectPipelineConfigurationDeclarationSchema.parse({
  schemaVersion: 1,
  template: {
    key: 'skill_engineering.delivery',
    version: '1.0.0',
    title: zh.observerPipelineTitle,
    executionAuthority: 'platform',
    projectTypes: [SKILL_ENGINEERING_PROJECT_TYPE],
    subjectResolverRef: refs.subject,
    topology: { source: 'definition' },
    hostRequirements: { protocol: 1, features: { 'pipeline.core': 1, 'pipeline.managed': 1 } },
    roles: [{ key: 'engineering', allowedKinds: ['service'] }],
    lanes: [{ key: 'engineering', roleKey: 'engineering', label: zh.engineeringLane, order: 0 }],
    stages: stages.map((key, order) => ({ key, label: zh[`stage.${key}`], order })),
    nodes: [
      ...stages.flatMap((key) => [
        {
          key,
          label: zh[`stage.${key}`],
          kind: 'external_wait',
          stageKey: key,
          laneKey: 'engineering',
          subscriptionRef: `skill_engineering.wait-${key}@1`,
          inputBindings: { delivery: { from: 'subject' } },
          outputPorts: { result: refs.schema }
        },
        ...(routed.has(key)
          ? [
              {
                key: `${key}-route`,
                kind: 'router',
                stageKey: key,
                policyRef: refs.route,
                inputBindings: { result: { from: 'node_output', nodeKey: key, port: 'result' } },
                outcomes: ['proceed', 'rework', 'deferred'],
                unmatched: 'block'
              }
            ]
          : [])
      ]),
      { key: 'delivered', kind: 'terminal', stageKey: 'verification', outcome: 'user_confirmed' },
      {
        key: 'rework',
        kind: 'terminal',
        stageKey: 'verification',
        outcome: 'rework',
        disposition: 'await_new_subject'
      },
      { key: 'deferred', kind: 'terminal', stageKey: 'adoption', outcome: 'deferred' }
    ],
    edges: stages.flatMap((key, index) => {
      const next = stages[index + 1] ?? 'delivered'
      return routed.has(key)
        ? [
            { from: key, to: `${key}-route` },
            { from: `${key}-route`, to: next, outcome: 'proceed' },
            { from: `${key}-route`, to: 'rework', outcome: 'rework' },
            { from: `${key}-route`, to: 'deferred', outcome: 'deferred' }
          ]
        : [{ from: key, to: next }]
    }),
    roundPolicy: {
      entryNodeKey: 'feedback',
      maxRounds: 10,
      onRework: 'await_new_subject_then_next_round',
      onLimit: 'attention',
      newVersionWhileActive: 'supersede_round',
      terminalOutcomes: ['user_confirmed', 'rework', 'deferred']
    },
    failurePolicy: { requiredNodeFailure: 'block_and_attention', unknownExecution: 'inspect_without_replay' },
    presentation: { views: ['tasks', 'pipeline', 'agent_timeline'], evidenceTypes: [refs.schema] }
  },
  binding: {
    templateRef: 'skill_engineering.delivery@1.0.0',
    roleBindings: {},
    executorBindings: {},
    parameters: {},
    limits: { maxConcurrentExecutions: 1, maxTechnicalAttemptsPerNode: 3, runTimeoutMinutes: 10080 }
  }
})
