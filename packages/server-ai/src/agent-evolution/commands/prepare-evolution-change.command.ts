import { Command } from '@nestjs/cqrs'
import type { EvolutionChange, SubmitEvolutionChange } from '@xpert-ai/contracts'
import type { EntityManager } from 'typeorm'

/**
 * Persist a change and its job in the caller's domain transaction, without dispatching work.
 * Host callers authorize their target resource and supply trusted actor scope. After commit,
 * dispatch the returned change through DispatchEvolutionChangeCommand, including on retries.
 */
export class PrepareEvolutionChangeCommand extends Command<EvolutionChange> {
    constructor(
        readonly input: SubmitEvolutionChange,
        readonly manager: EntityManager
    ) {
        super()
    }
}
