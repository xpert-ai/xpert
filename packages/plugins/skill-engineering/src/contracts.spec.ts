import { checkProjectPipelineConfiguration, projectPipelineContributionSchema } from '@xpert-ai/contracts'
import { SkillEngineeringPipelineContribution, deliveryConfiguration } from './pipeline'
import { SkillEngineeringMiddleware, SkillFeedbackMiddleware } from './middleware'
import type { IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { resolveI18nText } from '@xpert-ai/contracts'

it('uses a complete platform-managed graph with external Evolution review and bounded rework', () => {
  const contribution = projectPipelineContributionSchema.parse(new SkillEngineeringPipelineContribution())
  for (const configuration of contribution.configurations) {
    // This completion adapter is registered by the platform, not reimplemented by plugins.
    expect(
      checkProjectPipelineConfiguration(configuration, [
        ...contribution.descriptors,
        { kind: 'completion', ref: 'platform.output-validated@1' }
      ])
    ).toMatchObject({
      valid: true,
      issues: []
    })
  }
  expect(deliveryConfiguration.template.executionAuthority).toBe('platform')
  if (deliveryConfiguration.template.executionAuthority !== 'platform') throw new Error('Managed graph required')
  expect(deliveryConfiguration.template.nodes.some((node) => node.kind === 'human_gate')).toBe(false)
  expect(deliveryConfiguration.template.nodes.find((node) => node.key === 'review')?.kind).toBe('external_wait')
  expect(deliveryConfiguration.template.roundPolicy.maxRounds).toBe(10)
})
it('keeps user feedback and engineering tools disjoint and grants no publication or user-confirmation tool', () => {
  const engineering = new SkillEngineeringMiddleware().getToolNames()
  const feedback = new SkillFeedbackMiddleware().getToolNames()
  expect(engineering.filter((name) => feedback.includes(name))).toEqual([])
  expect([...engineering, ...feedback].filter((name) => /approve|publish|adopt|verify|freeze/.test(name))).toEqual([])
  expect(feedback).toContain('skill_feedback_reads')
  expect(engineering).toContain('skill_engineering_start_delivery')
})

it.each([SkillEngineeringMiddleware, SkillFeedbackMiddleware])(
  'provides Chinese and English display titles for every tool in %p',
  (Strategy) => {
    const strategy = new Strategy()
    const context = {
      runtime: { capabilities: { get: jest.fn(() => ({})) } }
    } as unknown as IAgentMiddlewareContext
    const tools = strategy.createMiddleware({}, context).tools ?? []
    expect(tools.map(({ name }) => name).sort()).toEqual(strategy.getToolNames().sort())
    for (const tool of tools) {
      const title = tool.metadata?.toolName
      expect(title).toEqual({ en_US: expect.any(String), zh_Hans: expect.any(String) })
      const english = resolveI18nText(title, 'en-US')
      const chinese = resolveI18nText(title, 'zh-Hans')
      expect(english).toBeTruthy()
      expect(chinese).toMatch(/[\u4e00-\u9fff]/)
      expect(english).not.toBe(tool.name)
      expect(chinese).not.toBe(tool.name)
    }
  }
)
