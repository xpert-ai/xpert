import { QueryHandler, IQueryHandler, CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource, In, IsNull } from 'typeorm'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { projectPipelineLifecycleEventSchema, type PipelineNotification } from '@xpert-ai/contracts'
import {
    ReadPipelineNotificationQuery,
    ReadPipelineNotificationsQuery,
    type PipelineNoticeView
} from '../read-pipeline-notification.query'
import {
    ProjectPipelineEventEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineRunEntity
} from '../../pipeline/persistence/pipeline.entity'
import {
    pipelineNotificationNodes,
    pipelineNotificationTitle
} from '../../pipeline/notifications/pipeline-notification-title'
import { pipelineOriginSchema, type PipelineOrigin } from '../../pipeline/events/pipeline-origin'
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
    async execute(query: ReadPipelineNotificationQuery): Promise<PipelineNoticeView> {
        const [item] = await this.read(query.recipient, [query.source])
        return item
    }

    // A direct click rechecks the original subject. A page is restricted to the selected
    // organization before resolving an identity, and never shares permissions across requests.
    async read(
        recipient: ReadPipelineNotificationQuery['recipient'],
        sources: ReadPipelineNotificationsQuery['sources'],
        selectedOrganization?: string | null
    ): Promise<PipelineNoticeView[]> {
        const result: PipelineNoticeView[] = sources.map(() => null)
        if (
            !sources.length ||
            RequestContext.currentTenantId() !== recipient.tenantId ||
            RequestContext.currentUserId() !== recipient.userId
        )
            return result
        const tenantId = recipient.tenantId
        const audits = await this.db.manager.find(ProjectPipelineEventEntity, {
            select: { id: true, projectId: true, organizationId: true, instanceId: true, payload: true },
            where: {
                tenantId,
                id: In(sources.map((source) => source.auditId)),
                ...(selectedOrganization !== undefined ? { organizationId: selectedOrganization ?? IsNull() } : {})
            }
        })
        if (!audits.length) return result
        const organizationId = audits[0].organizationId
        const byId = new Map(audits.map((row) => [row.id, row]))
        const events = sources.flatMap((source, index) => {
            const audit = byId.get(source.auditId)
            if (!audit || audit.projectId !== source.projectId || audit.organizationId !== organizationId) return []
            const parsed = projectPipelineLifecycleEventSchema.safeParse(
                audit.payload.lifecycleEvents?.find((item) => item.eventId === source.eventId)
            )
            if (!parsed.success || parsed.data.instanceId !== audit.instanceId) return []
            return [{ source, index, event: parsed.data }]
        })
        if (!events.length) return result
        const scope = { tenantId, organizationId: organizationId ?? IsNull() }
        const runs = await this.db.manager.find(ProjectPipelineRunEntity, {
            select: { id: true, projectId: true, instanceId: true, origin: true },
            where: { ...scope, id: In([...new Set(events.map(({ event }) => event.runId))]) }
        })
        const origins = new Map(
            runs.map((run) => [run.id, { run, origin: pipelineOriginSchema.safeParse(run.origin) }])
        )
        const owned = events.flatMap((row) => {
            const match = origins.get(row.event.runId)
            if (
                !match?.origin.success ||
                match.origin.data.userId !== recipient.userId ||
                match.run.projectId !== row.source.projectId ||
                match.run.instanceId !== row.event.instanceId
            )
                return []
            return [{ ...row, target: match.origin.data.assistant }]
        })
        if (!owned.length) return result
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({ kind: 'user', ...recipient, organizationId })
        )
        return runWithExecutionIdentity(identity, async () => {
            const projectIds = [...new Set(owned.map(({ source }) => source.projectId))]
            let allowed: Set<string>
            if (selectedOrganization === undefined) {
                await this.access.assertCanRead(projectIds[0])
                allowed = new Set([projectIds[0]])
            } else {
                allowed = new Set((await this.access.readableProjects(projectIds)).map(({ project }) => project.id))
            }
            const readable = owned.filter((row) => allowed.has(row.source.projectId))
            if (!readable.length) return result
            const instances = await this.db.manager.find(ProjectPipelineInstanceEntity, {
                select: { id: true, projectId: true, title: true },
                where: { ...scope, id: In([...new Set(readable.map(({ event }) => event.instanceId))]) }
            })
            const titles = new Map(instances.map((instance) => [instance.id, instance]))
            const nodeTitle = await pipelineNotificationNodes(
                this.db.manager,
                { tenantId, organizationId },
                readable.flatMap(({ source, event }) =>
                    event.kind === 'pipeline.error' && event.nodeInstanceId
                        ? [{ projectId: source.projectId, nodeInstanceId: event.nodeInstanceId }]
                        : []
                )
            )
            const conversations = new Map<string, PipelineNotification['action']>()
            for (const { source, event, index, target } of readable) {
                const instance = titles.get(event.instanceId)
                if (!instance || instance.projectId !== source.projectId) continue
                const key = event.runId
                if (target && !conversations.has(key)) {
                    conversations.set(key, await this.conversation(recipient, source.projectId, target))
                }
                const action = conversations.get(key) ?? null
                const failed = event.kind === 'pipeline.error'
                const defaultValue = failed ? 'Pipeline needs attention' : 'Pipeline ended'
                const summary =
                    t(failed ? 'server-ai:PipelineEvent.Error' : 'server-ai:PipelineEvent.Ended', {
                        defaultValue
                    }) || defaultValue
                result[index] = {
                    action,
                    presentation: {
                        title: pipelineNotificationTitle(
                            instance.title,
                            summary,
                            failed ? nodeTitle(source.projectId, event) : undefined
                        ),
                        eventKind: event.kind,
                        condition: event.condition,
                        outcome: event.outcome,
                        runTerminal: event.runTerminal,
                        workbench: {
                            target: 'project.pipelines',
                            organizationId,
                            projectId: source.projectId,
                            pipelineInstanceId: instance.id,
                            pipelineRoundId: event.roundId,
                            ...(event.nodeInstanceId ? { pipelineNodeId: event.nodeInstanceId } : {})
                        }
                    }
                }
            }
            return result
        })
    }

    private async conversation(
        recipient: ReadPipelineNotificationQuery['recipient'],
        projectId: string,
        target: NonNullable<PipelineOrigin['assistant']>
    ): Promise<PipelineNotification['action']> {
        try {
            const conversation = await this.queries.execute(
                new AssertChatConversationAccessQuery({
                    id: target.conversationId,
                    tenantId: recipient.tenantId,
                    projectId,
                    createdById: recipient.userId
                })
            )
            if (
                conversation.xpertId !== target.xpertId &&
                !(await this.queries.execute(new IsPublishedXpertInFamilyQuery(conversation.xpertId, target.xpertId)))
            )
                return null
            return {
                type: 'open_conversation',
                assistantId: target.xpertId,
                conversationId: target.conversationId,
                threadId: target.threadId
            }
        } catch {
            // Pipeline access can remain after its initiating conversation is deleted.
            return null
        }
    }
}

@QueryHandler(ReadPipelineNotificationsQuery)
export class ReadPipelineNotificationsHandler implements IQueryHandler<ReadPipelineNotificationsQuery> {
    constructor(private readonly reader: ReadPipelineNotificationHandler) {}
    execute({ recipient, sources, organizationId }: ReadPipelineNotificationsQuery) {
        return this.reader.read(recipient, sources, organizationId)
    }
}
