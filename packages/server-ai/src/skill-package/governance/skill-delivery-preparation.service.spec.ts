import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { EnsureProjectDeliveryCommand } from '../../xpert-project/commands/index'
import { ResolveProjectDeliveryBindingQuery } from '../../xpert-project/queries/index'
import { SkillImprovementRequest } from './skill-governance.entities'
import { SkillDeliveryPreparationService } from './skill-delivery-preparation.service'
import { type SkillDeliveryAttempt } from '@xpert-ai/contracts'

const context = {
    actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
    projectId: randomUUID()
}
const skillId = randomUUID(),
    bindingId = randomUUID()
const repositoryId = randomUUID()
const candidate: NonNullable<SkillDeliveryAttempt['candidate']> = {
    changeRequest: {
        provider: 'gitea',
        repositoryId,
        externalId: '11',
        displayId: '#11',
        url: 'https://git.example.test/team/skills/pulls/11'
    },
    snapshotId: randomUUID(),
    artifactHash: 'a'.repeat(64),
    source: { repositoryId, commit: 'a'.repeat(40), skillPath: 'acceptance/unit' }
}

describe('write-once delivery preparation', () => {
    const manager = new DataSource({ type: 'postgres' }).manager
    const execute = jest.fn(),
        read = jest.fn(),
        select = jest.fn()
    let service: SkillDeliveryPreparationService, request: SkillImprovementRequest
    beforeEach(async () => {
        jest.restoreAllMocks()
        jest.resetAllMocks()
        select.mockResolvedValue({ id: bindingId, templateRef: 'skill_engineering.delivery@1.0.0' })
        read.mockResolvedValue({ status: 'test_failed' })
        const triage = { expectedRevision: 1, kind: 'capability_gap' as const, summary: 'Add centimeters' }
        request = Object.assign(new SkillImprovementRequest(), {
            id: randomUUID(),
            skillId,
            revision: 2,
            triage,
            changeId: null,
            deliveryAttempts: [{ id: randomUUID(), bindingId, triage, candidate: null, changeId: null }],
            deliveryHistory: []
        })
        jest.spyOn(manager, 'findOne').mockResolvedValue(request)
        jest.spyOn(manager, 'update').mockImplementation(async (_target, _criteria, partial) => {
            Object.assign(request, partial)
            return { affected: 1, raw: [], generatedMaps: [] }
        })
        const module = await Test.createTestingModule({
            providers: [
                SkillDeliveryPreparationService,
                { provide: CommandBus, useValue: { execute } },
                {
                    provide: QueryBus,
                    useValue: {
                        execute: (query: object) =>
                            query instanceof ResolveProjectDeliveryBindingQuery ? select(query) : read(query)
                    }
                }
            ]
        }).compile()
        service = module.get(SkillDeliveryPreparationService)
    })
    it('resolves the binding through QueryBus without starting or modifying a delivery', async () => {
        expect(await service.selection(context, bindingId)).toEqual({
            id: bindingId,
            templateRef: 'skill_engineering.delivery@1.0.0'
        })
        expect(select).toHaveBeenCalledWith(
            new ResolveProjectDeliveryBindingQuery(
                context,
                'skill_engineering.delivery-subject@1',
                bindingId,
                'skill_engineering.assistant-delivery@1.0.0'
            )
        )
        expect(execute).not.toHaveBeenCalled()
        expect(manager.update).not.toHaveBeenCalled()
    })
    it('reconciles prepared attempts through CommandBus while preserving legacy request identity', async () => {
        const receipt = { instanceId: randomUUID(), runId: randomUUID(), roundId: randomUUID(), revision: 2 }
        execute.mockResolvedValue(receipt)
        expect(await service.ensure(context, { id: skillId, name: 'Units' }, request)).toEqual(receipt)
        expect(execute.mock.calls[0][0]).toBeInstanceOf(EnsureProjectDeliveryCommand)
        expect(execute.mock.calls[0][0]).toMatchObject({
            context,
            input: { bindingId, objectKey: `${skillId}/${request.id}`, triggerKey: `${skillId}/${request.id}` }
        })
        request.deliveryAttempts = []
        expect(await service.ensure(context, { id: skillId, name: 'Units' }, request)).toBeNull()
        expect(execute).toHaveBeenCalledTimes(1)
    })
    it('requires the explicit rework entry before manually replacing an Assistant candidate', async () => {
        request.deliveryAttempts[0].mode = 'assistant'
        request.deliveryAttempts[0].changeId = request.changeId = `EVO-${randomUUID()}`
        await expect(service.validateCandidateRequests(manager, context, skillId, [request.id])).rejects.toMatchObject({
            response: { code: 'skill_delivery_restart_required' }
        })
        expect(manager.update).not.toHaveBeenCalled()
    })
    it('attaches one exact candidate to a triage attempt and ignores duplicate feedback IDs', async () => {
        const attemptId = request.deliveryAttempts[0].id
        await service.candidate(manager, context, skillId, [request.id, request.id], candidate)
        expect(request.deliveryAttempts).toHaveLength(1)
        expect(request.deliveryAttempts[0]).toMatchObject({ id: attemptId, candidate, changeId: null })
        expect(request.revision).toBe(3)
        await service.candidate(manager, context, skillId, [request.id], candidate)
        expect(request.revision).toBe(3)
    })
    it('preserves an old candidate in a separate attempt when reworking a failed change', async () => {
        request.deliveryAttempts[0].candidate = { ...candidate, snapshotId: randomUUID() }
        request.deliveryAttempts[0].changeId = request.changeId = `EVO-${randomUUID()}`
        const previous = structuredClone(request.deliveryAttempts[0])
        await service.candidate(manager, context, skillId, [request.id], candidate)
        expect(request.deliveryAttempts).toHaveLength(2)
        expect(request.deliveryAttempts[0]).toEqual(previous)
        expect(request.deliveryAttempts[1].candidate).toEqual(candidate)
        expect(request.deliveryAttempts[1].changeId).toBeNull()
    })
    it('denies editing feedback linked to an active evaluation before candidate authoring', async () => {
        request.deliveryAttempts[0].changeId = request.changeId = `EVO-${randomUUID()}`
        read.mockResolvedValue({ status: 'evaluating' })
        await expect(service.validateCandidateRequests(manager, context, skillId, [request.id])).rejects.toMatchObject({
            response: { code: 'skill_request_already_linked' }
        })
        expect(manager.update).not.toHaveBeenCalled()
    })
    it('allows a legacy failed request to start a new preparation without rewriting its old change link', async () => {
        request.deliveryAttempts = []
        request.changeId = `EVO-${randomUUID()}`
        const old = request.changeId
        await service.candidate(manager, context, skillId, [request.id], candidate)
        expect(request.changeId).toBe(old)
        expect(request.deliveryAttempts[0]).toMatchObject({ bindingId, candidate, changeId: null })
    })
    it('uses scoped feedback queries and rejects missing or untriaged feedback', async () => {
        jest.spyOn(manager, 'findOne').mockResolvedValue(null)
        await expect(service.validateCandidateRequests(manager, context, skillId, [request.id])).rejects.toMatchObject({
            response: { code: 'skill_request_triage_required' }
        })
        expect(manager.findOne).toHaveBeenCalledWith(SkillImprovementRequest, {
            where: {
                tenantId: context.actor.tenantId,
                organizationId: context.actor.organizationId,
                id: request.id,
                skillId
            },
            lock: { mode: 'pessimistic_write' }
        })
    })
})
