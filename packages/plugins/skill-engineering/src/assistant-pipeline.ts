// Keep the original observer template immutable: existing runs retain their exact topology and evidence.
import {
  projectPipelineConfigurationDeclarationSchema,
  skillPipelineRefs as refs,
  type ProjectPipelineExtensionDescriptor
} from '@xpert-ai/contracts'
import { MAINTAINER } from './constants'
import { zh } from './locales'
import { deliveryConfiguration } from './delivery-configuration'

const base = deliveryConfiguration.template
if (base.executionAuthority !== 'platform') throw new Error('SKILL_PLATFORM_PIPELINE_REQUIRED')
const assistantStages = new Set(['feedback', 'candidate'])
export const assistantDeliveryConfiguration = projectPipelineConfigurationDeclarationSchema.parse({
  ...deliveryConfiguration,
  template: {
    ...base,
    key: 'skill_engineering.assistant-delivery',
    title: zh.assistantPipelineTitle,
    hostRequirements: {
      protocol: 1,
      features: { 'pipeline.core': 1, 'pipeline.managed': 1, 'pipeline.native_model_budget': 1 }
    },
    roles: [
      { key: MAINTAINER, allowedKinds: ['assistant'] },
      { key: 'evaluation', allowedKinds: ['service'] },
      { key: 'reviewer', allowedKinds: ['human'] },
      { key: 'user', allowedKinds: ['human'] }
    ],
    lanes: [
      { key: 'maintainer', roleKey: MAINTAINER, label: zh.maintainerLane, order: 0 },
      { key: 'evaluation', roleKey: 'evaluation', label: zh.evaluationLane, order: 1 },
      { key: 'reviewer', roleKey: 'reviewer', label: zh.reviewerLane, order: 2 },
      { key: 'user', roleKey: 'user', label: zh.userLane, order: 3 }
    ],
    nodes: [
      ...base.nodes.map((node) => {
        if (node.kind !== 'external_wait') return node
        if (assistantStages.has(node.key) || node.key === 'evaluation') {
          const isAssistant = assistantStages.has(node.key)
          return {
            key: node.key,
            label: node.label,
            kind: 'work',
            stageKey: node.stageKey,
            laneKey: isAssistant ? 'maintainer' : 'evaluation',
            executorSlot: isAssistant ? 'maintainer' : 'evaluation',
            operationRef:
              node.key === 'feedback' ? refs.triage : node.key === 'candidate' ? refs.author : refs.evaluate,
            completionRef: 'platform.output-validated@1',
            inputBindings: node.inputBindings,
            outputPorts: node.outputPorts
          }
        }
        return { ...node, laneKey: ['review', 'publication'].includes(node.key) ? 'reviewer' : 'user' }
      }),
      {
        key: 'feedback-route',
        kind: 'router',
        stageKey: 'feedback',
        policyRef: refs.route,
        inputBindings: { result: { from: 'node_output', nodeKey: 'feedback', port: 'result' } },
        outcomes: ['proceed', 'rework', 'deferred'],
        unmatched: 'block'
      }
    ],
    edges: [
      ...base.edges.filter((edge) => edge.from !== 'feedback'),
      { from: 'feedback', to: 'feedback-route' },
      { from: 'feedback-route', to: 'candidate', outcome: 'proceed' },
      { from: 'feedback-route', to: 'deferred', outcome: 'deferred' },
      { from: 'feedback-route', to: 'rework', outcome: 'rework' }
    ]
  },
  binding: {
    ...deliveryConfiguration.binding,
    templateRef: refs.assistantTemplate,
    executorBindings: {
      maintainer: { kind: 'assistant', roleKey: MAINTAINER, selectionKey: null, appointmentId: null },
      evaluation: { kind: 'service', roleKey: 'evaluation', selectionKey: 'skill_engineering.independent-evaluation' }
    },
    limits: {
      ...deliveryConfiguration.binding.limits,
      nativeModelBudget: { maxCalls: 60, maxTokens: 1000000, reservationTokens: 10000 }
    }
  },
  nativeModelBudgetPolicy: {
    maxTokensDefaultSource: 'host',
    maximum: { maxCalls: 60, maxTokens: 1000000, reservationTokens: 10000 }
  }
})

export const assistantDeliveryDescriptors: ProjectPipelineExtensionDescriptor[] = [
  refs.triage,
  refs.author,
  refs.evaluate
].map((ref) => ({
  kind: 'operation',
  ref,
  effects: ref === refs.author ? 'external_write' : 'isolated_write',
  idempotency: 'keyed_receipt',
  retry: 'after_confirmed_failure',
  requiredCapabilities: [],
  inputs: { delivery: { schemaRef: refs.schema, cardinality: 'one' } },
  outputs: { result: refs.schema }
}))
