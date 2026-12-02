import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import type { ProjectPipelineContext, ProjectPipelineOperationContext } from '@xpert-ai/plugin-sdk'
import { SKILL_EVOLUTION_TARGET, type EvolutionChange, type SkillDeliveryAttempt } from '@xpert-ai/contracts'
import { getRepositoryToken } from '@nestjs/typeorm'
import { SkillImprovementRequest } from './skill-governance.entities'
import { SkillPipelineService } from './skill-pipeline.service'
import { SkillGovernanceService } from './skill-governance.service'
jest.mock('./skill-governance.service', () => ({ SkillGovernanceService: class {} }))
jest.mock('./skill-governance.entities', () => ({ SkillImprovementRequest: class {} }))
jest.mock('@xpert-ai/server-core', () => ({
    ResolveExecutionIdentityCommand: class {},
    runWithExecutionIdentity: (_identity: object, work: () => Promise<object>) => work()
}))

const context: ProjectPipelineContext = {
    actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
    projectId: randomUUID()
}
const skillId = randomUUID(),
    requestId = randomUUID(),
    objectKey = `${skillId}/${requestId}`
const triage = { expectedRevision: 1, kind: 'capability_gap' as const, summary: 'Add centimeters' }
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
const changeId = `EVO-${randomUUID()}`

describe('skill delivery before Evolution submission', () => {
    let service: SkillPipelineService
    let attempts: SkillDeliveryAttempt[]
    let change: Partial<EvolutionChange>
    let linkedChange: string | null
    let projectId: string
    const request = () => ({
        id: requestId,
        skillId,
        changeId: linkedChange,
        deliveryAttempts: attempts,
        deliveryHistory: [],
        feedback: { summary: 'Add centimeters' },
        triage,
        adoptionChoice: null,
        adoptedVersionId: null,
        verification: null
    })
    beforeEach(async () => {
        attempts = [{ id: randomUUID(), bindingId: randomUUID(), triage, candidate: null, changeId: null }]
        linkedChange = null
        projectId = context.projectId
        change = {
            changeId,
            targetId: SKILL_EVOLUTION_TARGET,
            status: 'preparing',
            candidateInput: { skillId, requestIds: [requestId], snapshotId: candidate.snapshotId }
        }
        const module = await Test.createTestingModule({
            providers: [
                SkillPipelineService,
                {
                    provide: SkillGovernanceService,
                    useValue: {
                        scope: () => context.actor,
                        get: async () => ({ id: skillId, engineeringProjectId: projectId })
                    }
                },
                {
                    provide: getRepositoryToken(SkillImprovementRequest),
                    useValue: { manager: {}, findOneBy: async () => request() }
                },
                { provide: QueryBus, useValue: { execute: async () => change } },
                { provide: CommandBus, useValue: { execute: async () => ({}) } }
            ]
        }).compile()
        service = module.get(SkillPipelineService)
    })
    const operation = async (service: SkillPipelineService): Promise<ProjectPipelineOperationContext> => ({
        ...context,
        subjects: [await service.resolve(context, objectKey)],
        inputs: {},
        parameters: {},
        idempotencyKey: randomUUID(),
        work: {
            operationId: randomUUID(),
            instanceId: randomUUID(),
            runId: randomUUID(),
            roundId: randomUUID(),
            nodeInstanceId: randomUUID(),
            generation: 1,
            inputDigest: 'a'.repeat(64)
        }
    })
    it('keeps an Assistant subject stable while triage is produced, and defers non-skill problems', async () => {
        attempts[0].mode = 'assistant'
        attempts[0].triage = null
        const op = await operation(service)
        expect((await service.observe(op, 'feedback')).status).toBe('pending')
        attempts[0].triage = { expectedRevision: 2, kind: 'data', summary: 'Correct the source data' }
        expect(await service.resolve(context, objectKey)).toEqual(op.subjects[0])
        const result = await service.observe(op, 'feedback')
        if (result.status !== 'succeeded') throw new Error('Expected triage evidence')
        expect(await service.read(context, result.outputs.result)).toMatchObject({ outcome: 'deferred' })
    })
    it('starts at triage, records a PR before evaluation and retains the same subject throughout submission', async () => {
        const op = await operation(service)
        const feedback = await service.observe(op, 'feedback')
        expect(feedback.status).toBe('succeeded')
        expect((await service.observe(op, 'candidate')).status).toBe('pending')
        attempts[0].candidate = candidate
        const prepared = await service.observe(op, 'candidate')
        expect(prepared.status).toBe('succeeded')
        expect((await service.observe(op, 'evaluation')).status).toBe('pending')
        attempts[0].changeId = changeId
        linkedChange = changeId
        expect(await service.resolve(context, objectKey)).toEqual(op.subjects[0])
        expect(await service.observe(op, 'candidate')).toEqual(prepared)
        if (feedback.status !== 'succeeded' || prepared.status !== 'succeeded') throw new Error('Expected evidence')
        await expect(service.read(context, feedback.outputs.result)).resolves.toMatchObject({ stage: 'feedback' })
        await expect(service.read(context, prepared.outputs.result)).resolves.toMatchObject({ stage: 'candidate' })
    })
    it('does not let a later candidate replace a completed fact or authorize a stale worker', async () => {
        attempts[0].candidate = candidate
        const op = await operation(service)
        const evidence = await service.observe(op, 'candidate')
        attempts.push({ ...attempts[0], id: randomUUID(), candidate: { ...candidate, snapshotId: randomUUID() } })
        expect(await service.current(context, op.subjects[0])).toBe(false)
        await expect(service.observe(op, 'evaluation')).rejects.toMatchObject({
            response: { code: 'skill_pipeline_subject_changed' }
        })
        if (evidence.status !== 'succeeded') throw new Error('Expected evidence')
        await expect(service.read(context, evidence.outputs.result)).resolves.toMatchObject({
            factId: candidate.snapshotId
        })
    })
    it('rejects a submission attached to another snapshot', async () => {
        attempts[0].candidate = candidate
        attempts[0].changeId = linkedChange = changeId
        change.candidateInput = { ...change.candidateInput, snapshotId: randomUUID() }
        await expect(service.resolve(context, objectKey)).rejects.toMatchObject({
            response: { code: 'skill_pipeline_candidate_changed' }
        })
    })
    it('rechecks the engineering project and linked request, including historical references', async () => {
        const op = await operation(service)
        const evidence = await service.observe(op, 'feedback')
        projectId = randomUUID()
        await expect(service.resolve(context, objectKey)).rejects.toMatchObject({
            response: { code: 'skill_pipeline_project_mismatch' }
        })
        if (evidence.status !== 'succeeded') throw new Error('Expected evidence')
        await expect(service.read(context, evidence.outputs.result)).rejects.toMatchObject({
            response: { code: 'skill_pipeline_project_mismatch' }
        })
    })
    it('keeps the original Evolution-only subject for historical requests', async () => {
        attempts = []
        linkedChange = changeId
        expect((await service.resolve(context, objectKey)).version).toBe(changeId)
    })
})
