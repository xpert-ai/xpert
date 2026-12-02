import { Query } from '@nestjs/cqrs'
import type { EvolutionChange, EvolutionChangeIdentity } from '@xpert-ai/contracts'
import type { EntityManager } from 'typeorm'
/** Read a scoped lifecycle fact inside the caller's transaction. Host callers authorize their owning resource first. */
export class ReadEvolutionChangeQuery extends Query<EvolutionChange> {
    constructor(
        readonly scope: EvolutionChangeIdentity,
        readonly changeId: string,
        readonly manager: EntityManager
    ) {
        super()
    }
}
