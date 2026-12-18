import { Command } from '@nestjs/cqrs'
import type { AgentEventBinding } from '../agent-event/agent-event.entity'
import type { EventClaim } from '../agent-event/agent-event.store'

export class InvalidGroupDecision extends Error {}

export class DeliverGroupEvent extends Command<void> {
    constructor(
        readonly binding: AgentEventBinding,
        readonly claim: EventClaim,
        readonly summary: import('@xpert-ai/contracts').AgentEventPresentation,
        readonly signal: AbortSignal
    ) {
        super()
    }
}
