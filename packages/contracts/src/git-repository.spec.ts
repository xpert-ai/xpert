import { randomUUID } from 'node:crypto'
import { gitChangeRequestSchema } from './git-repository.model'
import { skillDeliveryCandidateSchema } from './ai/skill-governance.model'

const candidate = {
  snapshotId: randomUUID(),
  artifactHash: 'a'.repeat(64),
  source: { repositoryId: randomUUID(), commit: 'b'.repeat(40), skillPath: 'skills/example' }
}
const changeRequest = {
  provider: 'codeforge',
  repositoryId: candidate.source.repositoryId,
  externalId: 'review-alpha',
  displayId: '!42',
  url: 'https://forge.example/reviews/alpha'
}

it('preserves an opaque non-GitHub change request identity', () => {
  expect(skillDeliveryCandidateSchema.parse({ ...candidate, changeRequest })).toEqual({ ...candidate, changeRequest })
})

it('accepts the namespaced keys used by source-provider plugins', () => {
  const reference = { ...changeRequest, provider: '@example/forge:gitlab' }
  expect(gitChangeRequestSchema.parse(reference)).toEqual(reference)
})

it('normalizes old GitHub receipts without inferring a provider from the URL', () => {
  const parsed = skillDeliveryCandidateSchema.parse({
    ...candidate,
    pullRequest: 9,
    pullRequestUrl: 'https://github.com/org/repo/pull/9'
  })
  expect(parsed).toEqual({
    ...candidate,
    changeRequest: {
      provider: 'github',
      repositoryId: candidate.source.repositoryId,
      externalId: '9',
      displayId: '#9',
      url: 'https://github.com/org/repo/pull/9'
    }
  })
  expect('pullRequest' in parsed).toBe(false)
})

it('rejects cross-repository and ambiguous mixed old/new receipts', () => {
  expect(
    skillDeliveryCandidateSchema.safeParse({
      ...candidate,
      changeRequest: { ...changeRequest, repositoryId: randomUUID() }
    }).success
  ).toBe(false)
  expect(
    skillDeliveryCandidateSchema.safeParse({
      ...candidate,
      changeRequest,
      pullRequest: 9,
      pullRequestUrl: changeRequest.url
    }).success
  ).toBe(false)
})

it.each(['javascript:alert(1)', 'https://token@forge.example/reviews/1'])('rejects unsafe display URLs: %s', (url) => {
  expect(gitChangeRequestSchema.safeParse({ ...changeRequest, url }).success).toBe(false)
  expect(skillDeliveryCandidateSchema.safeParse({ ...candidate, pullRequest: 9, pullRequestUrl: url }).success).toBe(
    false
  )
})
