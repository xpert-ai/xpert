import { randomUUID } from 'node:crypto'
import { projectPipelineParticipantUpdateSchema, projectPipelineResponsibilitiesSchema } from './participants.schema'

describe('pipeline participant boundary', () => {
  const update = () => ({
    instanceId: randomUUID(),
    roundId: randomUUID(),
    key: 'review',
    expectedRevision: 'revision-2',
    requestId: randomUUID(),
    mode: 'inherit',
    userIds: [],
    reason: 'Restore reviewers'
  })
  it('preserves explicit missing, unknown and historical facts without inventing an account', () => {
    for (const state of ['missing', 'unknown', 'unrecorded']) {
      const input = {
        participants: [
          {
            key: 'review',
            roleKey: 'human',
            nodeKeys: ['review'],
            kind: 'human',
            source: 'domain',
            state,
            participants: [],
            issues: [],
            requiredAt: 'before_node'
          }
        ],
        results: []
      }
      expect(projectPipelineResponsibilitiesSchema.parse(input)).toMatchObject(input)
    }
  })
  it('distinguishes technical execution from a negative business outcome', () => {
    const input = {
      participants: [],
      results: [{ nodeKey: 'evaluation', status: 'negative', label: 'Evaluation failed' }]
    }
    expect(projectPipelineResponsibilitiesSchema.parse(input)).toMatchObject(input)
  })
  it('requires explicit kinds and ignores no authority-bearing extra fields', () => {
    const person = {
      key: 'review',
      roleKey: 'human',
      nodeKeys: [],
      kind: 'human',
      source: 'domain',
      state: 'ready',
      participants: [],
      issues: [],
      requiredAt: 'before_node'
    }
    for (const extra of [{ kind: undefined }, { state: 'approved' }, { canApprove: true }])
      expect(
        projectPipelineResponsibilitiesSchema.safeParse({ participants: [{ ...person, ...extra }], results: [] })
          .success
      ).toBe(false)
  })
  it('accepts an explicit empty list for domain-owned removal policies, and trims its audit reason', () => {
    const input = { ...update(), mode: 'explicit', reason: '  Clear invalid accounts  ' }
    expect(projectPipelineParticipantUpdateSchema.parse(input)).toMatchObject({
      mode: 'explicit',
      userIds: [],
      reason: 'Clear invalid accounts'
    })
  })
  it('rejects duplicate, inherited or excessive account selections and scope injection', () => {
    const id = randomUUID()
    for (const override of [
      { userIds: [id] },
      { mode: 'explicit', userIds: [id, id] },
      { mode: 'explicit', userIds: Array.from({ length: 21 }, () => randomUUID()) },
      { reason: '   ' },
      { expectedRevision: '' },
      { actorId: id },
      { projectId: id },
      { key: '__proto__' },
      { roundId: 'stale' }
    ])
      expect(projectPipelineParticipantUpdateSchema.safeParse({ ...update(), ...override }).success).toBe(false)
  })
})
