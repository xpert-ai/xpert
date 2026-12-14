import {
  agentPipelineTemplateSchema,
  agentPipelineTemplateReferenceSchema,
  agentPluginPublicationInputSchema
} from './agent-plugin-pipeline'

describe('portable Pipeline resource contracts', () => {
  const declaration = {
    schemaVersion: 1,
    key: 'delivery',
    version: '1.0.0',
    title: { en_US: 'Delivery', zh_Hans: '交付' },
    projectTypes: [{ applicationKey: 'example', projectTypeKey: 'project' }],
    pipeline: 'sops/pipeline.yaml',
    form: 'sops/form.json'
  }
  it('keeps topology in the native file and defaults optional stage metadata', () => {
    expect(agentPipelineTemplateSchema.parse(declaration)).toMatchObject({
      stages: {},
      resources: [],
      dependencies: []
    })
    expect(agentPipelineTemplateSchema.safeParse({ ...declaration, nodes: [] }).success).toBe(false)
  })
  it.each(['../outside', '/absolute', 'a/../b', 'a\\b', 'a//b'])(
    'rejects non-contained resource path %s',
    (pipeline) => {
      expect(agentPipelineTemplateSchema.safeParse({ ...declaration, pipeline }).success).toBe(false)
    }
  )
  it('requires exact provenance and prevents caller authority overrides', () => {
    expect(agentPipelineTemplateReferenceSchema.safeParse({ kind: 'pipeline_template', key: 'delivery' }).success).toBe(
      false
    )
    expect(
      agentPluginPublicationInputSchema.safeParse({
        directory: 'sops/delivery',
        requestId: 'cbaf4574-9660-41d1-904f-64bf9f155433',
        tenantId: 'override'
      }).success
    ).toBe(false)
  })
})
