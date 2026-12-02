import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { EvolutionChangeStore } from '../../changes/change.store'
import { FindEvolutionChangeQuery } from '../index'

@QueryHandler(FindEvolutionChangeQuery)
export class FindEvolutionChangeHandler implements IQueryHandler<FindEvolutionChangeQuery> {
    constructor(private readonly store: EvolutionChangeStore) {}
    async execute({ scope, targetId, requestId, manager }: FindEvolutionChangeQuery) {
        return (await this.store.list({ ...scope, targetId, requestId }, manager))[0] ?? null
    }
}
