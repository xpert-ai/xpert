import { randomUUID } from 'node:crypto'
import i18next from 'i18next'
import { Test } from '@nestjs/testing'
import { ForbiddenException } from '@nestjs/common'
import { IsNull } from 'typeorm'
import { User, UserOrganization } from '@xpert-ai/server-core'
import { UserType, skillPipelineRefs, type ProjectPipelineParticipantUpdate } from '@xpert-ai/contracts'
import type { ProjectPipelineContext, ProjectPipelineResponsibilityContext } from '@xpert-ai/plugin-sdk'
import { SkillParticipantsService } from './skill-participants.service'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillPipelineService } from './skill-pipeline.service'
import { QueryBus } from '@nestjs/cqrs'
import { ReadEvolutionChangeQuery } from '../../agent-evolution/queries/index'
import { ManagedSkill, SkillImprovementRequest, ManagedSkillParticipantOperation } from './skill-governance.entities'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertProjectMembership } from '../../xpert-project/entities/project-membership.entity'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { pipelineDigest } from '../../xpert-project/pipeline/persistence/pipeline-identity'

const owner = randomUUID(),
    reviewer = randomUUID(),
    author = randomUUID(),
    tenantId = randomUUID(),
    organizationId = randomUUID()
const projectId = randomUUID(),
    requestId = randomUUID(),
    attemptId = randomUUID(),
    skillId = randomUUID()
