import { installGovernanceTestAuthentication } from './skill-governance-http.test-fixture'
import { ForbiddenException, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { randomUUID } from 'node:crypto'
import { SkillImprovementController } from './skill-improvement.controller'
import { SkillImprovementService } from './skill-improvement.service'
import { SkillGovernanceController } from './skill-governance.controller'
import { SkillGovernanceService } from './skill-governance.service'

describe('skill feedback and candidate HTTP boundary', () => {
    let app: INestApplication, base: string
    let authenticationAttempts: string[]
    const service = {
        myRequests: jest.fn(),
        recentReads: jest.fn(),
        submitFeedback: jest.fn(),
        triage: jest.fn(),
        skillRequests: jest.fn(),
        author: jest.fn()
    }
    const id = randomUUID()
    const feedback = () => ({
        requestKey: randomUUID(),
        projectId: randomUUID(),
        skillId: id,
        executionId: randomUUID(),
        versionId: 'v1',
        summary: '  Add centimeters  ',
        expected: ' 123 cm ',
        actual: 'Only meters',
        share: 'summary_and_execution_reference'
    })
    const author = () => ({
        requestId: randomUUID(),
        expectedRevision: 1,
        improvementRequestIds: [randomUUID()],
        files: [{ path: 'SKILL.md', content: 'Updated' }]
    })
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [SkillGovernanceController, SkillImprovementController],
            providers: [
                { provide: SkillImprovementService, useValue: service },
                { provide: SkillGovernanceService, useValue: {} }
            ]
        }).compile()
        app = module.createNestApplication()
        authenticationAttempts = installGovernanceTestAuthentication(app)
        await app.listen(0, '127.0.0.1')
        base = `${await app.getUrl()}/skills/governance`
    })
    afterAll(async () => {
        await app?.close()
    })
    beforeEach(() => {
        jest.resetAllMocks()
        authenticationAttempts.length = 0
        for (const method of Object.values(service)) method.mockResolvedValue({ ok: true })
    })
    const post = (path: string, body: object, auth = 'Bearer fixture') =>
        fetch(base + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: auth },
            body: JSON.stringify(body)
        })
    const get = (path: string) => fetch(base + path, { headers: { Authorization: 'Bearer fixture' } })
    it.each(['Bearer fixture', 'Basic fixture'])(
        'authenticates feedback and management actions once using %s',
        async (authorization) => {
            for (const [path, input, method] of [
                ['/requests', feedback(), service.submitFeedback],
                [
                    `/requests/${id}/triage`,
                    { expectedRevision: 1, kind: 'capability_gap', summary: 'Add cm' },
                    service.triage
                ],
                [`/${id}/author`, author(), service.author]
            ] as const) {
                authenticationAttempts.length = 0
                expect((await post(path, input, authorization)).status).toBe(201)
                expect(authenticationAttempts).toEqual(authorization.startsWith('Bearer') ? ['jwt'] : ['jwt', 'basic'])
                expect(method).toHaveBeenCalledTimes(1)
            }
        }
    )
    it('rejects unauthenticated management writes as well as feedback', async () => {
        expect(
            (
                await post(
                    `/requests/${id}/triage`,
                    { expectedRevision: 1, kind: 'capability_gap', summary: 'Add cm' },
                    ''
                )
            ).status
        ).toBe(401)
        expect((await post(`/${id}/author`, author(), 'Basic invalid')).status).toBe(401)
        expect(service.triage).not.toHaveBeenCalled()
        expect(service.author).not.toHaveBeenCalled()
    })
    it('requires authentication and preserves a domain permission denial', async () => {
        expect((await post('/requests', feedback(), '')).status).toBe(401)
        expect(service.submitFeedback).not.toHaveBeenCalled()
        service.submitFeedback.mockRejectedValue(new ForbiddenException({ code: 'project_access_denied' }))
        const response = await post('/requests', feedback())
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ code: 'project_access_denied' })
    })
    it('normalizes feedback while requiring exact execution IDs and explicit sharing', async () => {
        const body = feedback()
        expect((await post('/requests', body)).status).toBe(201)
        expect(service.submitFeedback).toHaveBeenCalledWith({ ...body, summary: 'Add centimeters', expected: '123 cm' })
        service.submitFeedback.mockClear()
        for (const invalid of [
            { ...body, tenantId: randomUUID() },
            { ...body, submittedById: randomUUID() },
            { ...body, executionId: 'model supplied' },
            { ...body, share: 'all' },
            { ...body, summary: ' ' }
        ]) {
            const response = await post('/requests', invalid)
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ code: 'skill_request_invalid' })
        }
        expect(service.submitFeedback).not.toHaveBeenCalled()
    })
    it('validates triage ID, revision, kind and assignment scope', async () => {
        const body = { expectedRevision: 1, kind: 'capability_gap', summary: '  Add cm  ' }
        expect((await post(`/requests/${id}/triage`, body)).status).toBe(201)
        expect(service.triage).toHaveBeenCalledWith(id, { ...body, summary: 'Add cm' })
        service.triage.mockClear()
        for (const invalid of [
            { ...body, expectedRevision: 0 },
            { ...body, kind: 'auto_approve' },
            { ...body, deliveryBindingId: 'invalid' },
            { ...body, userId: randomUUID() }
        ])
            expect((await post(`/requests/${id}/triage`, invalid)).status).toBe(400)
        expect((await post('/requests/invalid/triage', body)).status).toBe(400)
        expect(service.triage).not.toHaveBeenCalled()
    })
    it('rejects unsafe candidate paths and client supplied repository/identity overrides', async () => {
        const body = author()
        expect((await post(`/${id}/author`, body)).status).toBe(201)
        expect(service.author).toHaveBeenCalledWith(id, body)
        service.author.mockClear()
        for (const invalid of [
            { ...body, files: [{ path: '../secret', content: 'x' }] },
            { ...body, source: {} },
            { ...body, requestId: 'not-uuid' },
            { ...body, expectedRevision: 0 },
            { ...body, improvementRequestIds: ['invalid'] },
            { ...body, files: [] }
        ])
            expect((await post(`/${id}/author`, invalid)).status).toBe(400)
        expect(service.author).not.toHaveBeenCalled()
    })
    it('routes mine, reads and request pages alongside the existing skill detail route', async () => {
        expect((await get('/requests/mine')).status).toBe(200)
        expect(service.myRequests).toHaveBeenCalled()
        expect((await get(`/reads/${id}`)).status).toBe(200)
        expect(service.recentReads).toHaveBeenCalledWith(id)
        expect((await get(`/${id}/requests`)).status).toBe(200)
        expect(service.skillRequests).toHaveBeenLastCalledWith(id, 1, 20)
        expect((await get(`/${id}/requests?page=2&pageSize=5`)).status).toBe(200)
        expect(service.skillRequests).toHaveBeenLastCalledWith(id, 2, 5)
        service.skillRequests.mockClear()
        for (const query of ['page=0', 'pageSize=101', 'page=invalid', 'tenantId=other'])
            expect((await get(`/${id}/requests?${query}`)).status).toBe(400)
        expect(service.skillRequests).not.toHaveBeenCalled()
    })
})
