import { skillGovernanceError } from './skill-governance.errors'
import { Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { EntityManager } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { skillDeliveryAttemptSchema, skillPipelineRefs, type SkillDeliveryAttempt } from '@xpert-ai/contracts'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { ReadEvolutionChangeQuery } from '../../agent-evolution/queries/index'
import { EnsureProjectDeliveryCommand } from '../../xpert-project/commands/index'
import { ResolveProjectDeliveryBindingQuery } from '../../xpert-project/queries/index'
import { SkillImprovementRequest, type ManagedSkill } from './skill-governance.entities'

export const deliveryAttempts = (request: Pick<SkillImprovementRequest, 'deliveryAttempts'>) =>
    z.array(skillDeliveryAttemptSchema).parse(request.deliveryAttempts ?? [])

@Injectable()
export class SkillDeliveryPreparationService {
    constructor(
        private readonly commands: CommandBus,
        private readonly queries: QueryBus
    ) {}

    selection(context: ProjectPipelineContext, bindingId?: string) {
        return this.queries.execute(
            new ResolveProjectDeliveryBindingQuery(
                context,
                skillPipelineRefs.subject,
                bindingId,
                skillPipelineRefs.assistantTemplate
            )
        )
    }
    async binding(context: ProjectPipelineContext, bindingId?: string) {
        return (await this.selection(context, bindingId)).id
    }
    async candidate(
        manager: EntityManager,
        context: ProjectPipelineContext,
        skillId: string,
        requestIds: string[],
        candidate: NonNullable<SkillDeliveryAttempt['candidate']>
    ) {
        const scope = { tenantId: context.actor.tenantId, organizationId: context.actor.organizationId }
        const requests = await this.validateCandidateRequests(manager, context, skillId, requestIds)
        for (const request of requests) {
            const attempts = deliveryAttempts(request)
            let attempt = attempts[attempts.length - 1]
            if (!attempt) {
                const selected = await this.selection(context)
                attempt = {
                    id: randomUUID(),
                    bindingId: selected.id,
                    ...(selected.templateRef === skillPipelineRefs.assistantTemplate
                        ? { mode: 'assistant' as const }
                        : {}),
                    triage: request.triage!,
                    candidate: null,
                    changeId: null
                }
                attempts.push(attempt)
            }
            if (attempt.candidate?.snapshotId === candidate.snapshotId) continue
            if (attempt.candidate) {
                attempt = { ...attempt, id: randomUUID(), candidate: null, changeId: null }
                attempts.push(attempt)
            }
            attempt.candidate = candidate
            await manager.update(
                SkillImprovementRequest,
                { ...scope, id: request.id, revision: request.revision },
                { deliveryAttempts: attempts, revision: request.revision + 1 }
            )
        }
    }

    async validateCandidateRequests(
        manager: EntityManager,
        context: ProjectPipelineContext,
        skillId: string,
        requestIds: string[]
    ) {
        const scope = { tenantId: context.actor.tenantId, organizationId: context.actor.organizationId }
        const requests: SkillImprovementRequest[] = []
        for (const id of [...new Set(requestIds)].sort()) {
            const request = await manager.findOne(SkillImprovementRequest, {
                where: { ...scope, id, skillId },
                lock: { mode: 'pessimistic_write' }
            })
            if (!request || !['skill_defect', 'capability_gap'].includes(request.triage?.kind))
                throw skillGovernanceError('skill_request_triage_required')
            const attempts = deliveryAttempts(request)
            const attempt = attempts.at(-1)
            if (attempt?.mode === 'assistant' && !attempt.triage)
                throw skillGovernanceError('skill_request_triage_required')
            if (!attempt) await this.binding(context)
            const linkedChange = attempt?.changeId ?? (!attempt ? request.changeId : null)
            if (linkedChange) {
                if (attempt?.mode === 'assistant') throw skillGovernanceError('skill_delivery_restart_required')
                const change = await this.queries.execute(new ReadEvolutionChangeQuery(scope, linkedChange, manager))
                if (
                    !['rejected', 'test_failed', 'failed', 'stale'].includes(change.status) &&
                    !(change.status === 'published' && request.verification?.verdict === 'still_failing')
                )
                    throw skillGovernanceError('skill_request_already_linked')
            }
            requests.push(request)
        }
        return requests
    }

    ensure(
        context: ProjectPipelineContext,
        skill: Pick<ManagedSkill, 'id' | 'name'>,
        request: SkillImprovementRequest
    ) {
        const attempt = deliveryAttempts(request).at(-1)
        if (!attempt) return Promise.resolve(null) // Existing Evolution-only rounds retain their original identity.
        const objectKey = `${skill.id}/${request.id}`
        return this.commands.execute(
            new EnsureProjectDeliveryCommand(context, {
                bindingId: attempt.bindingId,
                objectKey,
                triggerKey: objectKey,
                title: t('server-ai:SkillDelivery.Title', {
                    defaultValue: '{{name}} · Skill improvement delivery',
                    name: skill.name
                })
            })
        )
    }
}
