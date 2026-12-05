import { Command } from '@nestjs/cqrs'
import type { AgentProjectAppReference } from '@xpert-ai/contracts'

/** Retains an authorized application version before a durable Project configuration is created. */
export class RetainAgentProjectAppCommand extends Command<void> {
    constructor(readonly reference: AgentProjectAppReference) {
        super()
    }
}
