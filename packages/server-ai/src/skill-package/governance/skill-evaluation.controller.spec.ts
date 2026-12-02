import { CapabilityVersionEntity } from '../../agent-evolution/entities/evolution.entities'
import { SkillEvaluationService } from './skill-evaluation.service'
import { SkillDeliveryPreparationService } from './skill-delivery-preparation.service'
import { type INestApplication } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { SubmitSkillChangeHandler } from './commands/handlers/submit-skill-change.handler'
import { SubmitSkillChangeCommand } from './commands/index'
import { FreezeSkillEvaluationSuiteHandler } from './commands/handlers/freeze-skill-evaluation-suite.handler'
import { FreezeSkillEvaluationSuiteCommand } from './commands/index'
import { SkillEvaluationController } from './skill-evaluation.controller'
import { SkillGovernanceService } from './skill-governance.service'
import { ManagedSkillEvaluationSuite } from './skill-governance.entities'
import { skillGovernanceError } from './skill-governance.errors'
import { installGovernanceTestAuthentication } from './skill-governance-http.test-fixture'

describe('evaluation suite HTTP boundary', () => {
    let app: INestApplication, base: string, authenticationAttempts: string[]
    let execute: jest.SpyInstance
    let submit: jest.SpyInstance
    const skillId = randomUUID(),
        evaluatorId = randomUUID()
    const receipt = { id: randomUUID(), hash: 'a'.repeat(64), count: 1, evaluatorId, revision: 2 }
    const input = () => ({
        requestId: randomUUID(),
        expectedRevision: 1,
        interpreter: 'python3',
        entrypoint: 'scripts/convert.py',
        cases: [{ key: 'valid', input: '{"millimeters":"1234.5"}', expected: '{"meters":"1.234500"}' }]
    })
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            imports: [CqrsModule],
            controllers: [SkillEvaluationController],
            providers: [
                FreezeSkillEvaluationSuiteHandler,
                SubmitSkillChangeHandler,
                ...[SkillEvaluationService, SkillDeliveryPreparationService].map((provide) => ({
                    provide,
                    useValue: {}
                })),
                { provide: getRepositoryToken(CapabilityVersionEntity), useValue: {} },
                { provide: getRepositoryToken(ManagedSkillEvaluationSuite), useValue: {} },
                { provide: SkillGovernanceService, useValue: {} },
                { provide: XpertProjectAccessService, useValue: {} }
            ]
        }).compile()
        app = module.createNestApplication()
        authenticationAttempts = installGovernanceTestAuthentication(app)
        await app.listen(0, '127.0.0.1')
        base = `${await app.getUrl()}/skills/governance`
        execute = jest.spyOn(module.get(FreezeSkillEvaluationSuiteHandler), 'execute')
        submit = jest.spyOn(module.get(SubmitSkillChangeHandler), 'execute')
    })
    afterAll(async () => {
        await app?.close()
        jest.restoreAllMocks()
    })
    beforeEach(() => {
        execute.mockReset().mockResolvedValue(receipt)
        submit.mockReset().mockResolvedValue({ changeId: `EVO-${skillId}`, status: 'preparing' })
        authenticationAttempts.length = 0
    })
    const post = (body: object, id: string = skillId, authorization = 'Bearer fixture') =>
        fetch(`${base}/${id}/evaluation-suites`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: authorization },
            body: JSON.stringify(body)
        })

    it('validates and dispatches change submissions without accepting runtime authority', async () => {
        const body = { requestId: randomUUID(), expectedRevision: 2 }
        const send = (input: object, token = 'Bearer fixture') =>
            fetch(`${base}/${skillId}/changes`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: token },
                body: JSON.stringify(input)
            })
        const response = await send(body)
        expect(response.status).toBe(201)
        expect(await response.json()).toMatchObject({ status: 'preparing' })
        expect(submit).toHaveBeenCalledWith(new SubmitSkillChangeCommand(skillId, { ...body, requestIds: [] }))
        submit.mockClear()
        expect((await send(body, '')).status).toBe(401)
        for (const invalid of [
            { ...body, expectedRevision: 0 },
            { ...body, requestIds: ['invalid'] },
            { ...body, work: {} },
            { ...body, userId: evaluatorId },
            { ...body, candidateInput: {} }
        ])
            expect((await send(invalid)).status).toBe(400)
        expect(submit).not.toHaveBeenCalled()
    })

    it.each(['Bearer fixture', 'Basic fixture'])(
        'uses global authentication once and real CommandBus dispatch for %s',
        async (credential) => {
            const body = input(),
                response = await post(body, skillId, credential)
            expect(response.status).toBe(201)
            expect(await response.json()).toEqual(receipt)
            expect(authenticationAttempts).toEqual(credential.startsWith('Bearer') ? ['jwt'] : ['jwt', 'basic'])
            expect(execute).toHaveBeenCalledWith(
                new FreezeSkillEvaluationSuiteCommand(skillId, { ...body, interpreter: 'python3' })
            )
            expect(execute).toHaveBeenCalledTimes(1)
        }
    )

    it.each(['', 'Bearer invalid', 'Basic invalid'])(
        'rejects unauthenticated requests (%s) before dispatch',
        async (credential) => {
            expect((await post(input(), skillId, credential)).status).toBe(401)
            expect(execute).not.toHaveBeenCalled()
        }
    )

    it('validates IDs, JSON cases, paths, interpreter and revisions before domain work', async () => {
        const body = input()
        expect((await post(body, 'not-a-uuid')).status).toBe(400)
        for (const invalid of [
            { ...body, requestId: 'not-a-uuid' },
            { ...body, expectedRevision: 0 },
            { ...body, expectedRevision: 1.5 },
            { ...body, expectedRevision: '1' },
            { ...body, interpreter: 'bash' },
            { ...body, entrypoint: '../outside.py' },
            { ...body, entrypoint: '/etc/passwd' },
            { ...body, cases: [] },
            { ...body, cases: [...body.cases, ...body.cases] },
            { ...body, cases: Array.from({ length: 51 }, (_, index) => ({ ...body.cases[0], key: `case${index}` })) },
            { ...body, cases: [{ ...body.cases[0], input: 'not JSON' }] },
            { ...body, cases: [{ ...body.cases[0], expected: 'not JSON' }] },
            { ...body, cases: [{ ...body.cases[0], key: '../output' }] },
            { ...body, cases: [{ ...body.cases[0], passed: true }] }
        ]) {
            const response = await post(invalid)
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ code: 'skill_request_invalid' })
        }
        expect(execute).not.toHaveBeenCalled()
    })

    it('does not accept client authority or a precomputed success/hash', async () => {
        for (const extra of [
            { tenantId: randomUUID() },
            { organizationId: randomUUID() },
            { evaluatorId },
            { userId: evaluatorId },
            { hash: receipt.hash },
            { passed: true }
        ])
            expect((await post({ ...input(), ...extra })).status).toBe(400)
        expect(execute).not.toHaveBeenCalled()
    })

    it.each([
        ['skill_independent_evaluator_required', 403],
        ['skill_draft_revision_conflict', 409],
        ['skill_suite_request_conflict', 409],
        ['skill_suite_changed', 409]
    ] as const)('preserves domain error %s', async (code, status) => {
        execute.mockRejectedValueOnce(skillGovernanceError(code))
        const response = await post(input())
        expect(response.status).toBe(status)
        expect(await response.json()).toMatchObject({ code })
    })
})
