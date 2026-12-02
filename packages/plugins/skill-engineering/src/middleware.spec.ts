import { randomUUID } from 'node:crypto'
import { DynamicStructuredTool } from '@langchain/core/tools'
import {
  DefaultRuntimeCapabilityRegistry,
  SkillEngineeringRuntimeCapability,
  createRuntimeCapability,
  type SkillEngineeringApi,
  type IAgentMiddlewareContext
} from '@xpert-ai/plugin-sdk'
import { WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { SkillEngineeringMiddleware, SkillFeedbackMiddleware } from './middleware'

function harness(projectId?: string) {
  const api: jest.Mocked<SkillEngineeringApi> = {
    startDelivery: jest.fn(),
    catalog: jest.fn(),
    get: jest.fn(),
    readFile: jest.fn(),
    requests: jest.fn(),
    triage: jest.fn(),
    author: jest.fn(),
    submit: jest.fn(),
    mine: jest.fn(),
    recentReads: jest.fn(),
    feedback: jest.fn(),
    choose: jest.fn(),
    verificationExecutions: jest.fn(),
    verify: jest.fn()
  }
  for (const method of Object.values(api)) method.mockResolvedValue({ receipt: 'accepted' } as never)
  const registry = new DefaultRuntimeCapabilityRegistry()
  // Plugins and host resolve the same stable ID even with distinct key objects.
  registry.register(createRuntimeCapability<SkillEngineeringApi>(SkillEngineeringRuntimeCapability.id), api)
  const context: IAgentMiddlewareContext = {
    tenantId: randomUUID(),
    organizationId: randomUUID(),
    userId: randomUUID(),
    projectId,
    node: { id: 'middleware', key: 'middleware', type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: 'test' },
    tools: new Map(),
    runtime: { capabilities: registry } as never
  }
  const tools = [
    ...new SkillEngineeringMiddleware().createMiddleware({}, context).tools!,
    ...new SkillFeedbackMiddleware().createMiddleware({}, context).tools!
  ]
  const find = (name: string): DynamicStructuredTool => {
    const tool = tools.find((tool) => tool.name === name)
    if (!tool) throw new Error(`Missing tool ${name}`)
    return tool
  }
  const call = async (name: string, input: object) => JSON.parse(await find(name).invoke(input))
  return { api, registry, context, tools, call, find }
}

describe('skill engineering plugin tool boundary', () => {
  it('delegates paged discovery and revision-bound reads without exposing privileged operations', async () => {
    const { api, call, tools } = harness(),
      skillId = randomUUID()
    await call('skill_engineering_catalog', { changeSummary: 'Find units' })
    expect(api.catalog).toHaveBeenCalledWith({ page: 1, pageSize: 20, search: '' })
    await call('skill_engineering_get', { skillId })
    await call('skill_engineering_requests', { skillId, page: 2, pageSize: 5 })
    await call('skill_engineering_read_file', { skillId, path: 'scripts/convert.py', expectedRevision: 3 })
    expect(api.get).toHaveBeenCalledWith(skillId)
    expect(api.requests).toHaveBeenCalledWith(skillId, { page: 2, pageSize: 5, search: '' })
    expect(api.readFile).toHaveBeenCalledWith({ skillId, path: 'scripts/convert.py', expectedRevision: 3 })
    expect(tools.some(({ name }) => /approve|publish|adopt|verify|freeze|register/.test(name))).toBe(false)
    expect(api.choose).not.toHaveBeenCalled()
    expect(api.verify).not.toHaveBeenCalled()
  })
  it('passes exact revision and retry identities to mutations while stripping presentation fields', async () => {
    const { api, call } = harness(),
      skillId = randomUUID(),
      requestId = randomUUID()
    const triage = { expectedRevision: 2, kind: 'skill_defect', summary: 'Observed mismatch' }
    await call('skill_engineering_triage', { requestId, ...triage, changeSummary: 'Classify feedback' })
    expect(api.triage).toHaveBeenCalledWith(requestId, triage)
    const author = {
      requestId: randomUUID(),
      expectedRevision: 4,
      improvementRequestIds: [requestId],
      files: [{ path: 'SKILL.md', content: 'Updated' }]
    }
    await call('skill_engineering_author', { skillId, ...author, changeSummary: 'Prepare fix' })
    await call('skill_engineering_author', { skillId, ...author })
    expect(api.author.mock.calls).toEqual([
      [skillId, author],
      [skillId, author]
    ])
    const submit = { requestId: randomUUID(), expectedRevision: 5, requestIds: [requestId] }
    await call('skill_engineering_submit', { skillId, ...submit, changeSummary: 'Queue evaluation' })
    expect(api.submit).toHaveBeenCalledWith(skillId, submit)
    const start = { skillId, improvementRequestId: requestId, bindingId: randomUUID(), attemptRequestId: randomUUID() }
    await call('skill_engineering_start_delivery', { ...start, changeSummary: 'Start delivery' })
    expect(api.startDelivery).toHaveBeenCalledWith(start)
  })
  it('uses the host business Project for feedback reads and permits an explicit authorized Project', async () => {
    const projectId = randomUUID(),
      otherId = randomUUID(),
      { api, call } = harness(projectId)
    await call('skill_feedback_reads', {})
    await call('skill_feedback_reads', { projectId: otherId })
    expect(api.recentReads.mock.calls).toEqual([[projectId], [otherId]])
    const absent = harness()
    expect(await absent.call('skill_feedback_reads', {})).toEqual({ code: 'no_active_context', items: [] })
    expect(absent.api.recentReads).not.toHaveBeenCalled()
  })
  it('shares only supplied feedback and reuses the caller-bound status API', async () => {
    const { api, call } = harness()
    const feedback = {
      requestKey: randomUUID(),
      projectId: randomUUID(),
      skillId: randomUUID(),
      executionId: randomUUID(),
      versionId: 'version-1',
      summary: 'Need cm',
      expected: 'cm included',
      actual: 'meters only',
      share: 'summary_and_execution_reference'
    }
    await call('skill_feedback_submit', { ...feedback, changeSummary: 'Share agreed summary' })
    await call('skill_feedback_status', { pageSize: 10, changeSummary: 'Check request' })
    expect(api.feedback).toHaveBeenCalledWith(feedback)
    expect(api.mine).toHaveBeenCalledWith({ page: 1, pageSize: 10, search: '' })
  })
  it.each([
    ['skill_engineering_catalog', { pageSize: 101 }],
    ['skill_engineering_get', { skillId: 'current' }],
    ['skill_engineering_read_file', { skillId: randomUUID(), path: '../answers.json', expectedRevision: 1 }],
    ['skill_engineering_requests', { skillId: randomUUID(), organizationId: randomUUID() }],
    [
      'skill_engineering_triage',
      { requestId: randomUUID(), expectedRevision: 0, kind: 'skill_defect', summary: 'fix' }
    ],
    [
      'skill_engineering_author',
      {
        skillId: randomUUID(),
        requestId: randomUUID(),
        expectedRevision: 2,
        files: [{ path: 'SKILL.md', content: 'x', extra: true }]
      }
    ],
    ['skill_engineering_submit', { skillId: randomUUID(), requestId: randomUUID(), expectedRevision: 2, work: {} }],
    [
      'skill_engineering_start_delivery',
      { skillId: randomUUID(), improvementRequestId: randomUUID(), bindingId: randomUUID(), actor: {} }
    ],
    ['skill_feedback_reads', { projectId: 'currentProject' }],
    ['skill_feedback_submit', { share: 'whole_conversation' }],
    ['skill_feedback_status', { userId: randomUUID() }],
    ['skill_feedback_status', { changeSummary: 'x'.repeat(201) }]
  ])('rejects invalid %s input before invoking the host', async (name, input) => {
    const { api, call } = harness()
    await expect(call(name, input)).rejects.toThrow()
    for (const method of Object.values(api)) expect(method).not.toHaveBeenCalled()
  })
  it('propagates host authorization failures without fallback and isolates per-invocation APIs', async () => {
    const first = harness(randomUUID()),
      second = harness(randomUUID())
    first.api.recentReads.mockRejectedValue(new Error('forbidden'))
    await expect(first.call('skill_feedback_reads', {})).rejects.toThrow('forbidden')
    expect(await second.call('skill_feedback_reads', {})).toEqual({ receipt: 'accepted' })
    expect(first.api.recentReads).toHaveBeenCalledTimes(1)
    expect(second.api.recentReads).toHaveBeenCalledTimes(1)
  })
  it('fails early when the host capability is absent', () => {
    const { context } = harness()
    context.runtime = { capabilities: new DefaultRuntimeCapabilityRegistry() } as never
    expect(() => new SkillEngineeringMiddleware().createMiddleware({}, context)).toThrow()
    expect(() => new SkillFeedbackMiddleware().createMiddleware({}, context)).toThrow()
  })
})
