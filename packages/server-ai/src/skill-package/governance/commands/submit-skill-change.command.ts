import { Command } from '@nestjs/cqrs'
import type { EvolutionChange, SubmitSkillChange } from '@xpert-ai/contracts'

/**
 * Submit exact skill and independent-suite snapshots to Evolution after engineering Project edit authorization.
 * Call with validated input and trusted user context. Feedback links commit with preparation before dispatch;
 * the returned preparing status is a receipt, not an evaluation or publication result.
 */
export class SubmitSkillChangeCommand extends Command<EvolutionChange> {
    constructor(
        readonly skillId: string,
        readonly input: SubmitSkillChange
    ) {
        super()
    }
}
