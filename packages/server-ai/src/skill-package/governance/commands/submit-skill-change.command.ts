import { Command } from '@nestjs/cqrs'
import type { EvolutionChange, SubmitSkillChange } from '@xpert-ai/contracts'
import type { ProjectPipelineOperationContext } from '@xpert-ai/plugin-sdk'

/**
 * Submit exact skill and independent-suite snapshots to Evolution after engineering Project edit authorization.
 * Call with validated input and trusted user context. Feedback links commit with preparation before dispatch;
 * the returned preparing status is a receipt, not an evaluation or publication result.
 * Platform evaluation adapters also supply their persisted work for cancellation and subject fencing.
 */
export class SubmitSkillChangeCommand extends Command<EvolutionChange> {
    constructor(
        readonly skillId: string,
        readonly input: SubmitSkillChange,
        readonly work?: ProjectPipelineOperationContext
    ) {
        super()
    }
}
