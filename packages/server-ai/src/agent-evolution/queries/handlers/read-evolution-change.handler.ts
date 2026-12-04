import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { EvolutionChangeStore } from '../../changes/change.store'
import { ReadEvolutionChangeQuery } from '../read-evolution-change.query'
@QueryHandler(ReadEvolutionChangeQuery)
export class ReadEvolutionChangeHandler implements IQueryHandler<ReadEvolutionChangeQuery> {
    constructor(private readonly store: EvolutionChangeStore) {}
    execute({ scope, changeId, manager, lock }: ReadEvolutionChangeQuery) {
        return this.store.read(manager, scope, changeId, lock)
    }
}
