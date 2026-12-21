import {
    ReadPipelineNotificationQuery,
    ReadPipelineNotificationsQuery,
    type PipelineNoticeView
} from '../xpert-project/queries/index'
import { pipelineNotificationSourceSchema } from '@xpert-ai/contracts'
import { OutputDispatch } from './output/output-dispatch'
import { HttpException, Injectable, Logger } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { UserOrganization } from '@xpert-ai/server-core'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { DataSource } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { createHash } from 'node:crypto'
import {
    agentOutputOriginSchema,
    actionNotificationSourceSchema,
    NotificationClient,
    NotificationSnapshot,
    UserNotification,
    scheduledNotificationOriginSchema,
    parseUserNotification
} from '@xpert-ai/contracts'
import { AnnouncementService } from '../announcement/announcement.service'
import { AssertChatConversationAccessQuery } from '../chat-conversation/queries/conversation-assert-access.query'
import { UserNotificationEntity } from './notification.entities'
import { notificationScope } from './notification.scope'
import { notificationError } from './notification.errors'
import { enqueueNotification } from './notification.outbox'
import { ActionNotificationSources } from './actions/action-notification.sources'

@Injectable()
export class UserNotificationService {
    private readonly logger = new Logger(UserNotificationService.name)
    constructor(
        private readonly database: DataSource,
        private readonly announcements: AnnouncementService,
        private readonly queries: QueryBus,
        private readonly outputs: OutputDispatch,
        private readonly actions: ActionNotificationSources
    ) {}

    async list(
        offset = 0,
        limit = 30,
        outputs = false,
        details = false,
        actions = false,
        workbenchViews = false,
        pipelines = false,
        countPending = false
    ) {
        const scope = notificationScope()
        const query = this.database
            .getRepository(UserNotificationEntity)
            .createQueryBuilder('n')
            .where('n.tenantId = :tenantId AND n.userId = :userId', scope)
            .andWhere('(n.actionState = :pending OR COALESCE(n.resolvedAt, n.createdAt) >= :since)', {
                pending: 'pending',
                since: new Date(Date.now() - 90 * 86400000)
            })
        const organizationId = RequestContext.getScope().organizationId ?? null
        // Older notifications have no organization column. Use the delivery's scope before paging.
        if (outputs || actions) {
            if (organizationId) {
                query.andWhere(
                    `(n.kind <> 'agent.output' OR EXISTS (
                    SELECT 1 FROM agent_output_delivery d
                    WHERE d.id::text = n.source->>'deliveryId' AND d."tenantId" = n."tenantId"
                      AND d."userId" = n."userId" AND d."organizationId" = :organizationId
                ))`,
                    { organizationId }
                )
            } else query.andWhere("n.kind <> 'agent.output'")
        }
        if (!pipelines) query.andWhere('n.kind <> :pipelineKind', { pipelineKind: 'pipeline.event' })
        if (!actions)
            query.andWhere('n.kind IN (:...kinds)', {
                kinds: outputs ? ['agent.completed', 'agent.output'] : ['agent.completed']
            })
        query
            .orderBy("CASE WHEN n.actionState = 'pending' THEN 0 ELSE 1 END", 'ASC')
            // Page by the same activity time the notification center displays, before applying offsets.
            .addOrderBy('COALESCE(n.resolvedAt, n.createdAt)', 'DESC')
            .addOrderBy('n.id', 'DESC')
        // Actions and events obtain their organization from the authorized live target. A different
        // organization's rows must neither consume the first page nor inflate the visible cursor/count.
        const items: UserNotification[] = []
        const batch = Math.max(50, limit + 1)
        let visibleCount = 0
        let pendingCount = 0
        let hasMore = false
        // Pending rows sort first. A snapshot counts them during the same authorized traversal,
        // continuing beyond the visible page only while there are pending rows left to inspect.
        scan: for (let skip = 0; ; skip += batch) {
            const rows = await query.skip(skip).take(batch).getMany()
            for (let start = 0; start < rows.length; ) {
                if (hasMore && (!countPending || rows[start].actionState !== 'pending')) break scan
                const size = hasMore ? batch : offset + limit + 1 - visibleCount
                const window = rows.slice(start, start + size)
                if (hasMore) {
                    const end = window.findIndex((row) => row.actionState !== 'pending')
                    if (end !== -1) window.length = end
                }
                const visibleRows = await this.projectPage(window, organizationId, details, scope)
                for (const [index, visible] of visibleRows.entries()) {
                    if (!visible || !supportsTarget(visible, workbenchViews)) continue
                    if (
                        window[index].actionState === 'pending' &&
                        visible.kind === 'action.required' &&
                        visible.presentation.state === 'pending'
                    )
                        pendingCount++
                    if (visibleCount++ < offset) continue
                    if (items.length === limit) hasMore = true
                    else items.push(visible)
                }
                start += window.length
            }
            if (rows.length < batch || (hasMore && !countPending)) break
        }
        return { items, hasMore, nextOffset: offset + items.length, ...(countPending ? { pendingCount } : {}) }
    }

