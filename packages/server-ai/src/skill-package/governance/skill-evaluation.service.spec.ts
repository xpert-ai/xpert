import { randomUUID } from 'node:crypto'
import { UserType, type SkillEvaluationSuiteInput } from '@xpert-ai/contracts'
import { RequestContext, type SandboxJobRunInput } from '@xpert-ai/plugin-sdk'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity, User } from '@xpert-ai/server-core'
import { ResolveExecutionIdentityHandler } from '../../../../server/src/user/execution-identity/resolve-execution-identity.handler'
import { SkillEvaluationService } from './skill-evaluation.service'
import { ManagedSkill, ManagedSkillEvaluationSuite } from './skill-governance.entities'
import { assembleSkillPackage, skillBytesHash, type SkillPackageBytes } from './package-snapshot'
import { skillRecord } from './skill-governance.test-fixture'

describe('independent sandbox evaluation', () => {
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() },
        reviewerId = randomUUID(),
        authorId = randomUUID()
    const changeId = `EVO-${randomUUID()}`
    let skill: ManagedSkill,
        suite: ManagedSkillEvaluationSuite,
        bundle: SkillPackageBytes,
        service: SkillEvaluationService
    const suites = { findOneBy: jest.fn() },
        jobs = { getActionHealth: jest.fn(), run: jest.fn() }
    const files = { readBuffer: jest.fn(), uploadBuffer: jest.fn() },
        access = { assertCanUse: jest.fn() }
    const get = jest.fn(),
        commands = { execute: jest.fn() },
        identities = { execute: jest.fn() }
    const buffers = new Map<string, Buffer>()
    const resolver = new ResolveExecutionIdentityHandler({} as never, identities as never)
    const identity = (userId: string) =>
        resolver.execute(new ResolveExecutionIdentityCommand({ ...scope, userId, kind: 'user' }))
    const within = async <T>(task: () => Promise<T>) => runWithExecutionIdentity(await identity(authorId), task)
    const evaluate = (baseline?: SkillPackageBytes) =>
        within(() => service.evaluate(skill, suite.id, changeId, { baseline, candidate: bundle }))
    beforeEach(async () => {
        jest.resetAllMocks()
        buffers.clear()
        identities.execute.mockImplementation(async (command) =>
            Object.assign(new User(), {
                tenantId: scope.tenantId,
                id: command.input.userId,
                isActive: true,
                type: UserType.USER
            })
        )
        commands.execute.mockImplementation((command: ResolveExecutionIdentityCommand) => resolver.execute(command))
        skill = Object.assign(new ManagedSkill(), skillRecord(scope), {
            id: randomUUID(),
            maintainerId: authorId,
            reviewerIds: [reviewerId]
        })
        const specification: SkillEvaluationSuiteInput = {
            requestId: randomUUID(),
            expectedRevision: 1,
            interpreter: 'python3',
            entrypoint: 'scripts/run.py',
            cases: [{ key: 'one', input: '{"value":1}', expected: '{"answer":"PRIVATE_EXPECTED"}' }]
        }
        suite = Object.assign(new ManagedSkillEvaluationSuite(), {
            ...scope,
            id: randomUUID(),
            skillId: skill.id,
            requestId: specification.requestId,
            evaluatorId: reviewerId,
            specification,
            hash: skillBytesHash(JSON.stringify(specification))
        })
        suites.findOneBy.mockImplementation(async (where) =>
            where.id === suite.id &&
            where.skillId === skill.id &&
            where.tenantId === scope.tenantId &&
            where.organizationId === scope.organizationId
                ? suite
                : null
        )
        bundle = await assembleSkillPackage(skill.source, async (path) => ({
            executable: false,
            content: Buffer.from(
                path === '.skill-package.json'
                    ? JSON.stringify({ schemaVersion: 1, runtimeFiles: ['SKILL.md', 'scripts/run.py'] })
                    : path === 'SKILL.md'
                      ? '---\nname: fixture\ndescription: fixture\n---\nRun the script'
                      : 'print(1)'
            )
        }))
        get.mockResolvedValue(skill)
        jobs.getActionHealth.mockResolvedValue({ available: true })
        files.uploadBuffer.mockImplementation(async ({ buffer, folder, fileName }) => {
            buffers.set(`${folder}/${fileName}`, buffer)
            return {}
        })
        files.readBuffer.mockImplementation(async ({ filePath }) => {
            const buffer = buffers.get(filePath)
            if (!buffer) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
            return { buffer }
        })
        jobs.run.mockImplementation(async (input: SandboxJobRunInput) => {
            expect(RequestContext.currentUserId()).toBe(reviewerId)
            const buffer = Buffer.from(JSON.stringify({ completed: true, value: { answer: 'PRIVATE_EXPECTED' } }))
            const filePath = `${input.outputs[0].destination.folder}/result.json`
            buffers.set(filePath, buffer)
            return {
                id: randomUUID(),
                status: 'succeeded',
                outputs: [
                    {
                        path: 'result.json',
                        sha256: skillBytesHash(buffer),
                        size: buffer.length,
                        reference: { ...input.outputs[0].destination, filePath }
                    }
                ]
            }
        })
        service = new SkillEvaluationService(
            suites as never,
            {
                get,
                scope: () => ({
                    tenantId: RequestContext.currentTenantId(),
                    organizationId: RequestContext.getOrganizationId()
                })
            } as never,
            commands as never,
            jobs as never,
            files as never,
            access as never
        )
    })

    it('restores the independent identity and sends only package bytes plus each input to the sandbox', async () => {
        const result = await evaluate(bundle)
        expect(result.outcomes.map(({ variant, passed }) => ({ variant, passed }))).toEqual([
            { variant: 'baseline', passed: true },
            { variant: 'candidate', passed: true }
        ])
        expect(commands.execute).toHaveBeenCalledWith(
            new ResolveExecutionIdentityCommand({ ...scope, kind: 'user', userId: reviewerId })
        )
        const requests = jobs.run.mock.calls.map(([input]) => input)
        expect(JSON.stringify(requests)).not.toContain('PRIVATE_EXPECTED')
        expect(requests[0].scope).toMatchObject({ ...scope, userId: reviewerId, businessResourceId: changeId })
        expect(requests[0].payload).toEqual({
            interpreter: 'python3',
            entrypoint: 'scripts/run.py',
            input: '{"value":1}'
        })
        expect(files.uploadBuffer).toHaveBeenCalledTimes(1)
        expect(files.uploadBuffer.mock.calls[0][0]).toMatchObject({ catalog: 'users', userId: reviewerId })
        expect(JSON.stringify(result)).not.toContain('PRIVATE_EXPECTED')
        await within(async () => {
            await service.evaluate(skill, suite.id, changeId, { candidate: bundle })
            expect(RequestContext.currentUserId()).toBe(authorId)
        })
    })

    it('reuses stable job identities on retry and isolates baseline from candidate', async () => {
        await evaluate(bundle)
        await evaluate(bundle)
        const keys = jobs.run.mock.calls.map(([input]) => input.idempotencyKey)
        expect(keys[0]).toBe(keys[2])
        expect(keys[1]).toBe(keys[3])
        expect(keys[0]).not.toBe(keys[1])
        expect(commands.execute).toHaveBeenCalledTimes(2)
    })

    it.each([false, true])(
        'reports failed comparisons without returning actual or expected answers (completed=%s)',
        async (completed) => {
            jobs.run.mockImplementation(async (input) => {
                const buffer = Buffer.from(JSON.stringify({ completed, value: { answer: 'WRONG' } })),
                    filePath = 'output'
                buffers.set(filePath, buffer)
                return {
                    id: 'job',
                    status: 'succeeded',
                    outputs: [
                        {
                            path: 'result.json',
                            sha256: skillBytesHash(buffer),
                            size: buffer.length,
                            reference: { filePath }
                        }
                    ]
                }
            })
            expect((await evaluate()).outcomes[0]).toMatchObject({ passed: false, variant: 'candidate' })
        }
    )

    it('denies removed evaluators, mutated suites and revoked identities before running code', async () => {
        skill.reviewerIds = []
        await expect(evaluate()).rejects.toMatchObject({ response: { code: 'skill_independent_evaluator_required' } })
        skill.reviewerIds = [reviewerId]
        suite.hash = 'tampered'
        await expect(evaluate()).rejects.toMatchObject({ response: { code: 'skill_suite_changed' } })
        suite.hash = skillBytesHash(JSON.stringify(suite.specification))
        commands.execute.mockRejectedValueOnce(new Error('revoked'))
        await expect(evaluate()).rejects.toThrow('revoked')
        expect(jobs.run).not.toHaveBeenCalled()
    })

    it('fails closed when the Action/runtime is unavailable or Project access has been revoked', async () => {
        jobs.getActionHealth.mockResolvedValue({ available: false, reason: 'missing action' })
        await expect(evaluate()).rejects.toMatchObject({ response: { code: 'skill_evaluator_unavailable' } })
        access.assertCanUse.mockRejectedValueOnce(new Error('Project archived'))
        await expect(evaluate()).rejects.toThrow('Project archived')
        expect(jobs.run).not.toHaveBeenCalled()
        expect(files.uploadBuffer).not.toHaveBeenCalled()
    })

    it.each(['missing', 'hash', 'json'] as const)('rejects %s output evidence', async (failure) => {
        jobs.run.mockImplementation(async () => {
            const buffer = Buffer.from(failure === 'json' ? 'not JSON' : '{}')
            buffers.set('out', buffer)
            return {
                id: 'job',
                status: 'succeeded',
                outputs:
                    failure === 'missing'
                        ? []
                        : [
                              {
                                  path: 'result.json',
                                  sha256: failure === 'hash' ? 'wrong' : skillBytesHash(buffer),
                                  size: buffer.length,
                                  reference: { filePath: 'out' }
                              }
                          ]
            }
        })
        await expect(evaluate()).rejects.toMatchObject({
            response: {
                code:
                    failure === 'missing'
                        ? 'skill_evaluator_output_missing'
                        : failure === 'hash'
                          ? 'skill_evaluator_output_changed'
                          : 'skill_evaluator_output_invalid'
            }
        })
    })
})
