// Business users share their own execution evidence; engineering Project editors prepare candidates.
// Neither operation adopts a version or writes historical packages into an Agent workarea.
import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { In, Repository } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod/v3'
import {
    SKILL_EVOLUTION_TARGET,
    skillPipelineRefs,
    skillPackageSnapshotSchema,
    type SkillFeedbackInput,
    type SkillTriageInput,
    type AuthorManagedSkill,
    type ManagedSkillRead
} from '@xpert-ai/contracts'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { ReadManagedExecutionSkillsCommand } from '../../xpert-project/commands/index'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { XpertAgentExecutionOneQuery } from '../../xpert-agent-execution/queries/get-one.query'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { CapabilityVersionEntity } from '../../agent-evolution/entities/evolution.entities'
import { readSkillUsageArtifact } from '../plugins/skills-middleware/skill-usage'
import { hasManagedSkillRead } from './skill-execution-evidence'
import {
    ManagedSkill,
    ManagedSkillSnapshot,
    ManagedSkillAuthorOperation,
    SkillImprovementRequest
} from './skill-governance.entities'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillGitSourceService } from './skill-git-source.service'
import { SkillDeliveryPreparationService, deliveryAttempts } from './skill-delivery-preparation.service'
import { SkillSnapshotStore } from './snapshot-store.service'
import { pipelineDigest } from '../../xpert-project/pipeline/persistence/pipeline-identity'
import { skillGovernanceError } from './skill-governance.errors'

