import { skillGovernanceError } from './skill-governance.errors'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { SkillImprovementRequest } from './skill-governance.entities'
import { Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity } from '@xpert-ai/server-core'
import {
    SKILL_EVOLUTION_TARGET,
    skillPipelineRefs,
    skillDeliveryStageSchema,
    skillRequestDeliveryHistorySchema,
    skillDeliveryAttemptSchema,
    type SkillDeliveryStage,
    type ProjectPipelineEvidenceRef,
    type ProjectPipelineSubjectVersion
} from '@xpert-ai/contracts'
import type {
    ProjectPipelineContext,
    ProjectPipelineOperationContext,
    ProjectPipelineOperationReceipt
} from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'
import { ReadEvolutionChangeQuery } from '../../agent-evolution/queries/index'
import { SkillGovernanceService } from './skill-governance.service'
import { skillDeliveryFact } from './skill-delivery-fact'

import { pipelineDigest } from '../../xpert-project/pipeline/persistence/pipeline-identity'

const objectSchema = z.tuple([z.string().regex(/^(EVO|PREP)-[a-f0-9-]{36}$/), z.string().uuid()])
const subjectSchema = z.tuple([z.string().uuid(), z.string().uuid()])
@Injectable()
export class SkillPipelineService {
    constructor(
        private readonly governance: SkillGovernanceService,
        private readonly queries: QueryBus,
        private readonly commands: CommandBus,
        @InjectRepository(SkillImprovementRequest) private readonly requests: Repository<SkillImprovementRequest>
    ) {}
    async scoped<T>(context: ProjectPipelineContext, work: () => Promise<T>): Promise<T> {
        const { tenantId, organizationId, userId } = context.actor
        if (!tenantId || !organizationId || !userId) throw skillGovernanceError('skill_pipeline_actor_required')
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({ kind: 'user', tenantId, organizationId, userId })
        )
        return runWithExecutionIdentity(identity, work)
    }
    async load(context: ProjectPipelineContext, objectKey: string) {
        const [changeId, requestId] = objectSchema.parse(objectKey.split('/'))
        if (changeId.startsWith('PREP-')) {
            const request = await this.requests.findOneBy({ ...this.governance.scope(), id: requestId })
            if (!request) throw skillGovernanceError('skill_pipeline_request_mismatch')
            const skill = await this.governance.get(request.skillId)
            if (skill.engineeringProjectId !== context.projectId)
                throw skillGovernanceError('skill_pipeline_project_mismatch')
            const attempt = z
                .array(skillDeliveryAttemptSchema)
                .parse(request.deliveryAttempts)
                .find((item) => `PREP-${item.id}` === changeId)
            if (!attempt) throw skillGovernanceError('skill_pipeline_request_mismatch')
            if (!attempt.changeId)
                return { skill, request: { ...request, triage: attempt.triage }, change: null, attempt }
            const loaded = await this.loadChange(context, attempt.changeId, requestId)
            if (loaded.change.candidateInput.snapshotId !== attempt.candidate?.snapshotId)
                throw skillGovernanceError('skill_pipeline_candidate_changed')
            return { ...loaded, request: { ...loaded.request, triage: attempt.triage }, attempt }
        }
        return { ...(await this.loadChange(context, changeId, requestId)), attempt: undefined }
    }
    private async loadChange(context: ProjectPipelineContext, changeId: string, requestId: string) {
        const change = await this.queries.execute(
            new ReadEvolutionChangeQuery(this.governance.scope(), changeId, this.requests.manager)
        )
        if (change.targetId !== SKILL_EVOLUTION_TARGET) throw skillGovernanceError('skill_pipeline_target_mismatch')
        const skillId = z.string().uuid().parse(change.candidateInput.skillId)
        const skill = await this.governance.get(skillId)
        if (skill.engineeringProjectId !== context.projectId)
            throw skillGovernanceError('skill_pipeline_project_mismatch')
        const request = await this.requests.findOneBy({ ...this.governance.scope(), id: requestId, skillId })
        const requestIds = z.array(z.string().uuid()).parse(change.candidateInput.requestIds)
        if (!request || !requestIds.includes(requestId)) throw skillGovernanceError('skill_pipeline_request_mismatch')
        const history = z.array(skillRequestDeliveryHistorySchema).parse(request.deliveryHistory)
        const prior = request.changeId === changeId ? undefined : history.find((item) => item.changeId === changeId)
        if (request.changeId !== changeId && !prior) throw skillGovernanceError('skill_pipeline_request_mismatch')
        return { change, request: prior ? { ...request, ...prior } : request, skill }
    }
    resolve(context: ProjectPipelineContext, objectKey: string): Promise<ProjectPipelineSubjectVersion> {
        return this.scoped(context, async () => {
            const [skillId, requestId] = subjectSchema.parse(objectKey.split('/'))
            const request = await this.requests.findOneBy({
                ...this.governance.scope(),
                id: requestId,
                skillId
            })
            if (!request) throw skillGovernanceError('skill_pipeline_request_mismatch')
            const attempts = z.array(skillDeliveryAttemptSchema).parse(request.deliveryAttempts ?? [])
            const attempt = attempts.at(-1)
            if (attempt) {
                await this.load(context, `PREP-${attempt.id}/${requestId}`)
                return {
                    resolverRef: skillPipelineRefs.subject,
                    objectKey,
                    version: `PREP-${attempt.id}`,
                    digest: pipelineDigest(
                        attempt.mode === 'assistant'
                            ? { objectKey, attemptId: attempt.id, mode: attempt.mode }
                            : { objectKey, attemptId: attempt.id, triage: attempt.triage }
                    )
                }
            }
            if (!request.changeId) throw skillGovernanceError('skill_pipeline_request_mismatch')
            const { change } = await this.load(context, `${request.changeId}/${requestId}`)
            return {
                resolverRef: skillPipelineRefs.subject,
                objectKey,
                version: change!.changeId,
                digest: pipelineDigest({
                    objectKey,
                    candidateInput: change!.candidateInput,
                    evidenceHash: change!.evidenceHash
                })
            }
        })
    }
    async current(context: ProjectPipelineContext, version: ProjectPipelineSubjectVersion) {
        const current = await this.resolve(context, version.objectKey)
        return (
            current.resolverRef === version.resolverRef &&
            current.version === version.version &&
            current.digest === version.digest
        )
    }
    private async fact(context: ProjectPipelineContext, subject: string, stage: SkillDeliveryStage) {
        const { change, request, attempt } = await this.load(context, subject)
        return skillDeliveryFact(subject, stage, change, request, attempt)
    }
    async currentDelivery(context: ProjectPipelineOperationContext) {
        const subject = context.subjects[0]
        if (
            context.subjects.length !== 1 ||
            subject.resolverRef !== skillPipelineRefs.subject ||
            !(await this.current(context, subject))
        )
            throw skillGovernanceError('skill_pipeline_subject_changed')
        const [, requestId] = subjectSchema.parse(subject.objectKey.split('/'))
        return this.load(context, `${subject.version}/${requestId}`)
    }
    observe(
        context: ProjectPipelineOperationContext,
        stage: SkillDeliveryStage
    ): Promise<ProjectPipelineOperationReceipt> {
        return this.scoped(context, async () => {
            const subject = context.subjects[0]
            if (
                context.subjects.length !== 1 ||
                subject.resolverRef !== skillPipelineRefs.subject ||
                !(await this.current(context, subject))
            )
                throw skillGovernanceError('skill_pipeline_subject_changed')
            const [, requestId] = subjectSchema.parse(subject.objectKey.split('/'))
            const evidenceKey = `${subject.version}/${requestId}`
            const { change, request, attempt } = await this.load(context, evidenceKey)
            // A stale candidate or failed authority operation requires intervention,
            // not an endless external wait that looks like healthy progress.
            if (change && ['stale', 'failed'].includes(change.status))
                return {
                    status: 'failed',
                    receiptKey: context.idempotencyKey,
                    code: `SKILL_CHANGE_${change.status.toUpperCase()}`
                }
            const fact = skillDeliveryFact(evidenceKey, stage, change, request, attempt)
            if (!fact) {
                if (change && ['rejected', 'test_failed'].includes(change.status))
                    return {
                        status: 'failed',
                        receiptKey: context.idempotencyKey,
                        code: `SKILL_CHANGE_${change.status.toUpperCase()}`
                    }
                return {
                    status: 'pending',
                    receiptKey: context.idempotencyKey,
                    code: `AWAITING_${stage.toUpperCase()}`
                }
            }
            return {
                status: 'succeeded',
                receiptKey: context.idempotencyKey,
                outputs: {
                    result: {
                        resolverRef: skillPipelineRefs.evidence,
                        schemaRef: skillPipelineRefs.schema,
                        objectKey: `${evidenceKey}/${stage}`,
                        version: fact.factId,
                        producerOperationId: context.work.operationId,
                        digest: pipelineDigest(fact)
                    }
                }
            }
        })
    }
    read(context: ProjectPipelineContext, reference: ProjectPipelineEvidenceRef) {
        return this.scoped(context, async () => {
            const parts = reference.objectKey.split('/')
            const stage = skillDeliveryStageSchema.parse(parts.pop())
            const fact = await this.fact(context, parts.join('/'), stage)
            if (
                !fact ||
                reference.resolverRef !== skillPipelineRefs.evidence ||
                reference.schemaRef !== skillPipelineRefs.schema ||
                reference.version !== fact.factId ||
                reference.digest !== pipelineDigest(fact)
            )
                throw skillGovernanceError('skill_pipeline_evidence_changed')
            return fact
        })
    }
}
