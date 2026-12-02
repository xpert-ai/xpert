import { XpertServerPlugin, type XpertPlugin } from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'
import manifest from '../package.json'
import { SkillEngineeringMiddleware, SkillFeedbackMiddleware } from './middleware'
import { SkillEngineeringPipelineContribution } from './pipeline'
import { NAMESPACE, FEATURE, FEEDBACK_FEATURE, ICON, label } from './constants'

@XpertServerPlugin({
  providers: [SkillEngineeringMiddleware, SkillFeedbackMiddleware, SkillEngineeringPipelineContribution]
})
export class SkillEngineeringModule {}

const plugin: XpertPlugin = {
  meta: {
    name: manifest.name,
    version: manifest.version,
    level: 'system',
    artifactNamespace: NAMESPACE,
    displayName: label('Skill Engineering', '技能工程'),
    description: label(manifest.description, '通过受管工具与交付流水线处理技能反馈和 Git 候选变更。'),
    category: 'middleware',
    author: 'XpertAI',
    icon: ICON,
    targetApps: ['xpert'],
    targetAppMeta: {
      xpert: {
        types: ['assistant-tool'],
        capabilities: [FEATURE, FEEDBACK_FEATURE],
        marketplace: { category: 'developer-tools', subcategory: 'middleware' }
      }
    }
  },
  config: { schema: z.object({}).strict(), defaults: {} },
  register() {
    return { module: SkillEngineeringModule }
  }
}
export default plugin
