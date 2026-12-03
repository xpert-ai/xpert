// Invariants: assignments narrow existing review/publication authority; they never grant it.
// Lock Evolution before skill/request writes so completed decisions cannot be reassigned.
// Reviewer-list edits preserve immutable package candidate revisions.
import { Injectable, BadRequestException, ConflictException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { In, IsNull, type EntityManager } from 'typeorm'
import { z } from 'zod/v3'
import { getFixedT, t } from 'i18next'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { User, UserOrganization } from '@xpert-ai/server-core'
import {
    UserType,
    skillPipelineRefs,
    type ProjectPipelineParticipant,
    type ProjectPipelineParticipantUpdate,
    type ProjectPipelineResponsibilities,
    type EvolutionChangeOperation
} from '@xpert-ai/contracts'
import type { ProjectPipelineContext, ProjectPipelineResponsibilityContext } from '@xpert-ai/plugin-sdk'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillPipelineService } from './skill-pipeline.service'
import { ReadEvolutionChangeQuery } from '../../agent-evolution/queries/index'
import { skillGovernanceError } from './skill-governance.errors'
import { ManagedSkill, SkillImprovementRequest, ManagedSkillParticipantOperation } from './skill-governance.entities'
import { deliveryAttempts } from './skill-delivery-preparation.service'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertProjectMembership } from '../../xpert-project/entities/project-membership.entity'
import { pipelineDigest } from '../../xpert-project/pipeline/persistence/pipeline-identity'

type Loaded = Awaited<ReturnType<SkillPipelineService['load']>>
type Person = ProjectPipelineParticipant['participants'][number]
const fail = (key: string) => new ConflictException(t(`server-ai:Participant.${key}`))
@Injectable()
export class SkillParticipantsService {
    constructor(
        private readonly governance: SkillGovernanceService,
        private readonly pipeline: SkillPipelineService,
        private readonly queries: QueryBus,
        private readonly access: XpertProjectAccessService
    ) {}