    private async projectPage(
        rows: UserNotificationEntity[],
        organizationId: string | null,
        details: boolean,
        scope: ReturnType<typeof notificationScope>
    ) {
        const result: (UserNotification | null)[] = rows.map(() => null)
        const events = rows.flatMap((row, index) =>
            row.kind === 'pipeline.event' ? [{ index, source: pipelineNotificationSourceSchema.parse(row.source) }] : []
        )
        const projectEvents = async () => {
            if (!events.length) return
            try {
                const presentations = await this.queries.execute(
                    new ReadPipelineNotificationsQuery(
                        scope,
                        events.map(({ source }) => ({
                            type: source.type,
                            projectId: source.projectId,
                            auditId: source.auditId,
                            eventId: source.eventId
                        })),
                        organizationId
                    )
                )
                for (const [i, { index }] of events.entries()) {
                    result[index] = this.pipelineNotice(
                        rows[index],
                        organizationId,
                        events[i].source,
                        presentations[i] ?? null
                    )
                }
            } catch (error) {
                if (!(error instanceof HttpException && [403, 404].includes(error.getStatus()))) throw error
            }
        }
        // Bound per-provider work independently of the requested page length. Write back by
        // source index so a slow authorization check cannot reorder pending items or cursors.
        const others = rows.flatMap((row, index) => (row.kind === 'pipeline.event' ? [] : [index]))
        let next = 0
        const worker = async () => {
            while (next < others.length) {
                const index = others[next++]
                result[index] = await this.view(rows[index], organizationId, details)
            }
        }
        await Promise.all([projectEvents(), ...Array.from({ length: Math.min(3, others.length) }, worker)])
        return result
    }

    async snapshot(
        client: NotificationClient,
        outputs = false,
        actions = false,
        workbenchViews = false,
        pipelines = false
    ): Promise<NotificationSnapshot> {
        const [announcements, notifications] = await Promise.all([
            this.announcements.list(client, true),
            this.list(0, 30, outputs, false, actions, workbenchViews, pipelines, actions)
        ])
        const content = {
            announcements: announcements.items,
            notifications: notifications.items,
            hasMoreAnnouncements: announcements.total > announcements.items.length,
            hasMoreNotifications: notifications.hasMore,
            ...(actions ? { pendingCount: notifications.pendingCount ?? 0 } : {})
        }
        return {
            supported: true,
            version: createHash('sha256').update(JSON.stringify(content)).digest('hex'),
            ...content
        }
    }

    async read(id: string, workbenchViews = false) {
        const scope = notificationScope()
        const organizationId = RequestContext.getScope().organizationId ?? null
        const row = await this.database.getRepository(UserNotificationEntity).findOneBy({ ...scope, id })
        if (
            !row ||
            (row.actionState !== 'pending' && (row.resolvedAt ?? row.createdAt).getTime() < Date.now() - 90 * 86400000)
        )
            throw notificationError('unavailable')
        const notification = ['action.required', 'pipeline.event'].includes(row.kind)
            ? await this.view(row, organizationId)
            : undefined
        if (notification && !supportsTarget(notification, workbenchViews)) throw notificationError('unavailable')
        const items =
            row.kind === 'agent.output'
                ? await this.outputs.view(
                      agentOutputOriginSchema.parse(row.source).deliveryId,
                      { ...scope, organizationId },
                      true
                  )
                : undefined
        if (items ? !items.length : !(notification ?? (await this.view(row, organizationId))))
            throw notificationError('unavailable')
        await this.database.transaction(async (manager) => {
            await manager
                .createQueryBuilder()
                .update(UserNotificationEntity)
                .set({ readAt: new Date() })
                .where('id = :id AND "tenantId" = :tenantId AND "userId" = :userId AND "readAt" IS NULL', {
                    id,
                    ...scope
                })
                .execute()
            await enqueueNotification(manager, scope.tenantId, scope.userId, `read:${id}`, { type: 'changed' })
        })
        // A task-result acknowledgement does not advance the conversation's message-read cursor.
        return items ? { read: true, items } : { read: true, ...(notification ? { notification } : {}) }
    }

