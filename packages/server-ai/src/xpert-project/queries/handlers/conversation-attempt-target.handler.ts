import { ForbiddenException } from '@nestjs/common'
import { IQueryHandler, QueryHandler, QueryBus, CommandBus } from '@nestjs/cqrs'
import { DataSource, IsNull } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { codingExecutionViewKey, type WorkbenchNavigationOpenPayload } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { ReadConversationAttemptTargetQuery } from '../conversation-attempt-target.query'
import { AssertChatConversationAccessQuery } from '../../../chat-conversation/queries/index'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'
import { ResolveProjectTaskExecutionCommand } from '../../commands/index'

@QueryHandler(ReadConversationAttemptTargetQuery)
export class ReadConversationAttemptTargetHandler implements IQueryHandler<ReadConversationAttemptTargetQuery> {
    constructor(
        private readonly db: DataSource,
        private readonly projects: XpertProjectAccessService,
        private readonly queries: QueryBus,
        private readonly commands: CommandBus
    ) {}
    async execute(input: ReadConversationAttemptTargetQuery): Promise<WorkbenchNavigationOpenPayload> {
        const actor = {
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId(),
            userId: RequestContext.currentUserId()
        }
        await this.projects.assertCanReadXpert(input.projectId, input.assistantId)
        const conversation = await this.queries.execute(
            new AssertChatConversationAccessQuery({ id: input.conversationId })
        )
        const attempt = await this.db.getRepository(XpertProjectTaskExecution).findOne({
            where: {
                id: input.attemptId,
                conversationId: input.conversationId,
                projectId: input.projectId,
                tenantId: actor.tenantId,
                organizationId: actor.organizationId ?? IsNull()
            },
            select: { id: true }
        })
        if (!attempt || conversation.projectId !== input.projectId || conversation.purpose !== 'private')
            throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
        const target = await this.commands.execute(
            new ResolveProjectTaskExecutionCommand(
                { projectId: input.projectId, actor },
                { kind: 'task_execution', taskExecutionId: attempt.id }
            )
        )
        if (target.kind === 'runtime_invocation' || target.invocationId || target.codingInvocationId)
            return {
                target: 'assistant.project',
                projectId: target.projectId,
                viewKey: target.codingInvocationId ? codingExecutionViewKey : 'platform.agent-results__results',
                selectionId: target.invocationId ?? target.codingInvocationId
            }
        return {
            target: 'assistant.execution',
            projectId: target.projectId,
            conversationId: target.conversationId,
            threadId: target.threadId,
            executionId: target.agentExecutionId,
            xpertId: target.xpertId
        }
    }
}
