import { assistantDeliveryConfiguration, assistantDeliveryDescriptors } from './assistant-pipeline'
import { deliveryConfiguration } from './pipeline'
import { skillPipelineRefs as refs } from '@xpert-ai/contracts'

describe('Assistant skill delivery topology', () => {
  const config = assistantDeliveryConfiguration
  it('keeps historical observation and new executable delivery as different templates', () => {
    expect(config.binding.templateRef).not.toBe(deliveryConfiguration.binding.templateRef)
    if (deliveryConfiguration.template.executionAuthority !== 'platform') throw new Error('Expected managed topology')
    expect(deliveryConfiguration.template.nodes.filter((n) => n.kind === 'work')).toHaveLength(0)
  })
  it('assigns maintenance to the configured Assistant and independent evaluation to its service', () => {
    if (config.template.executionAuthority !== 'platform') throw new Error('Expected managed topology')
    const nodes = config.template.nodes
    expect(nodes.find((n) => n.key === 'feedback')).toMatchObject({
      kind: 'work',
      laneKey: 'maintainer',
      executorSlot: 'maintainer',
      operationRef: refs.triage
    })
    expect(nodes.find((n) => n.key === 'candidate')).toMatchObject({
      kind: 'work',
      laneKey: 'maintainer',
      executorSlot: 'maintainer',
      operationRef: refs.author
    })
    expect(nodes.find((n) => n.key === 'evaluation')).toMatchObject({
      kind: 'work',
      laneKey: 'evaluation',
      executorSlot: 'evaluation',
      operationRef: refs.evaluate
    })
    expect(config.binding.executorBindings?.maintainer.kind).toBe('assistant')
    expect(assistantDeliveryDescriptors.map((d) => d.ref)).toEqual([refs.triage, refs.author, refs.evaluate])
  })
  it('does not turn review, publication or user choices into Assistant actions', () => {
    if (config.template.executionAuthority !== 'platform') throw new Error('Expected managed topology')
    for (const key of ['review', 'publication', 'adoption', 'verification'])
      expect(config.template.nodes.find((n) => n.key === key)?.kind).toBe('external_wait')
    expect(config.template.edges).toContainEqual({ from: 'feedback-route', to: 'deferred', outcome: 'deferred' })
  })
})
