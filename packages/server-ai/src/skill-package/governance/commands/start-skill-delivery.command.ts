import { Command } from '@nestjs/cqrs'
import type { SkillDeliveryStart, ProjectPipelineStartReceipt } from '@xpert-ai/contracts'

/** Start or recover delivery for shared feedback under live engineering Project authority.
 * Call with validated input and trusted user context. Preparation commits before orchestration;
 * an explicit new attempt may replace a failed round, but never overwrites its evidence. */
export class StartSkillDeliveryCommand extends Command<ProjectPipelineStartReceipt> {
    constructor(readonly input: SkillDeliveryStart) {
        super()
    }
}
