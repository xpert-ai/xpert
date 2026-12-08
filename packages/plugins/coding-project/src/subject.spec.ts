import { randomUUID } from 'node:crypto'
import { CodingSubject } from './adapters'

const context = { projectId: randomUUID(), actor: { tenantId: randomUUID(), userId: randomUUID() } }
const version = { resolverRef: 'coding.subject@1', objectKey: randomUUID(), version: '1', digest: 'a'.repeat(64) }

it('only reports confirmed version changes as obsolete', async () => {
  const subject = new CodingSubject({
    get: async () => ({ requirement: {} }),
    authorizeRequirement: async () => undefined,
    version: () => version
  } as never)
  expect(await subject.checkCurrent(context, version)).toBe(true)
  expect(await subject.checkCurrent(context, { ...version, digest: 'b'.repeat(64) })).toBe(false)
})

it.each(['PROJECT_ACCESS_REVOKED', 'REQUIREMENT_ACCESS_REVOKED'])(
  'preserves %s instead of declaring obsolescence',
  async (code) => {
    const fail = async () => {
      throw new Error(code)
    }
    const subject = new CodingSubject({
      get: code === 'PROJECT_ACCESS_REVOKED' ? fail : async () => ({ requirement: {} }),
      authorizeRequirement: code === 'REQUIREMENT_ACCESS_REVOKED' ? fail : async () => undefined,
      version: () => version
    } as never)
    await expect(subject.checkCurrent(context, version)).rejects.toThrow(code)
  }
)
