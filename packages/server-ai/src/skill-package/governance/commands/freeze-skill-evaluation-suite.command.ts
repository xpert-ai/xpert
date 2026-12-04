import { Command } from '@nestjs/cqrs'
import type { SkillEvaluationSuiteInput, SkillEvaluationSuiteReceipt } from '@xpert-ai/contracts'
export type { SkillEvaluationSuiteReceipt } from '@xpert-ai/contracts'

/**
 * Freeze independent acceptance criteria before candidate evaluation; this does not execute or publish a skill.
 * Call with validated input in an authenticated user context. The handler requires an active engineering Project,
 * current access and an assigned reviewer distinct from the maintainer; expected answers remain in platform storage.
 */
export class FreezeSkillEvaluationSuiteCommand extends Command<SkillEvaluationSuiteReceipt> {
    constructor(
        readonly skillId: string,
        readonly input: SkillEvaluationSuiteInput
    ) {
        super()
    }
}
