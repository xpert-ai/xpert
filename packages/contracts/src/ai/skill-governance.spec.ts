import { randomUUID } from 'node:crypto'
import { authorManagedSkillSchema, skillTriageSchema, managedSkillSummarySchema } from './skill-governance.model'
import { skillDeliveryStartSchema } from './skill-pipeline.model'

it('keeps legacy skill summaries readable while exposing only the active evaluation suite ID', () => {
  const summary = {
    id: randomUUID(),
    name: 'Example',
    description: 'Example skill',
    engineeringProjectId: randomUUID(),
    maintainerId: randomUUID(),
    revision: 2,
    publishedVersionId: null,
    source: { repositoryId: randomUUID(), commit: 'a'.repeat(40), skillPath: 'skills/example' }
  }
  expect(managedSkillSummarySchema.parse(summary)).toEqual(summary)
  const evaluationSuiteId = randomUUID()
  expect(
    managedSkillSummarySchema.parse({
      ...summary,
      evaluationSuiteId,
      specification: { cases: [{ input: 'private input', expected: 'private answer' }] }
    })
  ).toEqual({ ...summary, evaluationSuiteId })
})

it('starts delivery before an Evolution change exists and still validates an explicit change ID', () => {
  const input = { skillId: randomUUID(), improvementRequestId: randomUUID(), bindingId: randomUUID() }
  expect(skillDeliveryStartSchema.parse(input)).toEqual(input)
  expect(skillDeliveryStartSchema.safeParse({ ...input, changeId: 'pending' }).success).toBe(false)
  expect(skillDeliveryStartSchema.parse({ ...input, changeId: `EVO-${randomUUID()}` }).changeId).toMatch(/^EVO-/)
})

it('requires real feedback IDs for candidate linkage and rejects actor/scope injection', () => {
  const input = {
    requestId: randomUUID(),
    expectedRevision: 2,
    improvementRequestIds: [randomUUID()],
    files: [{ path: 'SKILL.md', content: 'Updated instructions' }]
  }
  expect(authorManagedSkillSchema.parse(input)).toEqual(input)
  expect(authorManagedSkillSchema.safeParse({ ...input, improvementRequestIds: ['current'] }).success).toBe(false)
  expect(
    authorManagedSkillSchema.safeParse({
      ...input,
      improvementRequestIds: Array.from({ length: 101 }, () => randomUUID())
    }).success
  ).toBe(false)
  expect(authorManagedSkillSchema.safeParse({ ...input, userId: randomUUID() }).success).toBe(false)
})

it('permits an explicit triage binding without accepting configuration or identity overrides', () => {
  const input = {
    expectedRevision: 1,
    kind: 'skill_defect',
    summary: 'Observed mismatch',
    deliveryBindingId: randomUUID()
  }
  expect(skillTriageSchema.parse(input)).toEqual(input)
  expect(skillTriageSchema.safeParse({ ...input, tenantId: randomUUID() }).success).toBe(false)
  expect(skillTriageSchema.safeParse({ ...input, configuration: {} }).success).toBe(false)
})
