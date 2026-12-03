import { Query } from '@nestjs/cqrs'
import type { EvolutionChange, EvolutionChangeIdentity } from '@xpert-ai/contracts'
import type { EntityManager } from 'typeorm'

/** Find the original submission receipt in a domain transaction; callers authorize the owning resource before reading it. */
export class FindEvolutionChangeQuery extends Query<EvolutionChange | null> {
    constructor(
        readonly scope: EvolutionChangeIdentity,
        readonly targetId: string,
        readonly requestId: string,
        readonly manager: EntityManager
    ) {
        super()
    }
}
