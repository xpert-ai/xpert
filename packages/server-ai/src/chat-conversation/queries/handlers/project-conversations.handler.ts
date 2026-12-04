import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { IsNull, Repository } from 'typeorm'
import { ChatConversation } from '../../conversation.entity'
import { XpertProjectAccessService } from '../../../xpert-project/services/project-access.service'
import { creatorSummary } from '../../../shared/creator-summary'
import { ReadProjectConversationsQuery } from '../project-conversations.query'

/** Ordinary Project membership is collaborative; private runtime conversations are excluded before paging. */
export async function readProjectConversations(
    repository: Repository<ChatConversation>,
    input: ReadProjectConversationsQuery
) {
    const [rows, total] = await repository
        .createQueryBuilder('conversation')
        .select([
            'conversation.id',
            'conversation.title',
            'conversation.threadId',
            'conversation.status',
            'conversation.updatedAt'
        ])
        .leftJoin('conversation.createdBy', 'creator', 'creator.tenantId = conversation.tenantId')
        .addSelect(['creator.id', 'creator.firstName', 'creator.lastName', 'creator.username', 'creator.imageUrl'])
        .leftJoin(
            'conversation.xpert',
            'assistant',
            'assistant.tenantId = conversation.tenantId AND assistant.organizationId IS NOT DISTINCT FROM conversation.organizationId'
        )
        .addSelect(['assistant.id', 'assistant.name', 'assistant.title'])
        .where({
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId() ?? IsNull(),
            projectId: input.projectId,
            purpose: 'private'
        })
        .orderBy({ 'conversation.updatedAt': 'DESC', 'conversation.id': 'DESC' })
        .skip(Math.max(0, input.skip))
        .take(Math.min(100, Math.max(1, input.take)))
        .getManyAndCount()
    return {
        items: rows.map((row) => ({
            id: row.id,
            title: row.title || null,
            threadId: row.xpert ? row.threadId || null : null,
            status: row.status || null,
            updatedAt: row.updatedAt,
            creator: creatorSummary(row.createdBy),
            assistantName: row.xpert?.title || row.xpert?.name || null
        })),
        total
    }
}

@QueryHandler(ReadProjectConversationsQuery)
export class ReadProjectConversationsHandler implements IQueryHandler<ReadProjectConversationsQuery> {
    constructor(
        @InjectRepository(ChatConversation) private readonly conversations: Repository<ChatConversation>,
        private readonly projects: XpertProjectAccessService
    ) {}

    async execute(input: ReadProjectConversationsQuery) {
        await this.projects.assertCanReadXpert(input.projectId, input.assistantId)
        return readProjectConversations(this.conversations, input)
    }
}
