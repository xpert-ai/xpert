import { ForbiddenException } from '@nestjs/common'
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { ResolveManagedModelResourceQuery } from '../../../model-access/queries/index'
import { managedQueryEmbedding } from '../../embedding/managed-query-embedding'
import { KnowledgebaseService } from '../../management/knowledgebase.service'

@QueryHandler(ResolveManagedModelResourceQuery)
export class ResolveManagedResourceHandler implements IQueryHandler<ResolveManagedModelResourceQuery> {
    constructor(private readonly libraries: KnowledgebaseService) {}

    async execute({ resourceId, context }: ResolveManagedModelResourceQuery) {
        if (typeof resourceId !== 'string' || !resourceId.trim()) throw new ForbiddenException()
        const kb = await this.libraries.findOneForSearch(
            resourceId,
            {
                relations: ['copilotModel', 'copilotModel.copilot', 'copilotModel.copilot.modelProvider']
            },
            context
        )
        if (!kb || kb.id !== resourceId) throw new ForbiddenException()
        const proof = managedQueryEmbedding(kb)
        if (!proof) throw new ForbiddenException()
        return proof
    }
}
