import { skillGovernanceError } from './skill-governance.errors'
import { SkillParticipantsService } from './skill-participants.service'
import type { ProjectPipelineResponsibilityContext } from '@xpert-ai/plugin-sdk'
import type { ProjectPipelineParticipantUpdate } from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import { z } from 'zod/v3'
import type { ProjectPipelineJsonValue } from '@xpert-ai/contracts'
import {
    skillPipelineRefs as refs,
    skillDeliveryFactSchema,
    type SkillDeliveryStage,
    type ProjectPipelineEvidenceRef,
    type ProjectPipelineSubjectVersion
} from '@xpert-ai/contracts'
import {
    ProjectPipelineRuntimeAdapterProvider,
    type ProjectPipelineContext,
    type ProjectPipelineOperationContext
} from '@xpert-ai/plugin-sdk'
import { SkillPipelineService } from './skill-pipeline.service'

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('subject', refs.subject)
export class SkillDeliverySubject {
    readonly kind = 'subject' as const
    readonly ref = refs.subject
    constructor(
        private readonly service: SkillPipelineService,
        private readonly participants: SkillParticipantsService
    ) {}
    responsibilities(context: ProjectPipelineContext, input: ProjectPipelineResponsibilityContext) {
        return this.participants.describe(context, input)
    }
    configureParticipant(
        context: ProjectPipelineContext,
        input: ProjectPipelineResponsibilityContext,
        update: ProjectPipelineParticipantUpdate
    ) {
        return this.participants.configure(context, input, update)
    }
    resolve(context: ProjectPipelineContext, input: ProjectPipelineJsonValue) {
        return this.service.resolve(context, z.string().min(1).parse(input))
    }
    checkCurrent(context: ProjectPipelineContext, version: ProjectPipelineSubjectVersion) {
        return this.service.current(context, version)
    }
}
@Injectable()
@ProjectPipelineRuntimeAdapterProvider('evidence', refs.evidence)
export class SkillDeliveryEvidence {
    readonly kind = 'evidence' as const
    readonly ref = refs.evidence
    constructor(private readonly service: SkillPipelineService) {}
    read(context: ProjectPipelineContext, reference: ProjectPipelineEvidenceRef) {
        return this.service.read(context, reference)
    }
}
@Injectable()
@ProjectPipelineRuntimeAdapterProvider('schema', refs.schema)
export class SkillDeliverySchema {
    readonly kind = 'schema' as const
    readonly ref = refs.schema
    parse(value: Parameters<typeof skillDeliveryFactSchema.parse>[0]) {
        return skillDeliveryFactSchema.parse(value)
    }
}
@Injectable()
@ProjectPipelineRuntimeAdapterProvider('policy', refs.route)
export class SkillDeliveryRoute {
    readonly kind = 'policy' as const
    readonly ref = refs.route
    constructor(private readonly service: SkillPipelineService) {}
    async evaluate(context: ProjectPipelineOperationContext) {
        const input = context.inputs.result
        if (input?.kind !== 'evidence') throw skillGovernanceError('skill_pipeline_evidence_required')
        const fact = await this.service.read(context, input.value)
        return { status: 'decided' as const, outcome: fact.outcome, evidence: [input.value] }
    }
}
@Injectable()
abstract class SkillWait {
    readonly kind = 'subscription' as const
    abstract readonly stage: SkillDeliveryStage
    get ref() {
        return `skill_engineering.wait-${this.stage}@1`
    }
    constructor(protected readonly service: SkillPipelineService) {}
    execute(context: ProjectPipelineOperationContext) {
        return this.service.observe(context, this.stage)
    }
    inspect(context: ProjectPipelineOperationContext) {
        return this.service.observe(context, this.stage)
    }
    async cancel(context: ProjectPipelineOperationContext) {
        // Cancellation ends this observation; it never revokes a publication or another user's choice.
        await this.service.resolve(context, context.subjects[0].objectKey)
        return { status: 'cancelled' as const, receiptKey: context.idempotencyKey }
    }
}

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('subscription', 'skill_engineering.wait-feedback@1')
export class SkillWaitFeedback extends SkillWait {
    readonly stage = 'feedback' as const
}

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('subscription', 'skill_engineering.wait-candidate@1')
export class SkillWaitCandidate extends SkillWait {
    readonly stage = 'candidate' as const
}

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('subscription', 'skill_engineering.wait-evaluation@1')
export class SkillWaitEvaluation extends SkillWait {
    readonly stage = 'evaluation' as const
}

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('subscription', 'skill_engineering.wait-review@1')
export class SkillWaitReview extends SkillWait {
    readonly stage = 'review' as const
}

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('subscription', 'skill_engineering.wait-publication@1')
export class SkillWaitPublication extends SkillWait {
    readonly stage = 'publication' as const
}

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('subscription', 'skill_engineering.wait-adoption@1')
export class SkillWaitAdoption extends SkillWait {
    readonly stage = 'adoption' as const
}

@Injectable()
@ProjectPipelineRuntimeAdapterProvider('subscription', 'skill_engineering.wait-verification@1')
export class SkillWaitVerification extends SkillWait {
    readonly stage = 'verification' as const
}

export const SKILL_PIPELINE_ADAPTERS = [
    SkillDeliverySubject,
    SkillDeliveryEvidence,
    SkillDeliverySchema,
    SkillDeliveryRoute,
    SkillWaitFeedback,
    SkillWaitCandidate,
    SkillWaitEvaluation,
    SkillWaitReview,
    SkillWaitPublication,
    SkillWaitAdoption,
    SkillWaitVerification
]
