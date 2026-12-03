import { randomUUID } from 'node:crypto'

// Synthetic UI contract fixture. Authentication, policy and execution remain host responsibilities.
export function workbenchFixture(contracts) {
  const projectId = randomUUID(),
    skillId = randomUUID(),
    executionId = randomUUID(),
    requestId = randomUUID()
  const versionId = `SKILL-EVO-${randomUUID()}`
  const read = contracts.managedSkillReadSchema.parse({
    projectId,
    skillId,
    executionId,
    versionId,
    name: '长度单位换算 / Unit conversion with a deliberately long skill name '.repeat(3),
    loadedAt: '2026-12-01T05:29:05.076Z'
  })
  const request = contracts.skillRequestStatusSchema.parse({
    id: requestId,
    projectId,
    skillId,
    revision: 2,
    summary: '希望增加厘米输出。',
    triage: null,
    adoptionChoice: null,
    adoptedVersionId: null,
    verificationExecutionId: null,
    verification: null,
    progress: 'submitted',
    availableVersionId: null,
    currentVersionId: versionId,
    currentBindingRevision: 1,
    canAdopt: true
  })
  const skill = contracts.managedSkillDetailSchema.parse({
    id: skillId,
    name: '长度单位换算',
    description: 'Synthetic UI fixture',
    engineeringProjectId: projectId,
    maintainerId: randomUUID(),
    revision: 9,
    publishedVersionId: versionId,
    source: { repositoryId: randomUUID(), commit: 'a'.repeat(40), skillPath: 'acceptance/unit-conversion' },
    changeRequest: {
      provider: 'gitea',
      repositoryId: randomUUID(),
      externalId: '9',
      url: 'https://git.example.test/skills/pulls/9'
    },
    packageHash: 'a'.repeat(64),
    files: [],
    evaluationSuiteId: null,
    deliveryBindings: [
      { id: randomUUID(), title: 'Assistant delivery' },
      { id: randomUUID(), title: 'Independent delivery' }
    ],
    permissions: { author: true, triage: true, freezeEvaluation: true }
  })
  const state = { requests: [], feedbackOnly: true, failNext: false, commands: [], actions: [], reads: [], skill }
  const paged = (items, query) => ({
    items,
    total: items.length,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20
  })
  async function handleRequest(message) {
    if (message.type === 'invokeClientCommand') {
      state.commands.push(message)
      return { data: { success: true } }
    }
    if (message.type === 'executeAction') {
      state.actions.push(message)
      if (state.failNext) {
        state.failNext = false
        return { data: { success: false } }
      }
      if (message.actionKey === 'feedback') {
        contracts.skillFeedbackInputSchema.parse(message.input)
        state.requests = [{ ...request, summary: message.input.summary }]
      }
      if (message.actionKey === 'choice') {
        const { requestId: id, ...input } = message.input
        contracts.skillAdoptionChoiceSchema.parse(input)
        if (id !== requestId) throw Error('Wrong feedback')
        state.requests[0] = {
          ...state.requests[0],
          revision: 3,
          adoptionChoice: 'adopt',
          adoptedVersionId: input.adoption.versionId,
          progress: 'awaiting_verification'
        }
      }
      if (message.actionKey === 'verify') {
        const { requestId: id, ...input } = message.input
        contracts.skillVerificationSchema.parse(input)
        if (id !== requestId) throw Error('Wrong feedback')
        state.requests[0] = { ...state.requests[0], verification: input, progress: 'user_confirmed' }
      }
      if (message.actionKey === 'triage') {
        const { requestId: id, ...input } = message.input
        contracts.skillTriageSchema.parse(input)
        if (id !== requestId) throw Error('Wrong feedback')
      }
      if (message.actionKey === 'freeze-evaluation') {
        const { skillId: id, ...input } = message.input
        contracts.skillEvaluationSuiteSchema.parse(input)
        if (id !== skillId) throw Error('Wrong skill')
      }
      return { data: { success: true } }
    }
    if (message.type !== 'requestData') throw Error(`Unexpected request ${message.type}`)
    state.reads.push(message.query)
    const query = message.query ?? {},
      screen = query.parameters?.screen
    if (screen === 'reads') return { data: { item: { items: [read] } } }
    if (screen === 'verification-executions')
      return { data: { item: { items: [{ executionId, createdAt: read.loadedAt }] } } }
    if (screen === 'skill')
      return {
        data: {
          item: {
            screen,
            canRegister: true,
            skill,
            requests: paged([{ ...request, changeId: null, expected: 'Centimeters', actual: 'Meters only' }], query)
          }
        }
      }
    if (screen === 'overview' && !state.feedbackOnly)
      return { data: { item: { screen, canRegister: true, catalog: paged([skill], query) } } }
    return {
      data: { item: { screen: 'requests', feedbackOnly: state.feedbackOnly, requests: paged(state.requests, query) } }
    }
  }
  return { state, handleRequest, read, request, skill, executionId, projectId, skillId }
}
