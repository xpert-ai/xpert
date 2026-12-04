import { Test } from '@nestjs/testing'
import { type INestApplication, ForbiddenException } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import { SkillRequestController } from './skill-request.controller'
import { SkillImprovementController } from './skill-improvement.controller'
import { SkillGovernanceController } from './skill-governance.controller'
import { SkillRequestService } from './skill-request.service'
import { SkillImprovementService } from './skill-improvement.service'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillSnapshotStore } from './snapshot-store.service'
import { AdoptSkillVersionHandler } from './commands/handlers/adopt-skill-version.handler'
import { AdoptSkillVersionCommand } from './commands/index'
import { CapabilityVersionEntity } from '../../agent-evolution/entities/evolution.entities'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { installGovernanceTestAuthentication } from './skill-governance-http.test-fixture'

describe('skill adoption and user verification HTTP boundary', () => {
    let app: INestApplication, base: string, attempts: string[], adopt: jest.SpyInstance
    const id = randomUUID(),
        projectId = randomUUID()
    const service = { mine: jest.fn(), choose: jest.fn(), verify: jest.fn(), verificationExecutions: jest.fn() }
    const adoption = () => ({ requestId: randomUUID(), projectId, versionId: 'v2', expectedRevision: 0 })
    const verification = () => ({
        expectedRevision: 3,
        executionId: randomUUID(),
        versionId: 'v2',
        verdict: 'confirmed',
        summary: ' Works '
    })
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            imports: [CqrsModule],
            controllers: [SkillRequestController, SkillImprovementController, SkillGovernanceController],
            providers: [
                AdoptSkillVersionHandler,
                { provide: SkillRequestService, useValue: service },
                ...[SkillImprovementService, SkillGovernanceService, SkillSnapshotStore, XpertProjectAccessService].map(
                    (provide) => ({ provide, useValue: {} })
                ),
                { provide: getRepositoryToken(CapabilityVersionEntity), useValue: {} }
            ]
        }).compile()
        app = module.createNestApplication()
        attempts = installGovernanceTestAuthentication(app)
        await app.listen(0, '127.0.0.1')
        base = `${await app.getUrl()}/skills/governance`
        adopt = jest.spyOn(module.get(AdoptSkillVersionHandler), 'execute')
    })
    afterAll(async () => {
        await app?.close()
        jest.restoreAllMocks()
    })
    beforeEach(() => {
        jest.resetAllMocks()
        attempts.length = 0
        adopt.mockResolvedValue({ id })
        Object.values(service).forEach((fn) => fn.mockResolvedValue({ ok: true }))
    })
    const post = (path: string, body: object, credential = 'Bearer fixture') =>
        fetch(base + path, {
            method: 'POST',
            headers: { Authorization: credential, 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        })
    const get = (path: string, credential = 'Bearer fixture') =>
        fetch(base + path, { headers: { Authorization: credential } })
    it.each(['Bearer fixture', 'Basic fixture'])(
        'uses default authentication and real command dispatch for %s',
        async (credential) => {
            const input = adoption()
            expect((await post(`/${id}/adopt`, input, credential)).status).toBe(201)
            expect(adopt).toHaveBeenCalledWith(new AdoptSkillVersionCommand(id, input))
            expect(attempts).toEqual(credential.startsWith('Bearer') ? ['jwt'] : ['jwt', 'basic'])
            expect(
                (await post(`/requests/${id}/choice`, { choice: 'defer', expectedRevision: 1 }, credential)).status
            ).toBe(201)
            expect((await post(`/requests/${id}/verify`, verification(), credential)).status).toBe(201)
            expect(service.verify).toHaveBeenCalledWith(id, expect.objectContaining({ summary: 'Works' }))
        }
    )
    it('validates adoption identity, revision and extra fields before command dispatch', async () => {
        const body = adoption()
        for (const invalid of [
            { ...body, tenantId: id },
            { ...body, expectedRevision: -1 },
            { ...body, expectedRevision: '0' },
            { ...body, requestId: 'invalid' },
            { ...body, source: {} }
        ])
            expect((await post(`/${id}/adopt`, invalid)).status).toBe(400)
        expect((await post('/invalid/adopt', body)).status).toBe(400)
        expect((await post(`/${id}/adopt`, body, '')).status).toBe(401)
        expect(adopt).not.toHaveBeenCalled()
        adopt.mockRejectedValue(new ForbiddenException({ code: 'project_editor_required' }))
        const response = await post(`/${id}/adopt`, body)
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ code: 'project_editor_required' })
    })
    it('requires an adoption receipt only for adopt, and never accepts a caller-supplied actor', async () => {
        for (const invalid of [
            { choice: 'adopt', expectedRevision: 1 },
            { choice: 'defer', expectedRevision: 1, adoption: adoption() },
            { choice: 'defer', expectedRevision: 0 },
            { choice: 'defer', expectedRevision: 1, submittedById: id }
        ])
            expect((await post(`/requests/${id}/choice`, invalid)).status).toBe(400)
        expect(service.choose).not.toHaveBeenCalled()
        for (const invalid of [
            { ...verification(), verdict: 'automatic' },
            { ...verification(), executionId: 'invalid' },
            { ...verification(), summary: ' ' },
            { ...verification(), userId: id }
        ])
            expect((await post(`/requests/${id}/verify`, invalid)).status).toBe(400)
        expect((await post(`/requests/${id}/verify`, verification(), '')).status).toBe(401)
        expect(service.verify).not.toHaveBeenCalled()
    })
    it('routes paginated mine and execution choices without shadowing skill IDs', async () => {
        expect((await get('/requests/mine')).status).toBe(200)
        expect(service.mine).toHaveBeenLastCalledWith(1, 20)
        expect((await get('/requests/mine?page=2&pageSize=5')).status).toBe(200)
        expect(service.mine).toHaveBeenLastCalledWith(2, 5)
        service.mine.mockClear()
        for (const query of ['page=0', 'pageSize=101', 'page=invalid', 'tenantId=other'])
            expect((await get(`/requests/mine?${query}`)).status).toBe(400)
        expect(service.mine).not.toHaveBeenCalled()
        expect((await get(`/requests/${id}/verification-executions`)).status).toBe(200)
        expect(service.verificationExecutions).toHaveBeenCalledWith(id)
        expect((await get(`/requests/${id}/verification-executions`, '')).status).toBe(401)
        expect((await get('/requests/invalid/verification-executions')).status).toBe(400)
    })
})
