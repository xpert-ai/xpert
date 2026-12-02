import { Injectable } from '@nestjs/common'
import { skillPipelineRefs as refs } from '@xpert-ai/contracts'
import {
    ProjectPipelineRuntimeAdapterProvider,
    type ProjectPipelineAssistantContext,
    type ProjectPipelineOperationContext
} from '@xpert-ai/plugin-sdk'
import { SkillAssistantDeliveryService } from './skill-assistant-delivery.service'

@Injectable()
abstract class SkillAssistantOperation {
    readonly kind = 'assistant_operation' as const
    abstract readonly phase: 'feedback' | 'candidate'
    abstract readonly ref: string
    constructor(protected readonly service: SkillAssistantDeliveryService) {}
    prepare(context: ProjectPipelineAssistantContext) {
        return this.service.prepare(context, this.phase)
    }
    collect(context: ProjectPipelineAssistantContext) {
        return this.service.collect(context, this.phase)
    }
}
@Injectable()
@ProjectPipelineRuntimeAdapterProvider('assistant_operation', refs.triage)
export class SkillAssistantTriage extends SkillAssistantOperation {
    readonly phase = 'feedback' as const
    readonly ref = refs.triage
}
@Injectable()
@ProjectPipelineRuntimeAdapterProvider('assistant_operation', refs.author)
export class SkillAssistantAuthor extends SkillAssistantOperation {
    readonly phase = 'candidate' as const
    readonly ref = refs.author
}
@Injectable()
@ProjectPipelineRuntimeAdapterProvider('operation', refs.evaluate)
export class SkillCandidateEvaluation {
    readonly kind = 'operation' as const
    readonly ref = refs.evaluate
    constructor(private readonly service: SkillAssistantDeliveryService) {}
    execute(context: ProjectPipelineOperationContext) {
        return this.service.evaluate(context)
    }
    inspect(context: ProjectPipelineOperationContext) {
        return this.service.evaluate(context)
    }
    async cancel(context: ProjectPipelineOperationContext) {
        // Stop tracking this task; Evolution owns cancellation of its independently governed change.
        return { status: 'cancelled' as const, receiptKey: context.idempotencyKey }
    }
}
export const SKILL_ASSISTANT_ADAPTERS = [SkillAssistantTriage, SkillAssistantAuthor, SkillCandidateEvaluation]
