import { QueryHandler, IQueryHandler, CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { projectPipelineLifecycleEventSchema, type PipelineNotification } from '@xpert-ai/contracts'
import { ReadPipelineNotificationQuery } from '../read-pipeline-notification.query'
import {
    ProjectPipelineEventEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineRunEntity
} from '../../pipeline/persistence/pipeline.entity'
import { pipelineOriginSchema } from '../../pipeline/events/pipeline-origin'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { AssertChatConversationAccessQuery } from '../../../chat-conversation/queries/conversation-assert-access.query'
import { t } from 'i18next'
import { IsPublishedXpertInFamilyQuery } from '../../../xpert/queries/index'

@QueryHandler(ReadPipelineNotificationQuery)
export class ReadPipelineNotificationHandler implements IQueryHandler<ReadPipelineNotificationQuery> {
    constructor(
        private readonly db: DataSource,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus,
        private readonly access: XpertProjectAccessService
    ) {}
    async execute({
        recipient,
        source
    }: ReadPipelineNotificationQuery): Promise<Pick<PipelineNotification, 'presentation' | 'action'> | null> {
        if (
            RequestContext.currentTenantId() !== recipient.tenantId ||
            RequestContext.currentUserId() !== recipient.userId
        )
            return null
        const audit = await this.db.manager.findOneBy(ProjectPipelineEventEntity, {
            id: source.auditId,
            tenantId: recipient.tenantId,
            projectId: source.projectId
        })
        if (!audit) return null
        const parsed = projectPipelineLifecycleEventSchema.safeParse(
            audit.payload.lifecycleEvents?.find((item) => item.eventId === source.eventId)
        )
        if (!parsed.success) return null
        const event = parsed.data
        const run = await this.db.manager.findOneBy(ProjectPipelineRunEntity, {
            id: event.runId,
            projectId: source.projectId,
            tenantId: recipient.tenantId
        })
        const origin = pipelineOriginSchema.safeParse(run?.origin)
        if (!origin.success || origin.data.userId !== recipient.userId) return null
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({
                kind: 'user',
                ...recipient,
                organizationId: audit.organizationId
            })
        )
        return runWithExecutionIdentity(identity, async () => {
            await this.access.assertCanRead(source.projectId)
            const instance = await this.db.manager.findOneByOrFail(ProjectPipelineInstanceEntity, {
                id: event.instanceId,
                projectId: source.projectId,
                tenantId: recipient.tenantId
            })
            let action: PipelineNotification['action'] = null
            const target = origin.data.assistant
            if (target)
                try {
                    const conversation = await this.queries.execute(
                        new AssertChatConversationAccessQuery({
                            id: target.conversationId,
                            tenantId: recipient.tenantId,
                            projectId: source.projectId,
                            createdById: recipient.userId
                        })
                    )
                    if (
                        conversation.xpertId !== target.xpertId &&
                        !(await this.queries.execute(
                            new IsPublishedXpertInFamilyQuery(conversation.xpertId, target.xpertId)
                        ))
                    )
                        throw new Error('event_assistant_changed')
                    action = {
                        type: 'open_conversation',
                        assistantId: target.xpertId,
                        conversationId: target.conversationId,
                        threadId: target.threadId
                    }
                } catch {
                    /* Pipeline access can remain after its initiating conversation is deleted. */
                }
            const summary = t(
                event.kind === 'pipeline.error' ? 'server-ai:PipelineEvent.Error' : 'server-ai:PipelineEvent.Ended',
                {
                    defaultValue: event.kind === 'pipeline.error' ? 'Pipeline needs attention' : 'Pipeline ended'
                }
            )
            return {
                action,
                presentation: {
                    title: `${instance.title} · ${summary}`.slice(0, 240),
                    eventKind: event.kind,
                    condition: event.condition,
                    outcome: event.outcome,
                    runTerminal: event.runTerminal,
                    workbench: {
                        target: 'project.pipelines',
                        organizationId: audit.organizationId,
                        projectId: source.projectId,
                        pipelineInstanceId: instance.id,
                        pipelineRoundId: event.roundId,
                        ...(event.nodeInstanceId ? { pipelineNodeId: event.nodeInstanceId } : {})
                    }
                }
            }
        })
    }
}
