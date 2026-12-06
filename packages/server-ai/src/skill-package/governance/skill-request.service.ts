// User confirmation is independent of publication. Only the feedback author may
// choose or verify, and verification requires their successful post-adoption run.
import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { In, Repository, type EntityManager } from 'typeorm'
import { isDeepStrictEqual } from 'node:util'
import {
    SKILL_EVOLUTION_TARGET,
    XpertAgentExecutionStatusEnum,
    type SkillAdoptionChoiceInput,
    type SkillVerificationInput
} from '@xpert-ai/contracts'
import { ReadEvolutionChangeQuery } from '../../agent-evolution/queries/index'
import { ListProjectSkillsCommand, ReadManagedExecutionSkillsCommand } from '../../xpert-project/commands/index'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { AdoptSkillVersionCommand } from './commands/index'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillImprovementService } from './skill-improvement.service'
import { SkillImprovementRequest } from './skill-governance.entities'
import { hasManagedSkillRead } from './skill-execution-evidence'
import { skillGovernanceError } from './skill-governance.errors'
import { skillEvolutionInputSchema } from './skill-evolution-input'

@Injectable()
export class SkillRequestService {
    constructor(
        private readonly governance: SkillGovernanceService,
        private readonly improvement: SkillImprovementService,
        private readonly projects: XpertProjectAccessService,
        private readonly accessRuntime: ProjectAccessRuntimeService,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus,
        @InjectRepository(SkillImprovementRequest) private readonly requests: Repository<SkillImprovementRequest>,
        @InjectRepository(XpertAgentExecution) private readonly executions: Repository<XpertAgentExecution>
    ) {}

    private where(id: string) {
        return { ...this.governance.scope(), id, submittedById: this.governance.identity().userId }
    }

