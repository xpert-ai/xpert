import { ForbiddenException } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { t } from 'i18next'
import { z } from 'zod'
import { visibleMessages, scopeValues, type TreeScope } from './messages'
import type { TreePage } from './schema'

const roots = `${visibleMessages}, roots AS (
    SELECT e.id, MIN(m.id::text) AS "messageId" FROM xpert_agent_execution e JOIN visible m ON m."executionId" = e.id
    WHERE e."tenantId" = $1 AND e."organizationId" IS NOT DISTINCT FROM $2::uuid
        AND e."threadId" = COALESCE(m."createdInThreadId", $4) AND m."historicalAgentRuns" IS NULL
        AND m.role = 'ai' AND e.category = 'agent' GROUP BY e.id
)`
const rowSchema = z.object({
    id: z.string().uuid(),
    title: z.string().nullable(),
    status: z.string().nullable(),
    threadId: z.string(),
    messageId: z.string(),
    updatedAt: z.coerce.date(),
    expandable: z.boolean()
})

export async function readTreeExecutions(
    db: DataSource,
    scope: TreeScope,
    cursor: string | undefined,
    limit: number,
    parentId?: string
): Promise<TreePage> {
    const values = scopeValues(scope)
    if (parentId) {
        // Walk upward to a visible reply root. A guessed ID or another branch can never become a root grant.
        const allowed = z.array(z.object({ allowed: z.boolean() })).parse(
            await db.query(
                `${roots}, parents AS (
            SELECT e.id, e."parentId", e."threadId" FROM xpert_agent_execution e
            WHERE e.id = $5 AND e."tenantId" = $1 AND e."organizationId" IS NOT DISTINCT FROM $2::uuid
            UNION
            SELECT e.id, e."parentId", e."threadId" FROM xpert_agent_execution e JOIN parents p ON e.id = p."parentId"
            WHERE e."tenantId" = $1 AND e."organizationId" IS NOT DISTINCT FROM $2::uuid AND e."threadId" = p."threadId"
        ) SELECT EXISTS(SELECT 1 FROM parents p JOIN roots r ON p.id = r.id) AS allowed`,
                [...values, parentId]
            )
        )
        if (!allowed[0]?.allowed) throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
    }
    const rows = z.array(rowSchema).parse(
        await db.query(
            `${roots}, parents AS (
        SELECT e.id, e."parentId", e."threadId" FROM xpert_agent_execution e
        WHERE e.id = $5 AND e."tenantId" = $1 AND e."organizationId" IS NOT DISTINCT FROM $2::uuid
        UNION
        SELECT e.id, e."parentId", e."threadId" FROM xpert_agent_execution e JOIN parents p ON e.id = p."parentId"
        WHERE e."tenantId" = $1 AND e."organizationId" IS NOT DISTINCT FROM $2::uuid AND e."threadId" = p."threadId"
    ) SELECT e.id, e.title, e.status, e."threadId",
        CASE WHEN $5::uuid IS NULL THEN (SELECT r."messageId" FROM roots r WHERE r.id = e.id)
            ELSE (SELECT MIN(r."messageId") FROM roots r JOIN parents p ON r.id = p.id) END AS "messageId",
        e."updatedAt", EXISTS(SELECT 1 FROM xpert_agent_execution child WHERE child.category = 'agent' AND child."parentId" = e.id
            AND child."threadId" = e."threadId" AND child."tenantId" = $1
            AND child."organizationId" IS NOT DISTINCT FROM $2::uuid) AS expandable
    FROM xpert_agent_execution e
    WHERE e.category = 'agent' AND e."tenantId" = $1 AND e."organizationId" IS NOT DISTINCT FROM $2::uuid
        AND (($5::uuid IS NULL AND e.id IN (SELECT id FROM roots)) OR
            (e."parentId" = $5 AND e."threadId" = (SELECT "threadId" FROM parents WHERE id = $5)))
        AND ($6::text IS NULL OR e.id::text < $6)
    ORDER BY e.id DESC LIMIT $7`,
            [...values, parentId ?? null, cursor ?? null, limit + 1]
        )
    )
    const items = rows.slice(0, limit).map((row) => ({
        ...row,
        kind: 'execution' as const,
        executionId: row.id,
        title: row.title || t('server-ai:ProjectTree.Execution'),
        updatedAt: row.updatedAt.toISOString()
    }))
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null, coverage: 'current_thread' }
}
