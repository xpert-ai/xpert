import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { IQueryHandler, QueryHandler, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { t } from 'i18next'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ReadConversationTreeQuery } from '../conversation-tree.query'
import { ChatConversationService } from '../../conversation.service'
import { WorkbenchAssistantConversationNavigationService } from '../../workbench-assistant-conversation-navigation.service'
import { ReadConversationTasksQuery, ReadConversationAttemptTargetQuery } from '../../../xpert-project/queries/index'
import { readTreeExecutions } from '../../project-tree/executions'
import { readTreeOutputs } from '../../project-tree/outputs'
import { readTreePending } from '../../project-tree/pending'
import type { TreePage } from '../../project-tree/schema'

@QueryHandler(ReadConversationTreeQuery)
export class ReadConversationTreeHandler implements IQueryHandler<ReadConversationTreeQuery> {
    constructor(
        private readonly db: DataSource,
        private readonly conversations: ChatConversationService,
        private readonly navigation: WorkbenchAssistantConversationNavigationService,
        private readonly queries: QueryBus
    ) {}
    async execute({ assistantId, input, cursor, limit }: ReadConversationTreeQuery): Promise<TreePage> {
        if (limit < 1 || limit > 50 || (cursor && cursor.length > 256))
            throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))
        const conversation = await this.conversations.assertAccess(input.conversationId)
        if (conversation.projectId !== input.projectId || conversation.purpose !== 'private')
            throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
        await this.navigation.resolve(conversation.id, assistantId, { threadId: conversation.threadId })
        const scope = {
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId(),
            conversationId: conversation.id,
            threadId: conversation.threadId
        }
        switch (input.section) {
            case 'overview': {
                const pending = await readTreePending(this.db, scope, conversation, undefined, 1)
                return {
                    items: [
                        ...(pending.items.length
                            ? [
                                  {
                                      id: 'pending',
                                      kind: 'pending' as const,
                                      title: t('server-ai:ProjectTree.Pending'),
                                      expandable: true
                                  }
                              ]
                            : []),
                        ...(['tasks', 'executions', 'outputs'] as const).map((kind) => ({
                            id: kind,
                            kind,
                            title: t(`server-ai:ProjectTree.${kind}`),
                            expandable: true,
                            count: null
                        }))
                    ],
                    nextCursor: null
                }
            }
            case 'tasks':
            case 'attempts':
                return this.queries.execute(
                    new ReadConversationTasksQuery(
                        input.projectId,
                        conversation.id,
                        assistantId,
                        cursor,
                        limit,
                        input.parentId
                    )
                )
            case 'attempt-children': {
                const target = await this.queries.execute(
                    new ReadConversationAttemptTargetQuery(
                        input.projectId,
                        conversation.id,
                        assistantId,
                        input.parentId
                    )
                )
                if (
                    target.target !== 'assistant.execution' ||
                    target.conversationId !== conversation.id ||
                    !target.executionId ||
                    !target.threadId
                )
                    throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
                return readTreeExecutions(
                    this.db,
                    { ...scope, threadId: target.threadId },
                    cursor,
                    limit,
                    target.executionId
                )
            }
            case 'executions':
            case 'children':
                return readTreeExecutions(this.db, scope, cursor, limit, input.parentId)
            case 'outputs':
                return readTreeOutputs(this.db, scope, cursor, limit)
            case 'pending':
                return readTreePending(this.db, scope, conversation, cursor, limit)
        }
    }
}