    private async load(context: ProjectPipelineContext, input: ProjectPipelineResponsibilityContext) {
        const subject = input.subjects[0]
        if (input.subjects.length !== 1 || subject.resolverRef !== skillPipelineRefs.subject) throw fail('Unavailable')
        const [skillId, requestId] = z.tuple([z.string().uuid(), z.string().uuid()]).parse(subject.objectKey.split('/'))
        const data = await this.pipeline.load(context, `${subject.version}/${requestId}`)
        if (data.skill.id !== skillId || data.request.skillId !== skillId) throw fail('Unavailable')
        return data
    }
    private revision(data: Loaded) {
        return pipelineDigest({
            reviewers: data.skill.reviewerIds,
            requestRevision: data.request.revision,
            attempt: data.attempt?.id,
            responsibilities: data.attempt?.responsibilities
        })
    }
    private async people(
        manager: EntityManager,
        projectId: string,
        ids?: string[],
        locale?: string
    ): Promise<Person[]> {
        const t = getFixedT(locale ?? RequestContext.getLanguageCode())
        const scope = this.governance.scope()
        const project = await manager.findOneBy(XpertProject, { ...scope, id: projectId })
        if (!project) return []
        const members = await manager.find(XpertProjectMembership, {
            where: { ...scope, projectId, removedAt: IsNull() }
        })
        const projectIds = new Set([project.ownerId, ...members.map((member) => member.userId)])
        const wanted = ids ?? [...projectIds]
        if (!wanted.length) return []
        const organizations = await manager.find(UserOrganization, {
            where: { ...scope, userId: In(wanted), isActive: true }
        })
        const active = new Set(organizations.map((row) => row.userId))
        const users = await manager.find(User, {
            where: { tenantId: scope.tenantId, id: In(wanted) },
            select: ['id', 'firstName', 'lastName', 'isActive', 'type', 'imageUrl']
        })
        return wanted.map((id) => {
            const user = users.find((user) => user.id === id)
            const available =
                !!user?.isActive &&
                user.type === UserType.USER &&
                active.has(id) &&
                projectIds.has(id) &&
                project.status !== 'archived'
            return {
                id,
                ...(user?.imageUrl ? { avatar: { url: user.imageUrl } } : {}),
                name: user
                    ? [user.firstName, user.lastName].filter(Boolean).join(' ') || id
                    : t('server-ai:Participant.AccountUnavailable'),
                available,
                ...(!available ? { reason: t('server-ai:Participant.AccountUnavailable') } : {})
            }
        })
    }
    private async candidates(manager: EntityManager, data: Loaded, locale?: string) {
        const t = getFixedT(locale ?? RequestContext.getLanguageCode())
        return (await this.people(manager, data.skill.engineeringProjectId, undefined, locale)).map((person) => {
            const conflict = person.id === data.skill.maintainerId || person.id === data.change?.createdBy
            return conflict
                ? { ...person, available: false, reason: t('server-ai:Participant.IndependentRequired') }
                : person
        })
    }
    async describe(
        context: ProjectPipelineContext,
        input: ProjectPipelineResponsibilityContext
    ): Promise<ProjectPipelineResponsibilities> {
        const locale = RequestContext.getLanguageCode()
        const t = getFixedT(locale)
        return this.pipeline.scoped(context, async () => {
            const data = await this.load(context, input)
            const manager = this.governance.skills.manager
            const choices = await this.candidates(manager, data, locale)
            const revision = this.revision(data)
            const roles: ProjectPipelineParticipant[] = []
            const canEdit = input.canManage && !input.historical && !input.closed
            for (const stage of ['review', 'publication'] as const) {
                const selected = data.attempt?.responsibilities?.[stage]
                const ids = selected ? [selected] : data.skill.reviewerIds
                const people = ids.map(
                    (id) =>
                        (data.skill.reviewerIds.includes(id)
                            ? choices.find((person) => person.id === id)
                            : {
                                  id,
                                  name: choices.find((person) => person.id === id)?.name ?? id,
                                  available: false,
                                  reason: t('server-ai:Participant.ReviewerRequired')
                              }) ?? {
                            id,
                            name: t('server-ai:Participant.AccountUnavailable'),
                            available: false,
                            reason: t('server-ai:Participant.AccountUnavailable')
                        }
                )
                const state = !ids.length ? 'missing' : people.some((person) => person.available) ? 'ready' : 'invalid'
                const done =
                    stage === 'review'
                        ? !!data.change?.approval
                        : !!data.change?.receipt || data.change?.status === 'publishing'
                roles.push({
                    key: stage,
                    roleKey: 'reviewer',
                    label: t(
                        stage === 'review'
                            ? 'server-ai:Participant.ReviewRole'
                            : 'server-ai:Participant.PublicationRole'
                    ),
                    sourceLabel: selected ? undefined : t('server-ai:Participant.SkillReviewers'),
                    nodeKeys: [stage],
                    kind: 'human',
                    source: input.historical ? 'unrecorded' : selected ? 'binding' : 'domain',
                    state: input.historical ? 'unrecorded' : state,
                    participants: input.historical ? [] : people,
                    issues: input.historical
                        ? [t('server-ai:Participant.HistoryUnrecorded')]
                        : state === 'missing'
                          ? [t('server-ai:Participant.ReviewerMissing')]
                          : people.filter((p) => !p.available).map((p) => p.reason!),
                    requiredAt: 'before_node',
                    ...(!input.historical && data.attempt
                        ? {
                              configuration: {
                                  revision,
                                  scope: 'current_round' as const,
                                  inheritLabel: t('server-ai:Participant.InheritReviewers'),
                                  mode: selected ? ('explicit' as const) : ('inherit' as const),
                                  selectedIds: selected ? [selected] : [],
                                  choices:
                                      canEdit && !done
                                          ? choices.filter((person) => data.skill.reviewerIds.includes(person.id))
                                          : [],
                                  multiple: false,
                                  canEdit: canEdit && !done
                              }
                          }
                        : {})
                })
            }
            const reviewerPeople = data.skill.reviewerIds.map(
                (id) =>
                    choices.find((person) => person.id === id) ?? {
                        id,
                        name: t('server-ai:Participant.AccountUnavailable'),
                        available: false,
                        reason: t('server-ai:Participant.AccountUnavailable')
                    }
            )
            // Editing the authoritative list is a separate, explicitly labelled domain change.
            if (input.canManage && !input.historical)
                roles.push({
                    key: 'reviewers',
                    roleKey: 'reviewer',
                    label: t('server-ai:Participant.SkillReviewers'),
                    nodeKeys: [],
                    kind: 'human',
                    source: 'domain',
                    state: !reviewerPeople.length
                        ? 'missing'
                        : reviewerPeople.some((person) => person.available)
                          ? 'ready'
                          : 'invalid',
                    participants: reviewerPeople,
                    issues: reviewerPeople.filter((person) => !person.available).map((person) => person.reason!),
                    requiredAt: 'before_node',
                    configuration: {
                        revision,
                        scope: 'domain',
                        description: t('server-ai:Participant.ReviewerScope'),
                        mode: 'explicit',
                        selectedIds: data.skill.reviewerIds,
                        choices: [
                            ...choices,
                            ...data.skill.reviewerIds
                                .filter((id) => !choices.some((p) => p.id === id))
                                .map((id) => ({
                                    id,
                                    name: t('server-ai:Participant.AccountUnavailable'),
                                    available: false,
                                    reason: t('server-ai:Participant.AccountUnavailable')
                                }))
                        ],
                        multiple: true,
                        canEdit: input.canManage
                    }
                })
            const feedbackPeople = await this.people(
                manager,
                data.request.projectId,
                [data.request.submittedById],
                locale
            )
            roles.push({
                key: 'user',
                roleKey: 'user',
                nodeKeys: ['adoption', 'verification'],
                kind: 'human',
                source: 'subject',
                state: feedbackPeople.some((p) => p.available) ? 'ready' : 'invalid',
                participants: feedbackPeople,
                issues: feedbackPeople.filter((p) => !p.available).map((p) => p.reason!),
                requiredAt: 'before_node'
            })
            const results: ProjectPipelineResponsibilities['results'] = []
            if (data.change?.evaluation)
                results.push({
                    nodeKey: 'evaluation',
                    status: data.change.evaluation.passed ? 'positive' : 'negative',
                    label: t(
                        data.change.evaluation.passed
                            ? 'server-ai:Participant.EvaluationPassed'
                            : 'server-ai:Participant.EvaluationFailed'
                    ),
                    description: t('server-ai:Participant.ExecutionCompleted'),
                    at: data.change.evaluation.completedAt
                })
            if (data.change?.approval) {
                const approval = data.change.approval
                const approved = ['approved', 'publishing', 'published'].includes(data.change.status)
                const actor = (
                    await this.people(manager, data.skill.engineeringProjectId, [approval.actorId], locale)
                )[0]
                results.push({
                    nodeKey: 'review',
                    status: approval.decision === 'rejected' ? 'negative' : approved ? 'positive' : 'neutral',
                    label: t(
                        approval.decision === 'rejected'
                            ? 'server-ai:Participant.Rejected'
                            : approved
                              ? 'server-ai:Participant.Approved'
                              : 'server-ai:Participant.ReviewRecorded'
                    ),
                    actor,
                    at: approval.decidedAt
                })
            }
            return { participants: roles, results }
        })
    }
    async configure(
        context: ProjectPipelineContext,
        input: ProjectPipelineResponsibilityContext,
        update: ProjectPipelineParticipantUpdate
    ) {
        return this.pipeline.scoped(context, async () => {
            await this.access.assertCanManage(context.projectId)
            if (
                !input.canManage ||
                input.historical ||
                update.instanceId !== input.instanceId ||
                update.roundId !== input.roundId ||
                (input.closed && update.key !== 'reviewers') ||
                !['review', 'publication', 'reviewers'].includes(update.key)
            )
                throw fail('ReadOnly')
            const data = await this.load(context, input)
            const hash = pipelineDigest(update)
            await this.governance.skills.manager.transaction(async (manager) => {
                const scope = this.governance.scope()
                // Use the decision row lock before skill/request locks, as review/publication does.
                // A concurrent decision must be observed before an assignment can be changed.
                const change = data.change
                    ? await this.queries.execute(
                          new ReadEvolutionChangeQuery(scope, data.change.changeId, manager, true)
                      )
                    : null
                const skill = await manager.findOneOrFail(ManagedSkill, {
                    where: { ...scope, id: data.skill.id },
                    lock: { mode: 'pessimistic_write' }
                })
                const prior = await manager.findOneBy(ManagedSkillParticipantOperation, {
                    ...scope,
                    requestId: update.requestId
                })
                if (prior) {
                    if (prior.inputHash !== hash || prior.actorId !== context.actor.userId) throw fail('Stale')
                    return
                }
                const request = await manager.findOneOrFail(SkillImprovementRequest, {
                    where: { ...scope, id: data.request.id },
                    lock: { mode: 'pessimistic_write' }
                })
                const attempt = deliveryAttempts(request).find((item) => item.id === data.attempt?.id)
                const current = { ...data, skill, request, attempt, change }
                if (this.revision(current) !== update.expectedRevision) throw fail('Stale')
                const choices = await this.candidates(manager, current)
                if (update.userIds.some((id) => !choices.some((person) => person.id === id && person.available)))
                    throw new BadRequestException(t('server-ai:Participant.SelectionInvalid'))
                let previousIds: string[]
                if (update.key === 'reviewers') {
                    if (update.mode !== 'explicit') throw fail('SelectionInvalid')
                    previousIds = skill.reviewerIds
                    // Reviewer changes do not invalidate an immutable skill candidate revision.
                    await manager.update(ManagedSkill, { ...scope, id: skill.id }, { reviewerIds: update.userIds })
                } else {
                    if (
                        !attempt ||
                        attempt.id !== deliveryAttempts(request).at(-1)?.id ||
                        (update.key === 'review' && change?.approval) ||
                        (update.key === 'publication' && (change?.receipt || change?.status === 'publishing'))
                    )
                        throw fail('ReadOnly')
                    if (update.userIds.length > 1 || update.userIds.some((id) => !skill.reviewerIds.includes(id)))
                        throw fail('SelectionInvalid')
                    // Explicit empty is rejected; inheritance can legitimately resolve to no eligible account.
                    if (update.mode === 'explicit' && !update.userIds.length) throw fail('SelectionInvalid')
                    const key = update.key === 'review' ? 'review' : 'publication'
                    previousIds = attempt.responsibilities?.[key] ? [attempt.responsibilities[key]!] : []
                    attempt.responsibilities = {
                        ...attempt.responsibilities,
                        [key]: update.mode === 'explicit' ? (update.userIds[0] ?? null) : null
                    }
                    request.deliveryAttempts = deliveryAttempts(request).map((item) =>
                        item.id === attempt.id ? attempt : item
                    )
                    request.revision += 1
                    await manager.save(request)
                }
                await manager.save(ManagedSkillParticipantOperation, {
                    ...scope,
                    skillId: skill.id,
                    requestId: update.requestId,
                    actorId: context.actor.userId,
                    inputHash: hash,
                    change: update,
                    previousIds
                })
            })
        })
    }
    /** Executing a decision rechecks live membership, canonical reviewers and every linked request's assignment. */
    async authorize(
        operation: {
            context: Pick<EvolutionChangeOperation['context'], 'actor'>
            change: Pick<EvolutionChangeOperation['change'], 'createdBy' | 'changeId'>
        },
        stage: 'review' | 'publication',
        skill: ManagedSkill
    ) {
        const actor = operation.context.actor
        const manager = this.governance.skills.manager
        const people = await this.people(manager, skill.engineeringProjectId, [actor.actorId])
        if (
            !people[0]?.available ||
            actor.actorId === skill.maintainerId ||
            actor.actorId === operation.change.createdBy ||
            !skill.reviewerIds.includes(actor.actorId)
        )
            throw skillGovernanceError('skill_independent_publication_required')
        const requests = await manager.find(SkillImprovementRequest, {
            where: { ...this.governance.scope(), skillId: skill.id, changeId: operation.change.changeId }
        })
        for (const request of requests) {
            const assigned = deliveryAttempts(request).find((item) => item.changeId === operation.change.changeId)
                ?.responsibilities?.[stage]
            if (assigned && assigned !== actor.actorId) throw skillGovernanceError('skill_assigned_reviewer_required')
        }
    }
}
