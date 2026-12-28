import { randomUUID } from 'node:crypto'
import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common'
import {
  AGENT_WORKBENCH_SLOT,
  WorkflowNodeTypeEnum,
  type XpertViewQuery,
  type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import {
  DefaultRuntimeCapabilityRegistry,
  SkillEngineeringRuntimeCapability,
  SkillEngineeringManagementRuntimeCapability,
  ViewMiddlewareRuntimeCapability,
  createRuntimeCapability,
  type SkillEngineeringApi,
  type SkillEngineeringManagementApi,
  type ViewMiddlewareRuntimeResolver,
  type ViewMiddlewareRuntimeResult
} from '@xpert-ai/plugin-sdk'
import { skillEngineeringApplication } from '../../application'
import { SkillEngineeringViewProvider, SkillFeedbackViewProvider } from './view.provider'

function harness() {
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
  const management: jest.Mocked<SkillEngineeringManagementApi> = {
    registrationOptions: jest.fn(),
    register: jest.fn(),
    freezeEvaluation: jest.fn()
  }
  const scoped = new DefaultRuntimeCapabilityRegistry()
    .register(SkillEngineeringRuntimeCapability, api)
    .register(SkillEngineeringManagementRuntimeCapability, management)
  const context: XpertResolvedViewHostContext = {
    hostType: 'agent',
    hostId: randomUUID(),
    tenantId: randomUUID(),
    organizationId: randomUUID(),
    userId: randomUUID(),
    slots: [],
    runtimeScope: {
      projectId: randomUUID(),
      conversationId: randomUUID(),
      dataScopeKey: 'test',
      workspaceFiles: { catalog: 'projects', scopeId: randomUUID() }
    }
  }
  const resolve: jest.MockedFunction<ViewMiddlewareRuntimeResolver['resolve']> = jest.fn(
    async ({ context }): Promise<ViewMiddlewareRuntimeResult> => ({
      options: {},
      context: {
        tenantId: context.tenantId,
        userId: context.userId,
        node: { id: 'view', key: 'view', type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: 'test' },
        tools: new Map(),
        runtime: {
          capabilities: scoped,
          createModelClient: async () => {
            throw new Error('unused')
          },
          wrapWorkflowNodeExecution: async () => {
            throw new Error('unused')
          }
        }
      }
    })
  )
  // Resolve by stable capability ID across separately loaded host and plugin SDKs.
  const registry = new DefaultRuntimeCapabilityRegistry().register(
    createRuntimeCapability<ViewMiddlewareRuntimeResolver>(ViewMiddlewareRuntimeCapability.id),
    { resolve }
  )
  return {
    api,
    management,
    context,
    resolve,
    registry,
    engineering: new SkillEngineeringViewProvider(registry),
    feedback: new SkillFeedbackViewProvider(registry)
  }
}

describe('skill Workbench authorization and contract boundary', () => {
  it('reserves the maintenance Workbench and its human actions without claiming the daily feedback view', () => {
    const { engineering, feedback, context } = harness()
    const manifest = engineering.getViewManifests(context, AGENT_WORKBENCH_SLOT)[0]
    const personal = feedback.getViewManifests(context, AGENT_WORKBENCH_SLOT)[0]
    const [role] = skillEngineeringApplication.appRoles
    const { views, landing } = role.access
    expect(views).toHaveLength(1)
    expect(landing).toEqual({ viewKey: manifest.source.provider + '__' + manifest.key, pageKey: 'workbench' })
    expect(views[0].viewKey).toBe(landing.viewKey)
    expect(views[0].viewKey).not.toBe(personal.source.provider + '__' + personal.key)
    expect(views[0].pages[0].pageKey).toBe(landing.pageKey)
    expect(views[0].pages[0].actions).toEqual(
      manifest.actions?.map(({ key }) => ({ actionKey: key, operations: ['call'] }))
    )
  })
  it('advertises only connected Agent views and allowlisted actions/commands', () => {
    const { engineering, feedback, context } = harness()
    expect(engineering.getViewManifests(context, 'other')).toEqual([])
    expect(engineering.getViewManifests({ ...context, hostType: 'project' }, AGENT_WORKBENCH_SLOT)).toEqual([])
    const manifest = feedback.getViewManifests(context, AGENT_WORKBENCH_SLOT)[0]
    expect(manifest.key).toBe('my-skills')
    expect(manifest.activation?.requiredFeatures).toEqual(['skill_engineering.feedback'])
    expect(manifest.actions?.map(({ key }) => key)).toEqual(['feedback', 'choice', 'verify'])
    expect(manifest.clientCommands?.map(({ key }) => key)).toEqual(['workbench.navigation.open'])
  })
  it('resolves the exact middleware and fresh actor on every request', async () => {
    const { engineering, context, resolve, api } = harness()
    await engineering.getViewData(context, 'workbench', { parameters: { page: 2, search: 'units' } })
    expect(api.catalog).toHaveBeenCalledWith({ page: 2, pageSize: 20, search: 'units' })
    const other = { ...context, userId: randomUUID() }
    await engineering.getViewData(other, 'workbench', { parameters: { screen: 'requests' } })
    expect(resolve.mock.calls.map(([input]) => input.context.userId)).toEqual([context.userId, other.userId])
    expect(resolve).toHaveBeenLastCalledWith({
      context: other,
      provider: 'SkillEngineering',
      requiredFeature: 'skill_engineering.coordinate'
    })
    resolve.mockRejectedValueOnce(new ForbiddenException())
    await expect(engineering.getViewData(other, 'workbench', {})).rejects.toThrow(ForbiddenException)
    expect(api.catalog).toHaveBeenCalledTimes(1)
  })
  it('defaults feedback to caller-owned requests and binds recent reads to the host Project', async () => {
    const { feedback, context, api } = harness()
    await expect(feedback.getViewData(context, 'my-skills', {})).resolves.toMatchObject({
      item: { screen: 'requests', feedbackOnly: true }
    })
    await feedback.getViewData(context, 'my-skills', { parameters: { screen: 'reads' } })
    expect(api.recentReads).toHaveBeenCalledWith(context.runtimeScope?.projectId)
    await expect(
      feedback.getViewData({ ...context, runtimeScope: undefined }, 'my-skills', { parameters: { screen: 'reads' } })
    ).resolves.toEqual({ item: { items: [] } })
    expect(api.recentReads).toHaveBeenCalledTimes(1)
    expect(api.catalog).not.toHaveBeenCalled()
  })
  it.each(['skill', 'setup'])('denies maintenance screen %s in feedback view', async (screen) => {
    const { feedback, context, api, management } = harness()
    await expect(feedback.getViewData(context, 'my-skills', { parameters: { screen } })).rejects.toThrow(
      ForbiddenException
    )
    expect(api.get).not.toHaveBeenCalled()
    expect(management.registrationOptions).not.toHaveBeenCalled()
  })
  it.each(['triage', 'register', 'freeze-evaluation', 'approve', 'publish'])(
    'denies action %s in feedback view',
    async (action) => {
      const { feedback, context, resolve } = harness()
      await expect(
        Promise.resolve().then(() => feedback.executeViewAction(context, 'my-skills', action, {}))
      ).rejects.toThrow(ForbiddenException)
      expect(resolve).not.toHaveBeenCalled()
    }
  )
  it('rejects wrong hosts/keys and unavailable runtime before reading assets or domain data', async () => {
    const { engineering, context, resolve } = harness()
    await expect(engineering.getRemoteComponentEntry(context, 'my-skills')).rejects.toThrow(ForbiddenException)
    await expect(engineering.getViewData({ ...context, hostType: 'project' }, 'workbench', {})).rejects.toThrow(
      ForbiddenException
    )
    expect(resolve).not.toHaveBeenCalled()
    await expect(
      new SkillEngineeringViewProvider(new DefaultRuntimeCapabilityRegistry()).getViewData(context, 'workbench', {})
    ).rejects.toThrow(ServiceUnavailableException)
  })
  it('rejects invalid IDs, pagination and caller-supplied scope fields before delegation', async () => {
    const { engineering, context, api } = harness()
    const invalidQueries: XpertViewQuery[] = [
      { pageSize: 101 },
      { page: 0 },
      { parameters: { projectId: randomUUID() } },
      { selectionId: 'bad-id', parameters: { screen: 'skill' } },
      { selectionId: 'bad-id', parameters: { screen: 'verification-executions' } }
    ]
    for (const query of invalidQueries)
      await expect(engineering.getViewData(context, 'workbench', query)).rejects.toThrow()
    expect(api.catalog).not.toHaveBeenCalled()
    expect(api.get).not.toHaveBeenCalled()
    expect(api.verificationExecutions).not.toHaveBeenCalled()
  })
  it('preserves feedback identity and execution/version references across retries', async () => {
    const { feedback, context, api } = harness()
    const input = {
      requestKey: randomUUID(),
      projectId: randomUUID(),
      skillId: randomUUID(),
      executionId: randomUUID(),
      versionId: 'version-1',
      summary: 'Unit conversion',
      expected: 'Centimeters',
      actual: 'Meters only',
      share: 'summary_and_execution_reference'
    }
    for (let attempt = 0; attempt < 2; attempt++)
      await expect(feedback.executeViewAction(context, 'my-skills', 'feedback', { input })).resolves.toMatchObject({
        success: true
      })
    expect(api.feedback.mock.calls).toEqual([[input], [input]])
    await expect(
      feedback.executeViewAction(context, 'my-skills', 'feedback', { input: { ...input, userId: randomUUID() } })
    ).rejects.toThrow()
    expect(api.feedback).toHaveBeenCalledTimes(2)
  })
  it('passes revision-controlled triage, adoption and outcome to the scoped API', async () => {
    const { engineering, feedback, context, api } = harness(),
      id = randomUUID()
    const triage = { expectedRevision: 2, kind: 'skill_defect', summary: 'Reproduced' }
    await engineering.executeViewAction(context, 'workbench', 'triage', { input: { requestId: id, ...triage } })
    expect(api.triage).toHaveBeenCalledWith(id, triage)
    const choice = {
      expectedRevision: 3,
      choice: 'adopt',
      adoption: { requestId: randomUUID(), projectId: randomUUID(), versionId: 'v2', expectedRevision: 1 }
    }
    await feedback.executeViewAction(context, 'my-skills', 'choice', { input: { requestId: id, ...choice } })
    expect(api.choose).toHaveBeenCalledWith(id, choice)
    const outcome = {
      expectedRevision: 4,
      executionId: randomUUID(),
      versionId: 'v2',
      verdict: 'confirmed',
      summary: 'Output matches'
    }
    await feedback.executeViewAction(context, 'my-skills', 'verify', { input: { requestId: id, ...outcome } })
    expect(api.verify).toHaveBeenCalledWith(id, outcome)
    api.verify.mockRejectedValueOnce(new ForbiddenException())
    await expect(
      feedback.executeViewAction(context, 'my-skills', 'verify', { input: { requestId: id, ...outcome } })
    ).rejects.toThrow(ForbiddenException)
  })
  it('keeps human management scoped and validates the independent suite refinement', async () => {
    const { engineering, context, management } = harness(),
      skillId = randomUUID()
    await engineering.getViewData(context, 'workbench', { parameters: { screen: 'setup' } })
    expect(management.registrationOptions).toHaveBeenCalledWith(context.runtimeScope?.projectId)
    const registration = {
      engineeringProjectId: randomUUID(),
      name: 'Units',
      description: 'Convert lengths',
      source: { repositoryId: randomUUID(), commit: 'a'.repeat(40), skillPath: 'units' },
      reviewerIds: [randomUUID()]
    }
    await engineering.executeViewAction(context, 'workbench', 'register', { input: registration })
    expect(management.register).toHaveBeenCalledWith(registration)
    const suite = {
      requestId: randomUUID(),
      expectedRevision: 2,
      interpreter: 'python3',
      entrypoint: 'scripts/convert.py',
      cases: [{ key: 'one', input: '{}', expected: '{}' }]
    }
    await engineering.executeViewAction(context, 'workbench', 'freeze-evaluation', { input: { skillId, ...suite } })
    expect(management.freezeEvaluation).toHaveBeenCalledWith(skillId, suite)
    await expect(
      engineering.executeViewAction(context, 'workbench', 'freeze-evaluation', {
        input: { skillId, ...suite, cases: [...suite.cases, ...suite.cases] }
      })
    ).rejects.toThrow()
    expect(management.freezeEvaluation).toHaveBeenCalledTimes(1)
  })
})
