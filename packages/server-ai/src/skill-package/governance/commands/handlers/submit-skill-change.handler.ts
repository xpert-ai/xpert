// Invariants: preparation and feedback linkage commit together before enqueueing.
// A retry returns the original change without reattaching feedback from a newer round.
// Candidate edits and suite freezes serialize on the same skill row.
import { CommandBus, QueryBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { SKILL_EVOLUTION_TARGET, skillPipelineRefs, type EvolutionChange } from '@xpert-ai/contracts'
import {
    PrepareEvolutionChangeCommand,
    DispatchEvolutionChangeCommand
} from '../../../../agent-evolution/commands/index'
import { FindEvolutionChangeQuery, ReadEvolutionChangeQuery } from '../../../../agent-evolution/queries/index'
import { CapabilityVersionEntity } from '../../../../agent-evolution/entities/evolution.entities'
import { XpertProjectAccessService } from '../../../../xpert-project/services/project-access.service'
import { ManagedSkill, SkillImprovementRequest } from '../../skill-governance.entities'
import { SkillGovernanceService } from '../../skill-governance.service'
import { SkillEvaluationService } from '../../skill-evaluation.service'
import { SkillDeliveryPreparationService, deliveryAttempts } from '../../skill-delivery-preparation.service'
import { currentSkillChangeRequest, skillEvolutionInputSchema } from '../../skill-evolution-input'
import { skillGovernanceError } from '../../skill-governance.errors'
import { SubmitSkillChangeCommand } from '../index'
import { ResolveProjectDeliveryWorkQuery } from '../../../../xpert-project/queries/index'

@CommandHandler(SubmitSkillChangeCommand)
export class SubmitSkillChangeHandler implements ICommandHandler<SubmitSkillChangeCommand> {
    constructor(
        private readonly governance: SkillGovernanceService,
        private readonly evaluation: SkillEvaluationService,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus,
        private readonly delivery: SkillDeliveryPreparationService,
        private readonly access: XpertProjectAccessService,
        @InjectRepository(CapabilityVersionEntity) private readonly versions: Repository<CapabilityVersionEntity>
    ) {}

    async execute({ skillId, input, work }: SubmitSkillChangeCommand): Promise<EvolutionChange> {
        const actor = this.governance.identity(),
            scope = this.governance.scope()
        const skill = await this.governance.get(skillId, 'edit')
        const requestIds = [...new Set(input.requestIds)].sort()
        const change = await this.governance.skills.manager.transaction(async (manager) => {
            await this.delivery.guard(
                manager,
                { actor, projectId: skill.engineeringProjectId },
                'submit',
                skillId,
                requestIds
            )
            const authorized = work
                ? await this.queries.execute(new ResolveProjectDeliveryWorkQuery(work, manager))
                : null
            const subject = authorized?.context.subjects[0]
            if (
                authorized &&
                (authorized.handlerRef !== skillPipelineRefs.evaluate ||
                    authorized.context.projectId !== skill.engineeringProjectId ||
                    authorized.context.work.operationId !== input.requestId ||
                    authorized.context.subjects.length !== 1 ||
                    requestIds.length !== 1 ||
                    subject?.resolverRef !== skillPipelineRefs.subject ||
                    subject.objectKey !== `${skillId}/${requestIds[0]}`)
            )
                throw skillGovernanceError('skill_delivery_phase_mismatch')
            const assertAttempt = (request: SkillImprovementRequest | null, snapshotId: string) => {
                if (!authorized) return
                const attempt = request && deliveryAttempts(request).at(-1)
                if (
                    !attempt ||
                    attempt.mode !== 'assistant' ||
                    subject?.version !== `PREP-${attempt.id}` ||
                    attempt.candidate?.snapshotId !== snapshotId
                )
                    throw skillGovernanceError('skill_delivery_work_inactive')
            }
            await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
                `skill-submit:${scope.tenantId}:${scope.organizationId}:${input.requestId}`
            ])
            const prior = await this.queries.execute(
                new FindEvolutionChangeQuery(scope, SKILL_EVOLUTION_TARGET, input.requestId, manager)
            )
            if (prior) {
                const original = skillEvolutionInputSchema.parse(prior.candidateInput)
                if (
                    original.skillId !== skillId ||
                    original.revision !== input.expectedRevision ||
                    prior.createdBy !== actor.userId ||
                    JSON.stringify(original.requestIds) !== JSON.stringify(requestIds)
                )
                    throw skillGovernanceError('skill_submit_request_conflict')
                if (authorized) {
                    const request = await manager.findOne(SkillImprovementRequest, {
                        where: { ...scope, id: requestIds[0], skillId },
                        lock: { mode: 'pessimistic_write' }
                    })
                    assertAttempt(request, original.snapshotId)
                    if (deliveryAttempts(request!).at(-1)?.changeId !== prior.changeId)
                        throw skillGovernanceError('skill_delivery_work_inactive')
                }
                return prior
            }
            const current = await manager.findOne(ManagedSkill, {
                where: { ...scope, id: skillId },
                lock: { mode: 'pessimistic_write' }
            })
            if (!current) throw skillGovernanceError('managed_skill_not_found')
            await this.access.assertCanEdit(current.engineeringProjectId)
            if (current.revision !== input.expectedRevision || !current.draftSnapshotId || !current.evaluationSuiteId)
                throw skillGovernanceError('skill_candidate_or_evaluation_not_ready')
            const suite = await this.evaluation.find(current, current.evaluationSuiteId, manager)
            const snapshot = await this.governance.snapshot(skillId, current.draftSnapshotId)
            const previous = current.publishedVersionId
                ? await this.versions.findOneBy({
                      ...scope,
                      targetId: SKILL_EVOLUTION_TARGET,
                      versionId: current.publishedVersionId
                  })
                : null
            if (current.publishedVersionId && !previous) throw skillGovernanceError('skill_baseline_not_found')
            const baseline = previous ? await this.governance.fromArtifact(skillId, previous.value.artifact) : snapshot
            const requests = manager.getRepository(SkillImprovementRequest)
            const linked: SkillImprovementRequest[] = []
            for (const id of requestIds) {
                const request = await requests.findOne({
                    where: { ...scope, id, skillId },
                    lock: { mode: 'pessimistic_write' }
                })
                if (!request || !['skill_defect', 'capability_gap'].includes(request.triage?.kind))
                    throw skillGovernanceError('skill_request_triage_required')
                assertAttempt(request, current.draftSnapshotId)
                const attempt = deliveryAttempts(request).at(-1)
                if (attempt && (attempt.changeId || attempt.candidate?.snapshotId !== current.draftSnapshotId))
                    throw skillGovernanceError('skill_delivery_candidate_required')
                if (request.changeId) {
                    const old = await this.queries.execute(
                        new ReadEvolutionChangeQuery(scope, request.changeId, manager)
                    )
                    if (
                        !['rejected', 'test_failed', 'failed', 'stale'].includes(old.status) &&
                        !(old.status === 'published' && request.verification?.verdict === 'still_failing')
                    )
                        throw skillGovernanceError('skill_request_already_linked')
                }
                linked.push(request)
            }
            const prepared = await this.commands.execute(
                new PrepareEvolutionChangeCommand(
                    {
                        ...scope,
                        targetId: SKILL_EVOLUTION_TARGET,
                        strategyId: 'evidence_driven',
                        sourceKind: 'business_evidence',
                        requestId: input.requestId,
                        scope: { type: 'organization', key: scope.organizationId },
                        baseline: {
                            resourceId: previous?.versionId ?? skillId,
                            version: previous?.value.semanticVersion ?? 'unpublished',
                            hash: baseline.row.artifactHash
                        },
                        candidateInput: {
                            skillId,
                            snapshotId: snapshot.row.id,
                            baselineSnapshotId: baseline.row.id,
                            suiteId: suite.id,
                            revision: current.revision,
                            changeRequest: JSON.stringify(currentSkillChangeRequest(current)),
                            requestIds
                        },
                        evidence: [
                            {
                                kind: 'artifact',
                                subjectKey: skillId,
                                uri: this.governance.artifact(snapshot.row).uri,
                                version: snapshot.row.manifest.source.commit,
                                hash: snapshot.row.artifactHash
                            },
                            {
                                kind: 'evaluation',
                                subjectKey: skillId,
                                uri: `skill-evaluation-suite:${suite.id}`,
                                version: '1',
                                hash: suite.hash
                            }
                        ]
                    },
                    manager
                )
            )
            for (const request of linked) {
                const attempts = deliveryAttempts(request),
                    history = [...request.deliveryHistory]
                if (request.changeId)
                    history.push({
                        changeId: request.changeId,
                        triage:
                            attempts.find((attempt) => attempt.changeId === request.changeId)?.triage ?? request.triage,
                        adoptionChoice: request.adoptionChoice,
                        adoptedVersionId: request.adoptedVersionId,
                        verificationExecutionId: request.verificationExecutionId,
                        verification: request.verification
                    })
                if (attempts.length) attempts[attempts.length - 1].changeId = prepared.changeId
                await requests.update(
                    { ...scope, id: request.id, skillId },
                    {
                        changeId: prepared.changeId,
                        adoptionChoice: null,
                        adoptedVersionId: null,
                        adoptedAt: null,
                        verification: null,
                        verificationExecutionId: null,
                        deliveryHistory: history,
                        deliveryAttempts: attempts,
                        revision: request.revision + 1
                    }
                )
            }
            return prepared
        })
        await this.commands.execute(new DispatchEvolutionChangeCommand({ ...scope, changeId: change.changeId }))
        for (const id of requestIds) {
            const request = await this.governance.skills.manager.findOneBy(SkillImprovementRequest, {
                ...scope,
                id,
                skillId
            })
            if (request?.changeId === change.changeId)
                await this.delivery.ensure({ actor, projectId: skill.engineeringProjectId }, skill, request)
        }
        return change
    }
}
