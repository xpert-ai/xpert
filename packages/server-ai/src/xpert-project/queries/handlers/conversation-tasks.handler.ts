import { ForbiddenException } from '@nestjs/common'
import { IQueryHandler, QueryHandler, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { z } from 'zod'
import { t } from 'i18next'
import { ReadConversationTasksQuery } from '../conversation-tasks.query'
import { AssertChatConversationAccessQuery } from '../../../chat-conversation/queries/index'
import { XpertProjectAccessService } from '../../services/project-access.service'
import type { TreePage } from '../../../chat-conversation/project-tree/schema'

export async function readConversationTasks(db: DataSource, input: ReadConversationTasksQuery): Promise<TreePage> {
    const scope = [
        RequestContext.currentTenantId(),
        RequestContext.getOrganizationId() ?? null,
        input.projectId,
        input.conversationId
    ]
    const linked = `WITH links AS (
        SELECT r."taskId", r."relationType"::text AS relation FROM xpert_project_task_conversation r
        WHERE r."tenantId" = $1 AND r."organizationId" IS NOT DISTINCT FROM $2::uuid AND r."projectId" = $3 AND r."conversationId" = $4
        UNION SELECT e."taskId", 'execution' FROM xpert_project_task_execution e
        WHERE e."tenantId" = $1 AND e."organizationId" IS NOT DISTINCT FROM $2::uuid AND e."projectId" = $3 AND e."conversationId" = $4
    )`
    if (input.taskId) {
        const rows = z
            .array(
                z.object({
                    id: z.string(),
                    attempt: z.number(),
                    status: z.string(),
                    updatedAt: z.coerce.date(),
                    expandable: z.boolean(),
                    executionId: z.string().nullable(),
                    threadId: z.string().nullable()
                })
            )
            .parse(
                await db.query(
                    `${linked}
            SELECT e.id, e.attempt, e.status, e."updatedAt", e."agentExecutionId" AS "executionId", e."threadId", (e."agentExecutionId" IS NOT NULL AND e."threadId" IS NOT NULL AND e."invocationId" IS NULL) AS expandable
            FROM xpert_project_task_execution e WHERE e."tenantId" = $1 AND e."organizationId" IS NOT DISTINCT FROM $2::uuid
                AND e."projectId" = $3 AND e."conversationId" = $4 AND e."taskId" = $5
                AND e."taskId" IN (SELECT "taskId" FROM links)
                AND ($6::text IS NULL OR e.id::text < $6) ORDER BY e.id DESC LIMIT $7`,
                    [...scope, input.taskId, input.cursor ?? null, input.limit + 1]
                )
            )
        return {
            items: rows.slice(0, input.limit).map((row) => ({
                ...row,
                kind: 'attempt',
                title: t('server-ai:ProjectTree.Attempt', { attempt: row.attempt }),
                expandable: row.expandable,
                updatedAt: row.updatedAt.toISOString()
            })),
            nextCursor: rows.length > input.limit ? rows[input.limit - 1].id : null
        }
    }
    const rows = z
        .array(
            z.object({
                id: z.string(),
                title: z.string(),
                status: z.string(),
                updatedAt: z.coerce.date(),
                relations: z.array(z.string()),
                expandable: z.boolean()
            })
        )
        .parse(
            await db.query(
                `${linked}
        SELECT task.id, task.title, task.status, task."updatedAt", array_agg(DISTINCT links.relation) AS relations,
            EXISTS(SELECT 1 FROM xpert_project_task_execution e WHERE e."taskId" = task.id AND e."projectId" = $3
                AND e."conversationId" = $4 AND e."tenantId" = $1 AND e."organizationId" IS NOT DISTINCT FROM $2::uuid) AS expandable
        FROM xpert_project_task task JOIN links ON links."taskId" = task.id
        WHERE task."tenantId" = $1 AND task."organizationId" IS NOT DISTINCT FROM $2::uuid AND task."projectId" = $3
            AND ($5::text IS NULL OR task.id::text < $5)
        GROUP BY task.id ORDER BY task.id DESC LIMIT $6`,
                [...scope, input.cursor ?? null, input.limit + 1]
            )
        )
    return {
        items: rows
            .slice(0, input.limit)
            .map((row) => ({ ...row, kind: 'task', updatedAt: row.updatedAt.toISOString() })),
        nextCursor: rows.length > input.limit ? rows[input.limit - 1].id : null
    }
}

@QueryHandler(ReadConversationTasksQuery)
export class ReadConversationTasksHandler implements IQueryHandler<ReadConversationTasksQuery> {
    constructor(
        private readonly db: DataSource,
        private readonly projects: XpertProjectAccessService,
        private readonly queries: QueryBus
    ) {}
    async execute(input: ReadConversationTasksQuery) {
        await this.projects.assertCanReadXpert(input.projectId, input.assistantId)
        const conversation = await this.queries.execute(
            new AssertChatConversationAccessQuery({ id: input.conversationId })
        )
        if (conversation.projectId !== input.projectId || conversation.purpose !== 'private')
            throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
        return readConversationTasks(this.db, input)
    }
}