const context: ProjectPipelineContext = { projectId, actor: { userId: owner, tenantId, organizationId } }
const definition: ProjectPipelineResponsibilityContext['definition'] = {
    executionAuthority: 'provider',
    key: 'test',
    version: '1.0.0',
    title: 'Test',
    projectTypes: [],
    subjectResolverRef: skillPipelineRefs.subject,
    roles: [],
    lanes: [],
    stages: [],
    providerRef: 'test@1',
    topology: { source: 'provider', presentationAdapterRef: 'test@1' }
}
const input: ProjectPipelineResponsibilityContext = {
    instanceId: randomUUID(),
    roundId: randomUUID(),
    subjects: [
        {
            resolverRef: skillPipelineRefs.subject,
            objectKey: `${skillId}/${requestId}`,
            version: `PREP-${attemptId}`,
            digest: 'digest'
        }
    ],
    definition,
    binding: null,
    historical: false,
    closed: false,
    canManage: true
}
let skill: ManagedSkill, request: SkillImprovementRequest, users: User[], audit: ManagedSkillParticipantOperation | null
const access = { assertCanManage: jest.fn() }
const changes = { execute: jest.fn() }
const manager = {
    find: jest.fn(),
    findOneBy: jest.fn(),
    findOneOrFail: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    transaction: jest.fn()
}
const pipeline = {
    scoped<T>(_context: ProjectPipelineContext, work: () => Promise<T>) {
        return work()
    },
    load: jest.fn()
}
let service: SkillParticipantsService
beforeAll(async () => {
    await i18next.init({ lng: 'en', resources: {} })
    const module = await Test.createTestingModule({
        providers: [
            SkillParticipantsService,
            {
                provide: SkillGovernanceService,
                useValue: { scope: () => ({ tenantId, organizationId }), skills: { manager } }
            },
            { provide: SkillPipelineService, useValue: pipeline },
            { provide: QueryBus, useValue: changes },
            { provide: XpertProjectAccessService, useValue: access }
        ]
    }).compile()
    service = module.get(SkillParticipantsService)
})
beforeEach(() => {
    jest.clearAllMocks()
    audit = null
    skill = Object.assign(new ManagedSkill(), {
        id: skillId,
        tenantId,
        organizationId,
        engineeringProjectId: projectId,
        maintainerId: author,
        reviewerIds: [reviewer],
        revision: 6
    })
    request = Object.assign(new SkillImprovementRequest(), {
        id: requestId,
        projectId,
        submittedById: owner,
        skillId,
        revision: 2,
        deliveryAttempts: [
            { id: attemptId, bindingId: randomUUID(), mode: 'assistant', triage: null, candidate: null, changeId: null }
        ],
        deliveryHistory: []
    })
    users = [owner, reviewer, author].map((id, index) =>
        Object.assign(new User(), { id, firstName: `Person ${index}`, isActive: true, type: UserType.USER })
    )
    access.assertCanManage.mockResolvedValue({ role: 'owner' })
    pipeline.load.mockImplementation(async () => ({
        skill,
        request,
        change: null,
        attempt: request.deliveryAttempts[0]
    }))
    manager.transaction.mockImplementation(async (work: (value: typeof manager) => Promise<void>) => work(manager))
    manager.findOneBy.mockImplementation(async (entity) =>
        entity === XpertProject
            ? { id: projectId, ownerId: owner, status: 'active' }
            : entity === ManagedSkillParticipantOperation
              ? audit
              : null
    )
    manager.findOneOrFail.mockImplementation(async (entity) => (entity === ManagedSkill ? skill : request))
    manager.find.mockImplementation(async (entity) =>
        entity === User
            ? users
            : entity === UserOrganization
              ? users.map((user) => ({ userId: user.id }))
              : entity === XpertProjectMembership
                ? [{ userId: reviewer }, { userId: author }]
                : entity === SkillImprovementRequest
                  ? [request]
                  : []
    )
    manager.save.mockImplementation(async (entity, value) => {
        if (entity === ManagedSkillParticipantOperation)
            audit = Object.assign(new ManagedSkillParticipantOperation(), value)
        return value ?? entity
    })
    manager.update.mockImplementation(async (_entity, _where, change) => Object.assign(skill, change))
})
async function update(
    key = 'review',
    mode: 'inherit' | 'explicit' = 'explicit',
    userIds = [reviewer]
): Promise<ProjectPipelineParticipantUpdate> {
    const data = await service.describe(context, input)
    return {
        instanceId: input.instanceId,
        roundId: input.roundId,
        key,
        mode,
        userIds,
        expectedRevision: data.participants.find((p) => p.key === key)!.configuration!.revision,
        requestId: randomUUID(),
        reason: 'Acceptance responsibility adjustment'
    }
}
it('resolves canonical reviewers and the feedback submitter without manual duplicate configuration', async () => {
    const data = await service.describe(context, input)
    expect(data.participants.find((p) => p.key === 'review')).toMatchObject({
        kind: 'human',
        source: 'domain',
        state: 'ready',
        participants: [{ id: reviewer }]
    })
    expect(data.participants.find((p) => p.key === 'reviewers')).toMatchObject({
        state: 'ready',
        participants: [{ id: reviewer }]
    })
    expect(data.participants.find((p) => p.key === 'user')).toMatchObject({
        source: 'subject',
        participants: [{ id: owner }]
    })
})
it('distinguishes an empty list from revoked access and preserves explicit assignments', async () => {
    skill.reviewerIds = []
    expect((await service.describe(context, input)).participants.find((p) => p.key === 'review')!.state).toBe('missing')
    skill.reviewerIds = [reviewer]
    users.find((u) => u.id === reviewer)!.isActive = false
    expect((await service.describe(context, input)).participants.find((p) => p.key === 'review')!.state).toBe('invalid')
})
it('does not fill historical responsibility snapshots with current reviewer configuration', async () => {
    const role = (await service.describe(context, { ...input, historical: true })).participants.find(
        (p) => p.key === 'review'
    )!
    expect(role).toMatchObject({ state: 'unrecorded', participants: [] })
    expect(role.configuration).toBeUndefined()
})
it('marks an explicit owner invalid after removal from the canonical reviewer list', async () => {
    request.deliveryAttempts[0].responsibilities = { review: reviewer }
    skill.reviewerIds = [owner]
    const role = (await service.describe(context, input)).participants.find((p) => p.key === 'review')!
    expect(role).toMatchObject({
        state: 'invalid',
        source: 'binding',
        participants: [{ id: reviewer, available: false }]
    })
    expect(role.configuration?.selectedIds).toEqual([reviewer])
})
it('does not expose candidate accounts or edit controls to a read-only host', async () => {
    const data = await service.describe(context, { ...input, canManage: false })
    expect(data.participants.find((p) => p.key === 'reviewers')).toBeUndefined()
    expect(data.participants.find((p) => p.key === 'review')?.configuration).toMatchObject({
        canEdit: false,
        choices: []
    })
    const change = await update()
    await expect(service.configure(context, { ...input, canManage: false }, change)).rejects.toThrow()
    expect(manager.save).not.toHaveBeenCalled()
})
it('rejects a saved subject whose skill does not own the feedback request', async () => {
    await expect(
        service.describe(context, {
            ...input,
            subjects: [{ ...input.subjects[0], objectKey: `${randomUUID()}/${requestId}` }]
        })
    ).rejects.toThrow()
})
it('stores a current-round assignment once, without changing skill version or performing delivery work', async () => {
    const change = await update()
    await service.configure(context, input, change)
    await service.configure(context, input, change)
    expect(request.deliveryAttempts[0].responsibilities).toEqual({ review: reviewer })
    expect(manager.save.mock.calls.filter(([entity]) => entity === ManagedSkillParticipantOperation)).toHaveLength(1)
    expect(skill.revision).toBe(6)
    expect(request.revision).toBe(3)
    expect(audit).toMatchObject({ actorId: owner, inputHash: pipelineDigest(change), previousIds: [] })
})
it('rejects stale revisions and independent-review conflicts before writing', async () => {
    const change = await update()
    request.revision++
    await expect(service.configure(context, input, change)).rejects.toThrow()
    expect(manager.save).not.toHaveBeenCalled()
    const conflict = await update('review', 'explicit', [author])
    await expect(service.configure(context, input, conflict)).rejects.toThrow()
    expect(manager.save).not.toHaveBeenCalled()
})
it('rejects reused idempotency keys with a changed actor or payload', async () => {
    const change = await update()
    await service.configure(context, input, change)
    await expect(service.configure(context, input, { ...change, reason: 'Changed request' })).rejects.toThrow()
    await expect(
        service.configure({ ...context, actor: { ...context.actor, userId: reviewer } }, input, change)
    ).rejects.toThrow()
    expect(request.revision).toBe(3)
    expect(manager.save.mock.calls.filter(([entity]) => entity === ManagedSkillParticipantOperation)).toHaveLength(1)
})
it('can restore inheritance, but cannot set an empty explicit current-round assignment', async () => {
    const explicit = await update('review', 'explicit', [])
    await expect(service.configure(context, input, explicit)).rejects.toThrow()
    request.deliveryAttempts[0].responsibilities = { review: reviewer }
    const inherit = await update('review', 'inherit', [])
    await service.configure(context, input, inherit)
    expect(request.deliveryAttempts[0].responsibilities?.review).toBeNull()
    expect((await service.describe(context, input)).participants.find((p) => p.key === 'review')).toMatchObject({
        source: 'domain',
        participants: [{ id: reviewer }]
    })
})
it('enforces management permission and cannot modify a historical or closed round', async () => {
    const change = await update()
    access.assertCanManage.mockRejectedValueOnce(new ForbiddenException())
    await expect(service.configure(context, input, change)).rejects.toThrow()
    await expect(service.configure(context, { ...input, historical: true }, change)).rejects.toThrow()
    await expect(service.configure(context, { ...input, closed: true }, change)).rejects.toThrow()
    expect(manager.save).not.toHaveBeenCalled()
})
it('updates the authoritative reviewer list separately without invalidating the reviewed skill candidate', async () => {
    const change = await update('reviewers', 'explicit', [])
    await service.configure(context, { ...input, closed: true }, change)
    expect(skill.reviewerIds).toEqual([])
    expect(skill.revision).toBe(6)
    expect(audit?.change.key).toBe('reviewers')
})
it('checks publication assignment and current account eligibility at execution time', async () => {
    const operation = {
        context: { actor: { actorId: reviewer, actorType: 'human' as const } },
        change: { createdBy: author, changeId: 'EVO-11111111-1111-4111-8111-111111111111' }
    }
    const authorize = service.authorize.bind(service)
    users.find((u) => u.id === reviewer)!.isActive = false
    await expect(authorize(operation, 'publication', skill)).rejects.toThrow()
})
it.each(['organization', 'project', 'communication', 'canonical'])(
    'denies accounts that lose eligibility: %s',
    async (kind) => {
        const original = manager.find.getMockImplementation()!
        manager.find.mockImplementation(async (entity, options) => {
            if (kind === 'organization' && entity === UserOrganization) return []
            if (kind === 'project' && entity === XpertProjectMembership) return []
            return original(entity, options)
        })
        if (kind === 'communication') users.find((u) => u.id === reviewer)!.type = UserType.COMMUNICATION
        if (kind === 'canonical') skill.reviewerIds = []
        await expect(
            service.authorize(
                {
                    context: { actor: { actorId: reviewer, actorType: 'human' } },
                    change: { createdBy: author, changeId: 'EVO-11111111-1111-4111-8111-111111111111' }
                },
                'review',
                skill
            )
        ).rejects.toMatchObject({ response: { code: 'skill_independent_publication_required' } })
        expect(manager.find).toHaveBeenCalledWith(XpertProjectMembership, {
            where: { tenantId, organizationId, projectId, removedAt: IsNull() }
        })
    }
)

