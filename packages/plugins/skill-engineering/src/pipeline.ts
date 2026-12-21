import { Injectable } from '@nestjs/common'
import {
  skillPipelineRefs as refs,
  skillDeliveryStageSchema,
  type ProjectPipelineExtensionDescriptor
} from '@xpert-ai/contracts'
import { ProjectPipelineContributor, type ProjectPipelineContribution } from '@xpert-ai/plugin-sdk'
import { label } from './locales'
const stages = skillDeliveryStageSchema.options
export { deliveryConfiguration } from './delivery-configuration'
import { deliveryConfiguration } from './delivery-configuration'
import { assistantDeliveryConfiguration, assistantDeliveryDescriptors } from './assistant-pipeline'

@Injectable()
@ProjectPipelineContributor('skill_engineering')
export class SkillEngineeringPipelineContribution implements ProjectPipelineContribution {
  readonly key = 'skill_engineering'
  readonly configurations = [assistantDeliveryConfiguration, deliveryConfiguration]
  readonly descriptors: ProjectPipelineExtensionDescriptor[] = [
    ...assistantDeliveryDescriptors,
    { kind: 'schema', ref: refs.schema },
    { kind: 'subject', ref: refs.subject, outputSchemaRef: refs.schema },
    { kind: 'policy', ref: refs.route, outcomes: ['proceed', 'rework', 'deferred'] },
    ...stages.map((stage) => ({
      kind: 'subscription' as const,
      ref: `skill_engineering.wait-${stage}@1`,
      outputs: { result: refs.schema }
    }))
  ]
  readonly forms = [
    {
      templateRef: refs.assistantTemplate,
      assistantSlots: [{ slot: 'maintainer', label: label('maintainerLane') }],
      parameters: [],
      description: label('assistantPipelineDescription')
    },
    {
      templateRef: deliveryConfiguration.binding.templateRef,
      assistantSlots: [],
      parameters: [],
      description: label('observerPipelineDescription')
    }
  ]
}
