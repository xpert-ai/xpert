import { ForbiddenException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { SkillEvaluationSuiteInput } from '@xpert-ai/contracts'
import { XpertProject } from '../../../../xpert-project/entities/project.entity'
import { XpertProjectAccessService } from '../../../../xpert-project/services/project-access.service'
import { noAssistantPrincipal } from '../../../../xpert/assistant-principal/testing/no-assistant-principal.fixture'
import { ManagedSkill, ManagedSkillEvaluationSuite } from '../../skill-governance.entities'
import { SkillGovernanceService } from '../../skill-governance.service'
import { skillRecord } from '../../skill-governance.test-fixture'
import { FreezeSkillEvaluationSuiteCommand } from '../index'
import { FreezeSkillEvaluationSuiteHandler } from './freeze-skill-evaluation-suite.handler'

describe('independent evaluation suite freezing', () => {
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() }
    const reviewerId = randomUUID(),
        otherReviewerId = randomUUID()
    const rows = new Map<string, ManagedSkillEvaluationSuite>()
    const skills = { findOneBy: jest.fn(), findOne: jest.fn(), update: jest.fn() }
    const suites = { findOneBy: jest.fn(), save: jest.fn(), create: jest.fn(), manager: { transaction: jest.fn() } }
    const projects = { findOne: jest.fn() },
        members = { findOne: jest.fn() }
    let skill: ManagedSkill, project: XpertProject, access: XpertProjectAccessService
    let governance: SkillGovernanceService, handler: FreezeSkillEvaluationSuiteHandler
    let role: 'member' | null

    const input = (): SkillEvaluationSuiteInput => ({
        requestId: randomUUID(),
        expectedRevision: 1,
        interpreter: 'python3',
        entrypoint: 'scripts/convert.py',
        cases: [{ key: 'valid', input: '{"millimeters":"1234.5"}', expected: '{"meters":"1.234500"}' }]
    })
    const freeze = (body = input(), skillId = skill.id) =>
        handler.execute(new FreezeSkillEvaluationSuiteCommand(skillId, body))

    beforeEach(() => {
        jest.resetAllMocks()
        rows.clear()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(reviewerId)
        skill = Object.assign(new ManagedSkill(), skillRecord(scope), {
            id: randomUUID(),
            reviewerIds: [reviewerId, otherReviewerId],
            draftSnapshotId: randomUUID(),
            publishedVersionId: 'SKILL-EVO-existing',
            evaluationSuiteId: null
        })
        project = Object.assign(new XpertProject(), {
            ...scope,
            id: skill.engineeringProjectId,
            ownerId: randomUUID(),
            status: 'active'
        })
        role = 'member'
        skills.findOneBy.mockImplementation(async ({ id, tenantId, organizationId }) =>
            id === skill.id && tenantId === scope.tenantId && organizationId === scope.organizationId ? skill : null
        )
        skills.findOne.mockResolvedValue(skill)
        skills.update.mockImplementation(async (_where, patch) => Object.assign(skill, patch))
        suites.findOneBy.mockImplementation(async ({ requestId }) => rows.get(requestId) ?? null)
        suites.create.mockImplementation((value) =>
            Object.assign(new ManagedSkillEvaluationSuite(), { id: randomUUID() }, value)
        )
        suites.save.mockImplementation(async (row: ManagedSkillEvaluationSuite) => {
            rows.set(row.requestId, row)
            return row
        })
        suites.manager.transaction.mockImplementation(async (run) =>
            run({
                getRepository: (entity: unknown) => {
                    if (entity === ManagedSkill) return skills
                    if (entity === ManagedSkillEvaluationSuite) return suites
                    throw new Error('Unexpected repository')
                }
            })
        )
        projects.findOne.mockResolvedValue(project)
        members.findOne.mockImplementation(async () => (role ? { role } : null))
        access = new XpertProjectAccessService(projects as never, members as never, {} as never, noAssistantPrincipal)
        governance = new SkillGovernanceService(
            skills as never,
            {} as never,
            members as never,
            access,
            {} as never,
            {} as never,
            {} as never
        )
        handler = new FreezeSkillEvaluationSuiteHandler(suites as never, governance, access)
    })
    afterEach(() => jest.restoreAllMocks())

    it('freezes criteria privately and returns only a receipt with its resulting revision', async () => {
        const body = input(),
            before = { ...skill }
        const receipt = await freeze(body)
        expect(receipt).toEqual({
            id: expect.any(String),
            hash: expect.stringMatching(/^[a-f0-9]{64}$/),
            count: 1,
            evaluatorId: reviewerId,
            revision: 2
        })
        expect(rows.get(body.requestId)).toMatchObject({ ...scope, skillId: skill.id, specification: body })
        expect(rows.get(body.requestId)?.specification).not.toBe(body)
        expect(skill).toMatchObject({
            source: before.source,
            draftSnapshotId: before.draftSnapshotId,
            publishedVersionId: before.publishedVersionId,
            evaluationSuiteId: receipt.id,
            revision: 2
        })
        expect(governance.summary(skill)).toMatchObject({ evaluationSuiteId: receipt.id })
        expect(governance.summary(skill)).not.toHaveProperty('specification')
        expect(skills.findOne).toHaveBeenCalledWith({
            where: { ...scope, id: skill.id },
            lock: { mode: 'pessimistic_write' }
        })
        expect(suites.findOneBy).toHaveBeenCalledWith({ ...scope, skillId: skill.id, requestId: body.requestId })
        expect(skills.update).toHaveBeenCalledWith(
            { ...scope, id: skill.id },
            { evaluationSuiteId: receipt.id, revision: 2 }
        )
    })

    it('denies the maintainer even when also assigned as a reviewer', async () => {
        skill.maintainerId = reviewerId
        await expect(freeze()).rejects.toMatchObject({ response: { code: 'skill_independent_evaluator_required' } })
        expect(suites.manager.transaction).not.toHaveBeenCalled()
    })

    it('does not let Project ownership replace the assigned independent reviewer role', async () => {
        project.ownerId = reviewerId
        skill.reviewerIds = [otherReviewerId]
        await expect(freeze()).rejects.toMatchObject({ response: { code: 'skill_independent_evaluator_required' } })
        expect(suites.save).not.toHaveBeenCalled()
    })

    it('requires current Project access even for an assigned reviewer', async () => {
        role = null
        await expect(freeze()).rejects.toBeInstanceOf(ForbiddenException)
        expect(suites.manager.transaction).not.toHaveBeenCalled()
        role = 'member'
        project.status = 'archived'
        await expect(freeze()).rejects.toBeInstanceOf(ForbiddenException)
    })

    it.each(['reviewer', 'maintainer', 'membership', 'archived'] as const)(
        'rechecks %s changes after waiting for the lock',
        async (change) => {
            skills.findOne.mockImplementationOnce(async () => {
                if (change === 'reviewer') skill.reviewerIds = []
                else if (change === 'maintainer') skill.maintainerId = reviewerId
                else if (change === 'archived') project.status = 'archived'
                else role = null
                return skill
            })
            await expect(freeze()).rejects.toBeInstanceOf(ForbiddenException)
            expect(suites.save).not.toHaveBeenCalled()
        }
    )

    it('rejects deleted, foreign-tenant and foreign-organization skills', async () => {
        await expect(freeze(input(), randomUUID())).rejects.toMatchObject({
            response: { code: 'managed_skill_not_found' }
        })
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(randomUUID())
        await expect(freeze()).rejects.toMatchObject({ response: { code: 'managed_skill_not_found' } })
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(randomUUID())
        await expect(freeze()).rejects.toMatchObject({ response: { code: 'managed_skill_not_found' } })
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId)
        skills.findOne.mockResolvedValueOnce(null)
        await expect(freeze()).rejects.toMatchObject({ response: { code: 'managed_skill_not_found' } })
        expect(suites.save).not.toHaveBeenCalled()
    })

    it('replays an old receipt without changing the active suite or revision', async () => {
        const body = input(),
            first = await freeze(body)
        expect(await freeze(body)).toEqual(first)
        const second = await freeze({ ...input(), expectedRevision: 2 })
        expect(await freeze(body)).toEqual(first)
        expect(skill).toMatchObject({ evaluationSuiteId: second.id, revision: 3 })
        expect(rows.size).toBe(2)
        expect(suites.save).toHaveBeenCalledTimes(2)
        expect(skills.update).toHaveBeenCalledTimes(2)
    })

    it('rejects a reused request ID with changed content, revision or evaluator', async () => {
        const body = input()
        await freeze(body)
        for (const changed of [
            { ...body, entrypoint: 'scripts/other.py' },
            { ...body, expectedRevision: 2 }
        ])
            await expect(freeze(changed)).rejects.toMatchObject({ response: { code: 'skill_suite_request_conflict' } })
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(otherReviewerId)
        await expect(freeze(body)).rejects.toMatchObject({ response: { code: 'skill_suite_request_conflict' } })
        expect(suites.save).toHaveBeenCalledTimes(1)
    })

    it('rejects stale edits instead of replacing the current suite', async () => {
        const first = await freeze()
        await expect(freeze()).rejects.toMatchObject({ response: { code: 'skill_draft_revision_conflict' } })
        expect(skill).toMatchObject({ evaluationSuiteId: first.id, revision: 2 })
        expect(rows.size).toBe(1)
    })

    it('preserves hashes after JSONB reorders properties and rejects persisted tampering', async () => {
        const body = input(),
            first = await freeze(body),
            row = rows.get(body.requestId)!
        row.specification = {
            cases: body.cases.map(({ key, input, expected }) => ({ expected, input, key })),
            entrypoint: body.entrypoint,
            interpreter: body.interpreter,
            expectedRevision: body.expectedRevision,
            requestId: body.requestId
        }
        expect(await freeze(body)).toEqual(first)
        row.specification.cases[0].expected = '{"meters":"incorrect"}'
        await expect(freeze(body)).rejects.toMatchObject({ response: { code: 'skill_suite_changed' } })
        row.specification = { ...body, entrypoint: '../outside.py' }
        await expect(freeze(body)).rejects.toMatchObject({ response: { code: 'skill_suite_changed' } })
        expect(skills.update).toHaveBeenCalledTimes(1)
    })

    it('enforces the byte limit before entering a write transaction', async () => {
        const body = input()
        body.cases[0].expected = JSON.stringify('中'.repeat(1500000))
        await expect(freeze(body)).rejects.toMatchObject({ response: { code: 'skill_evaluation_suite_too_large' } })
        expect(suites.manager.transaction).not.toHaveBeenCalled()
    })
})