    private pipelineNotice(
        row: UserNotificationEntity,
        organizationId: string | null,
        source: ReturnType<typeof pipelineNotificationSourceSchema.parse>,
        presentation: PipelineNoticeView
    ) {
        return presentation && presentation.presentation.workbench.organizationId === organizationId
            ? parseUserNotification({
                  ...presentation,
                  id: row.id,
                  kind: row.kind,
                  source,
                  createdAt: row.createdAt.toISOString(),
                  readAt: row.readAt?.toISOString() ?? null
              })
            : null
    }

    private async view(
        row: UserNotificationEntity,
        organizationId: string | null,
        details = false
    ): Promise<UserNotification | null> {
        if (row.kind === 'pipeline.event') {
            try {
                const source = pipelineNotificationSourceSchema.parse(row.source)
                const presentation = await this.queries.execute(
                    new ReadPipelineNotificationQuery(
                        { tenantId: row.tenantId, userId: row.userId },
                        {
                            type: source.type,
                            projectId: source.projectId,
                            auditId: source.auditId,
                            eventId: source.eventId
                        }
                    )
                )
                return this.pipelineNotice(row, organizationId, source, presentation)
            } catch (error) {
                if (error instanceof HttpException && [403, 404].includes(error.getStatus())) return null
                this.logger.warn({
                    event: 'pipeline_notification_projection_failed',
                    notificationId: row.id,
                    reason: error instanceof Error ? error.message.slice(0, 1200) : 'unknown'
                })
                throw error
            }
        }
        if (row.kind === 'action.required') {
            try {
                const source = actionNotificationSourceSchema.parse(row.source)
                const presentation = await this.actions.resolve(
                    { tenantId: row.tenantId, userId: row.userId },
                    {
                        type: 'action',
                        provider: source.provider,
                        key: source.key,
                        version: source.version
                    }
                )
                return presentation && presentation.workbench.organizationId === organizationId
                    ? parseUserNotification({
                          id: row.id,
                          kind: row.kind,
                          source,
                          presentation,
                          resolvedAt:
                              presentation.state !== 'pending' && presentation.state === row.actionState
                                  ? (row.resolvedAt?.toISOString() ?? null)
                                  : null,
                          action: null,
                          createdAt: row.createdAt.toISOString(),
                          readAt: row.readAt?.toISOString() ?? null
                      })
                    : null
            } catch {
                // A presentation failure must not hide other notifications or settle the source action.
                // Do not log provider errors: they may contain business payloads or credentials.
                this.logger.warn(`Action notification ${row.id} is temporarily unavailable`)
                return null
            }
        }
        if (row.kind === 'agent.output') {
            const source = agentOutputOriginSchema.parse(row.source)
            const items = await this.outputs.view(
                source.deliveryId,
                { tenantId: row.tenantId, userId: row.userId, organizationId },
                details
            )
            return items.length
                ? parseUserNotification({
                      id: row.id,
                      kind: row.kind,
                      source,
                      titles: items.map((i) => i.title),
                      ...(details ? { items } : {}),
                      action: items.length === 1 ? items[0].action : null,
                      createdAt: row.createdAt.toISOString(),
                      readAt: row.readAt?.toISOString() ?? null
                  })
                : null
        }
        const { threadId, ...source } = scheduledNotificationOriginSchema.parse(row.source)
        const scope = notificationScope()
        try {
            const conversation: ChatConversation = await this.queries.execute(
                new AssertChatConversationAccessQuery({
                    id: source.conversationId,
                    tenantId: scope.tenantId,
                    ...(threadId ? { threadId, xpertId: source.assistantId } : { createdById: scope.userId })
                })
            )
            if ((conversation.organizationId ?? null) !== organizationId) return null
            if (
                conversation.organizationId &&
                !(await this.database.getRepository(UserOrganization).existsBy({
                    tenantId: scope.tenantId,
                    userId: scope.userId,
                    organizationId: conversation.organizationId,
                    isActive: true
                }))
            )
                return null
            return parseUserNotification({
                id: row.id,
                kind: row.kind,
                source,
                createdAt: row.createdAt.toISOString(),
                readAt: row.readAt?.toISOString() ?? null,
                action: {
                    type: 'open_conversation',
                    assistantId: source.assistantId,
                    conversationId: source.conversationId,
                    threadId: threadId ?? conversation.threadId ?? null
                }
            })
        } catch (error) {
            if (error instanceof HttpException && [403, 404].includes(error.getStatus())) return null
            throw error
        }
    }
}

// A legacy client must not receive a target its schema cannot parse, including in the count.
function supportsTarget(notification: UserNotification, workbenchViews: boolean) {
    return (
        workbenchViews ||
        notification.kind !== 'action.required' ||
        notification.presentation.workbench.target === 'project.pipelines'
    )
}