it('keeps review and publication assignments separate and enforces them when acting', async () => {
    skill.reviewerIds = [reviewer, owner]
    request.deliveryAttempts[0].changeId = 'EVO-11111111-1111-4111-8111-111111111111'
    request.deliveryAttempts[0].responsibilities = { review: reviewer, publication: owner }
    const operation = {
        context: { actor: { actorId: reviewer, actorType: 'human' as const } },
        change: { createdBy: author, changeId: 'EVO-11111111-1111-4111-8111-111111111111' }
    }
    await expect(service.authorize(operation, 'review', skill)).resolves.toBeUndefined()
    await expect(service.authorize(operation, 'publication', skill)).rejects.toThrow()
    await expect(
        service.authorize(
            { ...operation, context: { actor: { actorId: owner, actorType: 'human' } } },
            'publication',
            skill
        )
    ).resolves.toBeUndefined()
})
it('rechecks a concurrently completed review under the decision lock before saving an assignment', async () => {
    const change = await update()
    pipeline.load.mockImplementation(async () => ({
        skill,
        request,
        change: { changeId: 'EVO-11111111-1111-4111-8111-111111111111', createdBy: author },
        attempt: request.deliveryAttempts[0]
    }))
    changes.execute.mockResolvedValue({
        changeId: 'EVO-11111111-1111-4111-8111-111111111111',
        createdBy: author,
        approval: { decision: 'approved' }
    })
    await expect(service.configure(context, input, change)).rejects.toThrow()
    expect(changes.execute).toHaveBeenCalledWith(expect.any(ReadEvolutionChangeQuery))
    expect(changes.execute).toHaveBeenCalledWith(
        expect.objectContaining({
            scope: { tenantId, organizationId },
            changeId: 'EVO-11111111-1111-4111-8111-111111111111',
            manager,
            lock: true
        })
    )
    expect(manager.save).not.toHaveBeenCalled()
})
it('makes an in-progress publication read-only and rejects reassignment after locking', async () => {
    const change = { changeId: 'EVO-11111111-1111-4111-8111-111111111111', createdBy: author, status: 'publishing' }
    pipeline.load.mockImplementation(async () => ({ skill, request, change, attempt: request.deliveryAttempts[0] }))
    changes.execute.mockResolvedValue(change)
    const data = await service.describe(context, input)
    expect(data.participants.find((p) => p.key === 'publication')?.configuration).toMatchObject({
        canEdit: false,
        choices: []
    })
    await expect(service.configure(context, input, await update('publication'))).rejects.toThrow()
    expect(manager.save).not.toHaveBeenCalled()
})
