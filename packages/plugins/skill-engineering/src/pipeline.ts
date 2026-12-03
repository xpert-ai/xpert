import { Injectable } from '@nestjs/common'
import {
  skillPipelineRefs as refs,
  skillDeliveryStageSchema,
  type ProjectPipelineExtensionDescriptor
} from '@xpert-ai/contracts'
import { ProjectPipelineContributor, type ProjectPipelineContribution } from '@xpert-ai/plugin-sdk'
import { label } from './constants'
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
      assistantSlots: [{ slot: 'maintainer', label: label('Maintenance Assistant', '维护 Assistant') }],
      parameters: [],
      description: label(
        'Schedule the selected Assistant to triage feedback and prepare a Git candidate. Independent evaluation and human decisions remain governed.',
        '由所选 Assistant 执行分诊和 Git 候选准备，独立评测自动接续，审核、发布及采用仍由对应负责人决定。'
      )
    },
    {
      templateRef: deliveryConfiguration.binding.templateRef,
      assistantSlots: [],
      parameters: [],
      description: label(
        'Track exact domain evidence. Evolution reviews, Git merge and user decisions remain in their owning services.',
        '跟踪本次变更的准确证据；复用 Evolution 审核、Git 合并和用户采用与验证，不创建第二套审批。'
      )
    }
  ]
}
