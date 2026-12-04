// Freeze serializes with candidate edits on the skill row. Replays return their original
// receipt without reactivating an older suite. No expected answers leave this operation.
// Role and Project access are checked again after waiting for the lock.
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { skillEvaluationSuiteSchema, type SkillEvaluationSuiteInput } from '@xpert-ai/contracts'
import { XpertProjectAccessService } from '../../../../xpert-project/services/project-access.service'
import { ManagedSkill, ManagedSkillEvaluationSuite } from '../../skill-governance.entities'
import { SkillGovernanceService } from '../../skill-governance.service'
import { skillGovernanceError } from '../../skill-governance.errors'
import { skillBytesHash } from '../../package-snapshot'
import { FreezeSkillEvaluationSuiteCommand, type SkillEvaluationSuiteReceipt } from '../index'

/** Stable field ordering also matches historical suites after PostgreSQL JSONB reorders their properties. */
function specification(input: SkillEvaluationSuiteInput): SkillEvaluationSuiteInput {
    return {
        requestId: input.requestId,
        expectedRevision: input.expectedRevision,
        interpreter: input.interpreter,
        entrypoint: input.entrypoint,
        cases: input.cases.map(({ key, input, expected }) => ({ key, input, expected }))
    }
}

@CommandHandler(FreezeSkillEvaluationSuiteCommand)
export class FreezeSkillEvaluationSuiteHandler implements ICommandHandler<FreezeSkillEvaluationSuiteCommand> {
    constructor(
        @InjectRepository(ManagedSkillEvaluationSuite) private readonly suites: Repository<ManagedSkillEvaluationSuite>,
        private readonly governance: SkillGovernanceService,
        private readonly projects: XpertProjectAccessService
    ) {}

    async execute({ skillId, input }: FreezeSkillEvaluationSuiteCommand): Promise<SkillEvaluationSuiteReceipt> {
        const actor = this.governance.identity()
        const scope = { tenantId: actor.tenantId, organizationId: actor.organizationId }
        this.assertEvaluator(await this.governance.get(skillId), actor.userId)
        const frozen = specification(input)
        const serialized = JSON.stringify(frozen)
        if (Buffer.byteLength(serialized, 'utf8') > 4 * 1024 * 1024)
            throw skillGovernanceError('skill_evaluation_suite_too_large')
        const hash = skillBytesHash(serialized)

        return this.suites.manager.transaction(async (manager) => {
            const skills = manager.getRepository(ManagedSkill)
            const current = await skills.findOne({
                where: { ...scope, id: skillId },
                lock: { mode: 'pessimistic_write' }
            })
            if (!current) throw skillGovernanceError('managed_skill_not_found')
            // Role changes and Project access revocation may have happened while waiting for the row lock.
            await this.projects.assertCanUse(current.engineeringProjectId)
            this.assertEvaluator(current, actor.userId)
            const rows = manager.getRepository(ManagedSkillEvaluationSuite)
            const existing = await rows.findOneBy({ ...scope, skillId, requestId: frozen.requestId })
            if (existing) {
                const parsed = skillEvaluationSuiteSchema.safeParse(existing.specification)
                if (
                    !parsed.success ||
                    parsed.data.requestId !== existing.requestId ||
                    skillBytesHash(JSON.stringify(specification(parsed.data))) !== existing.hash
                )
                    throw skillGovernanceError('skill_suite_changed')
                if (existing.hash !== hash || existing.evaluatorId !== actor.userId)
                    throw skillGovernanceError('skill_suite_request_conflict')
                return this.receipt(existing, parsed.data)
            }
            if (current.revision !== frozen.expectedRevision)
                throw skillGovernanceError('skill_draft_revision_conflict')
            const row = await rows.save(
                rows.create({
                    ...scope,
                    skillId,
                    requestId: frozen.requestId,
                    evaluatorId: actor.userId,
                    hash,
                    specification: frozen
                })
            )
            await skills.update(
                { ...scope, id: skillId },
                {
                    evaluationSuiteId: row.id,
                    revision: current.revision + 1
                }
            )
            return this.receipt(row, frozen)
        })
    }

    private assertEvaluator(skill: ManagedSkill, actorId: string) {
        if (actorId === skill.maintainerId || !skill.reviewerIds.includes(actorId))
            throw skillGovernanceError('skill_independent_evaluator_required')
    }

    private receipt(row: ManagedSkillEvaluationSuite, suite: SkillEvaluationSuiteInput): SkillEvaluationSuiteReceipt {
        return {
            id: row.id,
            hash: row.hash,
            count: suite.cases.length,
            evaluatorId: row.evaluatorId,
            revision: suite.expectedRevision + 1
        }
    }
}
