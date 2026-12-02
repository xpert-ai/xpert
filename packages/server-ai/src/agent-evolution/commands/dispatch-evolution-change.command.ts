import { Command } from '@nestjs/cqrs'
import type { EvolutionChangeIdentity } from '@xpert-ai/contracts'

/** Dispatch a committed preparation using its stable job identity. Call after authorizing the owning resource; safe to retry. */
export class DispatchEvolutionChangeCommand extends Command<void> {
    constructor(readonly input: EvolutionChangeIdentity & { changeId: string }) {
        super()
    }
}
