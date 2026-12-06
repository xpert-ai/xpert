// Preparation locks Project before feedback, matching delivery cancellation and Assistant writes.
// Orchestration follows commit so a failed dispatch can recover the same preparation attempt.
import { CommandBus, QueryBus, CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { randomUUID } from 'node:crypto'
import { t } from 'i18next'
import { skillPipelineRefs } from '@xpert-ai/contracts'
import { ReadEvolutionChangeQuery } from '../../../../agent-evolution/queries/index'
import { EnsureProjectDeliveryCommand } from '../../../../xpert-project/commands/index'
import { ResolveProjectDeliveryBindingQuery } from '../../../../xpert-project/queries/index'
import { SkillGovernanceService } from '../../skill-governance.service'
import { SkillImprovementRequest } from '../../skill-governance.entities'
import { SkillPipelineService } from '../../skill-pipeline.service'
import { SkillDeliveryPreparationService, deliveryAttempts } from '../../skill-delivery-preparation.service'
import { skillGovernanceError } from '../../skill-governance.errors'
import { StartSkillDeliveryCommand } from '../index'

@CommandHandler(StartSkillDeliveryCommand)
export class StartSkillDeliveryHandler implements ICommandHandler<StartSkillDeliveryCommand> {
    constructor(
        private readonly governance: SkillGovernanceService,
        private readonly delivery: SkillDeliveryPreparationService,
        private readonly pipeline: SkillPipelineService,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus
    ) {}

    async execute({ input }: StartSkillDeliveryCommand) {
        const skill = await this.governance.get(input.skillId, 'edit')
        const actor = this.governance.identity(),
            scope = this.governance.scope()
        const context = { actor, projectId: skill.engineeringProjectId }
        await this.governance.skills.manager.transaction(async (manager) => {
            await this.delivery.guard(manager, context, 'start', skill.id, [input.improvementRequestId])
            const selection = await this.queries.execute(
                new ResolveProjectDeliveryBindingQuery(
                    context,
                    skillPipelineRefs.subject,
                    input.bindingId,
                    skillPipelineRefs.assistantTemplate,
                    manager
                )
            )
            const request = await manager.findOne(SkillImprovementRequest, {
                where: { ...scope, id: input.improvementRequestId, skillId: skill.id },
                lock: { mode: 'pessimistic_write' }
            })
            if (!request) throw skillGovernanceError('skill_request_not_found')
            if (input.changeId && request.changeId !== input.changeId)
                throw skillGovernanceError('skill_pipeline_subject_changed')
            const attempts = deliveryAttempts(request),
                latest = attempts.at(-1)
            if (input.attemptRequestId && attempts.some((attempt) => attempt.id === input.attemptRequestId)) {
                if (latest?.id !== input.attemptRequestId || latest.bindingId !== input.bindingId)
                    throw skillGovernanceError('skill_delivery_work_inactive')
                return
            }
            if (latest?.bindingId === input.bindingId && !input.attemptRequestId) return
            if (!latest && selection.templateRef !== skillPipelineRefs.assistantTemplate && !input.attemptRequestId)
                return // Legacy Evolution-only feedback keeps its original subject.
            if (
                selection.templateRef !== skillPipelineRefs.assistantTemplate ||
                (latest && (latest.mode !== 'assistant' || latest.bindingId !== input.bindingId || !latest.changeId)) ||
                (!latest && request.changeId)
            )
                throw skillGovernanceError('skill_delivery_existing_round')
            if (latest?.changeId) {
                const change = await this.queries.execute(new ReadEvolutionChangeQuery(scope, latest.changeId, manager))
                if (
                    !['rejected', 'test_failed', 'failed', 'stale'].includes(change.status) &&
                    !(
                        change.status === 'published' &&
                        request.changeId === latest.changeId &&
                        request.verification?.verdict === 'still_failing'
                    )
                )
                    throw skillGovernanceError('skill_request_already_linked')
            }
            attempts.push({
                id: input.attemptRequestId ?? randomUUID(),
                bindingId: input.bindingId,
                mode: 'assistant',
                triage: null,
                candidate: null,
                changeId: null
            })
            await manager.update(
                SkillImprovementRequest,
                { ...scope, id: request.id, revision: request.revision },
                {
                    deliveryAttempts: attempts,
                    revision: request.revision + 1
                }
            )
        })
        const objectKey = `${skill.id}/${input.improvementRequestId}`
        await this.pipeline.resolve(context, objectKey)
        return this.commands.execute(
            new EnsureProjectDeliveryCommand(context, {
                bindingId: input.bindingId,
                context: objectKey,
                triggerKey: objectKey,
                title: t('server-ai:SkillDelivery.Title', {
                    defaultValue: '{{name}} · Skill improvement delivery',
                    name: skill.name
                })
            })
        )
    }
}
