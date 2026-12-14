import { randomUUID } from 'node:crypto'
import { pipelineTemplateConfigureInput, pipelineTemplateCopyInput } from './agent-plugin-pipeline-management'

const reference = {
  kind: 'pipeline_template',
  bindingId: randomUUID(),
  version: '1',
  digest: 'a'.repeat(64),
  key: 'delivery',
  contentDigest: 'b'.repeat(64)
}
const configuration = {
  requestId: randomUUID(),
  contributionKey: 'file-sops',
  templateRef: 'agent-plugin:example:delivery@1.0.0',
  assistants: {},
  parameters: {}
}
it('keeps an exact historical resource separate from validated configuration', () => {
  expect(pipelineTemplateConfigureInput.parse({ ...configuration, reference })).toEqual({ configuration, reference })
  expect(pipelineTemplateConfigureInput.parse(configuration).configuration).toEqual(configuration)
})
it('rejects undeclared configuration fields and malformed resource identity', () => {
  expect(pipelineTemplateConfigureInput.safeParse({ ...configuration, actor: {} }).success).toBe(false)
  expect(
    pipelineTemplateConfigureInput.safeParse({ ...configuration, reference: { ...reference, digest: 'invalid' } })
      .success
  ).toBe(false)
  expect(pipelineTemplateConfigureInput.safeParse({ ...configuration, assistants: undefined }).success).toBe(false)
})
it('rejects scope spoofing and escaping workarea copy destinations', () => {
  const input = { reference, projectId: randomUUID(), xpertId: randomUUID(), directory: 'sops/copy' }
  expect(pipelineTemplateCopyInput.safeParse(input).success).toBe(true)
  expect(pipelineTemplateCopyInput.safeParse({ ...input, tenantId: randomUUID() }).success).toBe(false)
  expect(pipelineTemplateCopyInput.safeParse({ ...input, directory: '../outside' }).success).toBe(false)
})