@Injectable()
export class SkillImprovementService {
    constructor(
        private readonly governance: SkillGovernanceService,
        @InjectRepository(SkillImprovementRequest) private readonly requests: Repository<SkillImprovementRequest>,
        @InjectRepository(XpertAgentExecution) private readonly executions: Repository<XpertAgentExecution>,
        @InjectRepository(CapabilityVersionEntity) private readonly versions: Repository<CapabilityVersionEntity>,
        private readonly projects: XpertProjectAccessService,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus,
        private readonly git: SkillGitSourceService,
        private readonly delivery: SkillDeliveryPreparationService,
        private readonly files: SkillSnapshotStore
    ) {}
    async author(skillId: string, input: AuthorManagedSkill) {
        if (
            new Set(input.files.map((file) => file.path)).size !== input.files.length ||
            input.files.reduce((total, file) => total + Buffer.byteLength(file.content ?? '', 'utf8'), 0) >
                16 * 1024 * 1024
        )
            throw skillGovernanceError('skill_candidate_file_limits')
        const target = await this.governance.get(skillId, 'edit')
        const context = { actor: this.governance.identity(), projectId: target.engineeringProjectId }
        const authored = await this.governance.skills.manager.transaction(async (manager) => {
            const operationId = await this.delivery.guard(
                manager,
                context,
                'author',
                skillId,
                input.improvementRequestIds ?? [],
                input.requestId
            )
            const repository = manager.getRepository(ManagedSkill)
            const skill = await repository.findOne({
                where: { ...this.governance.scope(), id: skillId },
                lock: { mode: 'pessimistic_write' }
            })
            if (!skill) throw skillGovernanceError('managed_skill_not_found')
            if (skill.reviewerIds.includes(this.governance.identity().userId))
                throw skillGovernanceError('skill_reviewer_cannot_author')
            const operations = manager.getRepository(ManagedSkillAuthorOperation)
            const inputHash = pipelineDigest({
                ...input,
                improvementRequestIds: [...new Set(input.improvementRequestIds ?? [])].sort(),
                files: [...input.files].sort((a, b) => a.path.localeCompare(b.path))
            })
            const prior = await operations.findOneBy({
                ...this.governance.scope(),
                skillId,
                requestId: input.requestId
            })
            if (prior) {
                if (prior.inputHash !== inputHash) throw skillGovernanceError('skill_author_request_conflict')
                const snapshot = await this.governance.snapshot(skillId, prior.snapshotId)
                return {
                    ...this.governance.summary(skill),
                    revision: prior.revision,
                    source: snapshot.row.manifest.source,
                    changeRequest: prior.changeRequest,
                    pullRequestUrl: prior.changeRequest?.url ?? prior.pullRequestUrl,
                    artifact: this.governance.artifact(snapshot.row)
                }
            }
            if (skill.revision !== input.expectedRevision) throw skillGovernanceError('skill_draft_revision_conflict')
            await this.delivery.validateCandidateRequests(
                manager,
                { actor: this.governance.identity(), projectId: skill.engineeringProjectId },
                skillId,
                input.improvementRequestIds ?? []
            )
            const result = await this.git.candidate(
                skill.source,
                input.requestId,
                input.files.map((file) => ({ path: file.path, content: file.content }))
            )
            const snapshot = await this.governance.saveSnapshot(
                skillId,
                await this.git.snapshot(result.source),
                manager.getRepository(ManagedSkillSnapshot)
            )
            await this.delivery.candidate(
                manager,
                { actor: this.governance.identity(), projectId: skill.engineeringProjectId },
                skillId,
                input.improvementRequestIds ?? [],
                {
                    snapshotId: snapshot.id,
                    ...(operationId ? { operationId } : {}),
                    artifactHash: snapshot.artifactHash,
                    source: result.source,
                    changeRequest: result.changeRequest
                }
            )
            skill.source = result.source
            skill.draftSnapshotId = snapshot.id
            skill.changeRequest = result.changeRequest
            skill.pullRequest = null
            skill.pullRequestUrl = result.changeRequest.url
            skill.revision += 1
            await repository.save(skill)
            await operations.save(
                operations.create({
                    ...this.governance.scope(),
                    skillId,
                    requestId: input.requestId,
                    inputHash,
                    snapshotId: snapshot.id,
                    revision: skill.revision,
                    changeRequest: result.changeRequest,
                    pullRequest: null,
                    pullRequestUrl: result.changeRequest.url
                })
            )
            return { ...this.governance.summary(skill), artifact: this.governance.artifact(snapshot) }
        })
        for (const requestId of new Set(input.improvementRequestIds ?? []))
            await this.ensureRequestDelivery(skillId, requestId)
        return authored
    }
    async recentReads(projectId: string) {
        await this.projects.assertCanRead(projectId)
        const executions = await this.executions
            .createQueryBuilder('e')
            .leftJoin(
                ChatConversationThread,
                't',
                't."threadId" = e."threadId" AND t."tenantId" = e."tenantId" AND t."organizationId" = e."organizationId"'
            )
            .innerJoin(
                ChatConversation,
                'c',
                '(c.id = t."conversationId" OR (t.id IS NULL AND c."threadId" = e."threadId")) AND c."tenantId" = e."tenantId" AND c."organizationId" = e."organizationId"'
            )
            .where(
                'e."tenantId" = :tenantId AND e."organizationId" = :organizationId AND c."projectId" = :projectId AND c."createdById" = :userId AND e."createdById" = :userId',
                { ...this.governance.identity(), projectId }
            )
            .orderBy('e.createdAt', 'DESC')
            .addOrderBy('e.id', 'ASC')
            .take(50)
            .getMany()
        const items: ManagedSkillRead[] = []
        for (const execution of executions)
            for (const message of await this.ownExecutionMessages(execution)) {
                if (message.type !== 'tool' || !('artifact' in message.data)) continue
                const usage = readSkillUsageArtifact(message.data.artifact)
                if (
                    !usage ||
                    !z.string().uuid().safeParse(usage.skillId).success ||
                    !usage.version ||
                    !hasManagedSkillRead([message], {
                        executionId: execution.id,
                        projectId,
                        skillId: usage.skillId,
                        versionId: usage.version
                    })
                )
                    continue
                if (!items.some((item) => item.executionId === execution.id && item.skillId === usage.skillId))
                    items.push({
                        projectId,
                        executionId: execution.id,
                        skillId: usage.skillId,
                        versionId: usage.version,
                        name: usage.name,
                        loadedAt: usage.loadedAt ?? execution.createdAt.toISOString()
                    })
            }
        const ids = [...new Set(items.map((item) => item.skillId))]
        const managed = ids.length
            ? await this.governance.skills.find({
                  where: { ...this.governance.scope(), id: In(ids) },
                  select: { id: true }
              })
            : []
        const allowed = new Set(managed.map(({ id }) => id))
        return { items: items.filter((item) => allowed.has(item.skillId)).slice(0, 50) }
    }
    /** Native runs persist messages in their checkpoint. Never substitute model text for tool artifacts. */
    async ownExecutionMessages(execution: XpertAgentExecution) {
        const identity = this.governance.identity()
        if (
            execution.tenantId !== identity.tenantId ||
            execution.organizationId !== identity.organizationId ||
            execution.createdById !== identity.userId
        )
            throw skillGovernanceError('skill_execution_not_owned')
        if (execution.messages) return execution.messages
        return (await this.queries.execute(new XpertAgentExecutionOneQuery(execution.id))).messages ?? []
    }
    async submitFeedback(input: SkillFeedbackInput) {
        await this.projects.assertCanRead(input.projectId)
        const identity = this.governance.identity(),
            scope = this.governance.scope()
        const execution = await this.executions
            .createQueryBuilder('e')
            .leftJoin(
                ChatConversationThread,
                't',
                't."threadId" = e."threadId" AND t."tenantId" = e."tenantId" AND t."organizationId" = e."organizationId"'
            )
            .innerJoin(
                ChatConversation,
                'c',
                '(c.id = t."conversationId" OR (t.id IS NULL AND c."threadId" = e."threadId")) AND c."tenantId" = e."tenantId" AND c."organizationId" = e."organizationId"'
            )
            .where(
                'e.id = :executionId AND e."tenantId" = :tenantId AND e."organizationId" = :organizationId AND c."projectId" = :projectId AND c."createdById" = :userId AND e."createdById" = :userId',
                { ...identity, executionId: input.executionId, projectId: input.projectId }
            )
            .getOne()
        if (!execution) throw skillGovernanceError('skill_execution_not_available')
        if (
            !hasManagedSkillRead(await this.ownExecutionMessages(execution), {
                executionId: input.executionId,
                projectId: input.projectId,
                skillId: input.skillId,
                versionId: input.versionId
            })
        )
            throw skillGovernanceError('skill_read_evidence_required')
        const frozen = await this.commands.execute(
            new ReadManagedExecutionSkillsCommand(input.projectId, input.executionId)
        )
        const binding = frozen.find(
            (skill) => skill.id === input.skillId && skill.managedVersion?.versionId === input.versionId
        )?.managedVersion
        if (!binding) throw skillGovernanceError('skill_execution_binding_mismatch')
        const version = await this.versions.findOneBy({
            ...scope,
            targetId: SKILL_EVOLUTION_TARGET,
            versionId: input.versionId
        })
        if (!version) throw skillGovernanceError('skill_version_not_found')
        // This path is authorized by the business Project and the user's native execution, not engineering membership.
        const artifact = version.value.artifact
        const snapshotId = artifact.uri.startsWith('skill-snapshot:')
            ? artifact.uri.slice('skill-snapshot:'.length)
            : ''
        if (!z.string().uuid().safeParse(snapshotId).success)
            throw skillGovernanceError('skill_snapshot_reference_invalid')
        const snapshot = await this.governance.snapshots.findOneBy({ ...scope, id: snapshotId, skillId: input.skillId })
        if (!snapshot || snapshot.artifactHash !== artifact.hash)
            throw skillGovernanceError('skill_snapshot_manifest_mismatch')
        const manifest = skillPackageSnapshotSchema.parse(snapshot.manifest)
        if (
            binding.skillId !== input.skillId ||
            binding.packageHash !== manifest.packageHash ||
            !isDeepStrictEqual(binding.source, manifest.source)
        )
            throw skillGovernanceError('skill_execution_binding_mismatch')
        const bundle = await this.files.get(snapshot.artifactHash)
        if (!isDeepStrictEqual(bundle.manifest, manifest))
            throw skillGovernanceError('skill_snapshot_manifest_mismatch')
        const existing = await this.requests.findOneBy({
            ...scope,
            submittedById: identity.userId,
            requestKey: input.requestKey
        })
        if (existing) {
            if (!isDeepStrictEqual(existing.feedback, input))
                throw skillGovernanceError('skill_feedback_request_conflict')
            return this.requestSummary(existing)
        }
        try {
            const record = await this.requests.save(
                this.requests.create({
                    ...scope,
                    submittedById: identity.userId,
                    requestKey: input.requestKey,
                    projectId: input.projectId,
                    skillId: input.skillId,
                    feedback: input,
                    revision: 1,
                    triage: null,
                    changeId: null,
                    verificationExecutionId: null,
                    adoptionChoice: null,
                    adoptedVersionId: null,
                    verification: null,
                    deliveryAttempts: [],
                    deliveryHistory: []
                })
            )
            return this.requestSummary(record)
        } catch (error) {
            if (!error || typeof error !== 'object' || !('code' in error) || error.code !== '23505') throw error
            const replay = await this.requests.findOneBy({
                ...scope,
                submittedById: identity.userId,
                requestKey: input.requestKey
            })
            if (!replay || !isDeepStrictEqual(replay.feedback, input))
                throw skillGovernanceError('skill_feedback_request_conflict')
            return this.requestSummary(replay)
        }
    }
    requestSummary(record: SkillImprovementRequest) {
        return {
            id: record.id,
            skillId: record.skillId,
            projectId: record.projectId,
            revision: record.revision,
            summary: record.feedback.summary,
            triage: record.triage ? { kind: record.triage.kind, summary: record.triage.summary } : null,
            adoptionChoice: record.adoptionChoice,
            adoptedVersionId: record.adoptedVersionId,
            verificationExecutionId: record.verificationExecutionId,
            verification: record.verification
        }
    }
    async triage(requestId: string, input: SkillTriageInput) {
        const found = await this.requests.findOneBy({ ...this.governance.scope(), id: requestId })
        if (!found) throw skillGovernanceError('skill_request_not_found')
        const skill = await this.governance.get(found.skillId, 'edit')
        const context = { actor: this.governance.identity(), projectId: skill.engineeringProjectId }
        await this.requests.manager.transaction(async (manager) => {
            const operationId = await this.delivery.guard(manager, context, 'triage', skill.id, [requestId])
            const request = await manager.findOneOrFail(SkillImprovementRequest, {
                where: { ...this.governance.scope(), id: requestId },
                lock: { mode: 'pessimistic_write' }
            })
            const activeAttempt = deliveryAttempts(request).at(-1)
            if (request.changeId && !(activeAttempt?.mode === 'assistant' && !activeAttempt.changeId))
                throw skillGovernanceError('skill_triage_already_submitted')
            if (input.engineeringProjectId && input.engineeringProjectId !== skill.engineeringProjectId)
                throw skillGovernanceError('skill_triage_project_mismatch')
            const replay = request.revision === input.expectedRevision + 1 && isDeepStrictEqual(request.triage, input)
            if (replay) return
            if (request.revision !== input.expectedRevision)
                throw skillGovernanceError('skill_request_revision_conflict')
            const attempts = deliveryAttempts(request)
            const attempt = attempts.at(-1)
            if (attempt?.candidate) throw skillGovernanceError('skill_delivery_triage_already_started')
            if (attempt?.mode === 'assistant') {
                if (
                    attempt.triageOperationId ||
                    (input.deliveryBindingId && input.deliveryBindingId !== attempt.bindingId)
                )
                    throw skillGovernanceError('skill_delivery_triage_already_started')
                attempt.triage = input
                if (operationId) attempt.triageOperationId = operationId
            } else if (['skill_defect', 'capability_gap'].includes(input.kind)) {
                const selected = await this.delivery.selection(context, input.deliveryBindingId ?? attempt?.bindingId)
                attempts.push({
                    id: randomUUID(),
                    bindingId: selected.id,
                    ...(selected.templateRef === skillPipelineRefs.assistantTemplate
                        ? { mode: 'assistant' as const }
                        : {}),
                    triage: input,
                    candidate: null,
                    changeId: null
                })
            } else if (attempts.length) {
                throw skillGovernanceError('skill_delivery_triage_already_started')
            }
            await manager.update(
                SkillImprovementRequest,
                { ...this.governance.scope(), id: requestId, revision: input.expectedRevision },
                { triage: input, deliveryAttempts: attempts, revision: input.expectedRevision + 1 }
            )
        })
        const delivery = await this.ensureRequestDelivery(skill.id, requestId)
        return {
            ...this.requestSummary(await this.requests.findOneByOrFail({ ...this.governance.scope(), id: requestId })),
            delivery
        }
    }
    async ensureRequestDelivery(skillId: string, requestId: string) {
        const skill = await this.governance.get(skillId, 'edit')
        const request = await this.requests.findOneByOrFail({ ...this.governance.scope(), id: requestId, skillId })
        return this.delivery.ensure(
            { actor: this.governance.identity(), projectId: skill.engineeringProjectId },
            skill,
            request
        )
    }
    async skillRequests(skillId: string, page = 1, pageSize = 20) {
        await this.governance.get(skillId, 'read')
        const [rows, total] = await this.requests.findAndCount({
            where: { ...this.governance.scope(), skillId },
            order: { createdAt: 'DESC', id: 'ASC' },
            skip: (page - 1) * pageSize,
            take: pageSize
        })
        // Only deliberately shared summaries cross the engineering boundary, never raw conversations.
        return {
            items: rows.map((row) => ({
                ...this.requestSummary(row),
                changeId: row.changeId,
                expected: row.feedback.expected,
                actual: row.feedback.actual
            })),
            total,
            page,
            pageSize
        }
    }
}
