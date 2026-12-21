import { ForbiddenException } from '@nestjs/common'
import { CommandHandler, ICommandHandler, QueryBus } from '@nestjs/cqrs'
import { DataSource, IsNull } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { IsPublishedXpertInFamilyQuery } from '../../../xpert/queries'
import { capturePipelineCallback } from '../../pipeline/events/pipeline-origin'
import { StartConversationPipelineCommand } from '../start-conversation-pipeline.command'
import { ProjectPipelineManagedStartService } from '../../pipeline/runtime/pipeline-managed-start.service'
import { assertConversationTurnAccess } from '../../../chat-conversation/conversation-turn'
import { ChatConversation } from '../../../chat-conversation/conversation.entity'
import { XpertAgentExecution } from '../../../xpert-agent-execution/agent-execution.entity'

@CommandHandler(StartConversationPipelineCommand)
export class StartConversationPipelineHandler implements ICommandHandler<StartConversationPipelineCommand> {
    constructor(
        private readonly db: DataSource,
        private readonly queries: QueryBus,
        private readonly launch: ProjectPipelineManagedStartService
    ) {}

    async execute({ context, request, scope, turn }: StartConversationPipelineCommand) {
        const denied = () =>
            new ForbiddenException(
                t('server-ai:Error.PipelineOriginUnavailable', {
                    defaultValue: 'The initiating conversation is unavailable.'
                })
            )
        if (
            context.projectId !== scope.projectId ||
            context.actor.userId !== turn.userId ||
            context.actor.tenantId !== turn.tenantId ||
            (context.actor.organizationId ?? null) !== (turn.organizationId ?? null) ||
            scope.userId !== turn.userId ||
            scope.tenantId !== turn.tenantId ||
            (scope.organizationId ?? null) !== (turn.organizationId ?? null) ||
            RequestContext.currentUserId() !== turn.userId
        )
            throw denied()
        await assertConversationTurnAccess(this.queries, turn)
        const where = {
            tenantId: turn.tenantId,
            organizationId: turn.organizationId ?? IsNull(),
            createdById: turn.userId
        }
        const [conversation, execution] = await Promise.all([
            this.db
                .getRepository(ChatConversation)
                .findOneBy({ ...where, id: turn.conversationId, projectId: context.projectId }),
            this.db
                .getRepository(XpertAgentExecution)
                .findOneBy({ ...where, id: turn.executionId, threadId: turn.threadId })
        ])
        if (
            !conversation ||
            !execution?.xpertId ||
            !execution.agentKey ||
            execution.xpertId !== scope.xpertId ||
            !conversation.xpertId
        )
            throw denied()
        if (
            conversation.xpertId !== execution.xpertId &&
            !(await this.queries.execute(new IsPublishedXpertInFamilyQuery(conversation.xpertId, execution.xpertId)))
        )
            throw denied()
        const callback = capturePipelineCallback(RequestContext.currentApiPrincipal(), context.projectId, turn.userId)
        if (!callback) throw denied()
        if (
            callback.kind === 'assistant' &&
            callback.audience !== execution.xpertId &&
            !(await this.queries.execute(new IsPublishedXpertInFamilyQuery(execution.xpertId, callback.audience)))
        )
            throw denied()
        return this.launch.start(context, request, {
            userId: turn.userId,
            callback,
            assistant: {
                xpertId: execution.xpertId,
                agentKey: execution.agentKey,
                conversationId: conversation.id,
                threadId: turn.threadId,
                executionId: execution.id,
                startedAt: execution.createdAt.toISOString()
            }
        })
    }
}