    private async own(id: string, manager?: EntityManager) {
        const row = await (manager?.getRepository(SkillImprovementRequest) ?? this.requests).findOne({
            where: this.where(id),
            ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {})
        })
        if (!row) throw skillGovernanceError('skill_request_not_found')
        await this.projects.assertCanRead(row.projectId)
        return row
    }

    private async change(row: SkillImprovementRequest) {
        if (!row.changeId) return null
        const change = await this.queries.execute(
            new ReadEvolutionChangeQuery(this.governance.scope(), row.changeId, this.requests.manager)
        )
        if (change.targetId !== SKILL_EVOLUTION_TARGET) throw skillGovernanceError('skill_pipeline_target_mismatch')
        const input = skillEvolutionInputSchema.parse(change.candidateInput)
        if (input.skillId !== row.skillId || !input.requestIds.includes(row.id))
            throw skillGovernanceError('skill_pipeline_request_mismatch')
        return change
    }

    private async status(row: SkillImprovementRequest) {
        const { role, project } = await this.projects.assertCanRead(row.projectId)
        const installed = await this.commands.execute(new ListProjectSkillsCommand(row.projectId, 'view'))
        const binding = installed.items.find((item) => item.managedVersion?.skillId === row.skillId)?.managedVersion
        const change = await this.change(row)
        return {
            ...this.improvement.requestSummary(row),
            progress:
                row.verification?.verdict === 'confirmed'
                    ? 'user_confirmed'
                    : row.verification?.verdict === 'still_failing'
                      ? 'still_failing'
                      : row.adoptionChoice === 'defer'
                        ? 'deferred'
                        : row.adoptedVersionId
                          ? 'awaiting_verification'
                          : (change?.status ?? (row.triage ? 'triaged' : 'submitted')),
            availableVersionId: change?.status === 'published' ? (change.receipt?.resource.resourceId ?? null) : null,
            currentVersionId: binding?.versionId ?? null,
            currentBindingRevision: binding?.revision ?? 0,
            canAdopt: project.status !== 'archived' && ['owner', 'manager', 'editor'].includes(role)
        }
    }

    async mine(page = 1, pageSize = 20) {
        const ids = (await this.accessRuntime.listReadable({ actor: this.governance.identity() })).map(
            (item) => item.projectId
        )
        if (!ids.length) return { items: [], total: 0, page, pageSize }
        const [rows, total] = await this.requests.findAndCount({
            where: { ...this.governance.scope(), submittedById: this.governance.identity().userId, projectId: In(ids) },
            order: { createdAt: 'DESC', id: 'ASC' },
            skip: (page - 1) * pageSize,
            take: pageSize
        })
        return { items: await Promise.all(rows.map((row) => this.status(row))), total, page, pageSize }
    }

    async choose(requestId: string, input: SkillAdoptionChoiceInput) {
        const row = await this.requests.manager.transaction(async (manager) => {
            const row = await this.own(requestId, manager)
            await this.projects.assertCanUse(row.projectId)
            if (input.adoption && input.adoption.projectId !== row.projectId)
                throw skillGovernanceError('skill_request_published_version_required')
            const replay =
                row.revision === input.expectedRevision + 1 &&
                row.adoptionChoice === input.choice &&
                row.adoptedVersionId === (input.adoption?.versionId ?? null)
            if (!replay && row.revision !== input.expectedRevision)
                throw skillGovernanceError('skill_request_revision_conflict')
            if (replay && input.adoption) {
                const installed = await this.commands.execute(new ListProjectSkillsCommand(row.projectId, 'view'))
                const binding = installed.items.find(
                    (item) => item.managedVersion?.skillId === row.skillId
                )?.managedVersion
                if (
                    binding?.adoptionId !== input.adoption.requestId ||
                    binding.revision !== input.adoption.expectedRevision + 1 ||
                    binding.versionId !== row.adoptedVersionId
                )
                    throw skillGovernanceError('skill_request_revision_conflict')
            }
            if (row.verification) throw skillGovernanceError('skill_request_verification_complete')
            if (input.choice === 'defer' && row.adoptedVersionId) throw skillGovernanceError('skill_already_adopted')
            if (input.choice === 'adopt') {
                const change = await this.change(row)
                if (
                    !input.adoption ||
                    change?.status !== 'published' ||
                    change.receipt?.resource.resourceId !== input.adoption.versionId
                )
                    throw skillGovernanceError('skill_request_published_version_required')
                // File installation commits outside SQL. Reuse its exact request ID on retry;
                // a newer Project binding rejects the old revision rather than being rolled back.
                await this.commands.execute(new AdoptSkillVersionCommand(row.skillId, input.adoption))
            }
            if (!replay) {
                row.adoptionChoice = input.choice
                row.adoptedVersionId = input.adoption?.versionId ?? null
                row.adoptedAt = input.adoption ? new Date() : null
                row.revision += 1
                await manager.getRepository(SkillImprovementRequest).save(row)
            }
            return row
        })
        return this.status(row)
    }

    private ownExecutions(projectId: string) {
        return this.executions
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
    }

    private async canVerify(row: SkillImprovementRequest, execution: XpertAgentExecution | null) {
        if (
            !execution ||
            !row.adoptedAt ||
            execution.createdAt < row.adoptedAt ||
            execution.status !== XpertAgentExecutionStatusEnum.SUCCESS
        )
            return false
        if (
            !hasManagedSkillRead(await this.improvement.ownExecutionMessages(execution), {
                executionId: execution.id,
                projectId: row.projectId,
                skillId: row.skillId,
                versionId: row.adoptedVersionId
            })
        )
            return false
        const frozen = await this.commands.execute(new ReadManagedExecutionSkillsCommand(row.projectId, execution.id))
        return frozen.some(
            (skill) => skill.id === row.skillId && skill.managedVersion?.versionId === row.adoptedVersionId
        )
    }

    async verificationExecutions(requestId: string) {
        const row = await this.own(requestId)
        if (!row.adoptedVersionId || !row.adoptedAt) return { items: [] }
        const executions = await this.ownExecutions(row.projectId)
            .andWhere('e.status = :status AND e."createdAt" >= :adoptedAt', {
                status: XpertAgentExecutionStatusEnum.SUCCESS,
                adoptedAt: row.adoptedAt
            })
            .orderBy('e.createdAt', 'DESC')
            .addOrderBy('e.id', 'ASC')
            .take(50)
            .getMany()
        const items: Array<{ executionId: string; createdAt: string }> = []
        for (const execution of executions)
            if (await this.canVerify(row, execution))
                items.push({ executionId: execution.id, createdAt: execution.createdAt.toISOString() })
        return { items }
    }

    async verify(requestId: string, input: SkillVerificationInput) {
        const row = await this.requests.manager.transaction(async (manager) => {
            const row = await this.own(requestId, manager)
            await this.projects.assertCanUse(row.projectId)
            if (row.verification) {
                if (isDeepStrictEqual(row.verification, input)) return row
                throw skillGovernanceError('skill_request_verification_complete')
            }
            if (
                row.revision !== input.expectedRevision ||
                row.adoptionChoice !== 'adopt' ||
                row.adoptedVersionId !== input.versionId
            )
                throw skillGovernanceError('skill_request_adoption_required')
            const execution = await this.ownExecutions(row.projectId)
                .andWhere('e.id = :executionId', { executionId: input.executionId })
                .getOne()
            if (!(await this.canVerify(row, execution)))
                throw skillGovernanceError('skill_verification_execution_required')
            row.verification = input
            row.verificationExecutionId = input.executionId
            row.revision += 1
            await manager.getRepository(SkillImprovementRequest).save(row)
            return row
        })
        return this.status(row)
    }
}
