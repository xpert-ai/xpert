import { Query } from '@nestjs/cqrs'
import type { EvolutionChange, EvolutionChangeIdentity } from '@xpert-ai/contracts'
import type { EntityManager } from 'typeorm'
/**
 * Read a scoped lifecycle fact after authorizing its owning resource.
 * Use lock inside a caller-owned transaction when a domain write must serialize with review/publication.
 */
export class ReadEvolutionChangeQuery extends Query<EvolutionChange> {
    constructor(
        readonly scope: EvolutionChangeIdentity,
        readonly changeId: string,
        readonly manager: EntityManager,
        readonly lock = false
    ) {
        super()
    }
}
