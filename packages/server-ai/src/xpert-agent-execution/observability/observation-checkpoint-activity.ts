// Graph writes are observation evidence, never exact tool callback/completion times.
// Bind them to the reply's thread and an unambiguous root execution window; never inspect copied message payloads.
// Checkpoints and writes persist asynchronously; both must belong to the window, regardless of flush order.
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm'
import { XpertAgentExecution } from '../agent-execution.entity'

export function withCheckpointObservationActivity<Entity extends ObjectLiteral>(qb: SelectQueryBuilder<Entity>) {
    const executions = qb.connection
        .getMetadata(XpertAgentExecution)
        .tablePath.split('.')
        .map((part) => qb.escape(part))
        .join('.')
    return (
        qb
            .addCommonTableExpression(
                `SELECT member."rootId", member.id, member."threadId", member."tenantId", member."organizationId",
                member."createdAt"
            FROM observation_members member JOIN ${executions} execution ON execution.id = member.id
                AND execution."tenantId" = member."tenantId" AND execution."organizationId" = member."organizationId"
            WHERE member.id = member."rootId" AND execution."parentId" IS NULL
                AND member.status = 'running' AND member."completedAt" IS NULL AND member."threadId" IS NOT NULL
                AND EXISTS (
                    SELECT 1 FROM chat_message reply WHERE reply."executionId" = member.id
                        AND reply."tenantId" = member."tenantId" AND reply."organizationId" = member."organizationId"
                        AND reply."createdInThreadId" = member."threadId"
                        AND reply.role IN ('ai', 'assistant') AND reply."deletedAt" IS NULL
                )`,
                'observation_checkpoint_candidates',
                { materialized: true }
            )
            .addCommonTableExpression(
                `SELECT DISTINCT "tenantId", "organizationId", "threadId" FROM observation_checkpoint_candidates`,
                'observation_checkpoint_threads',
                { materialized: true }
            )
            // Read scoped root history once, including when no thread index is available.
            .addCommonTableExpression(
                `SELECT execution.id, execution."tenantId", execution."organizationId", execution."threadId",
                execution."createdAt", execution."completedAt", execution.status
            FROM ${executions} execution WHERE execution."parentId" IS NULL
                AND (execution."tenantId", execution."organizationId") IN (
                    SELECT "tenantId", "organizationId" FROM observation_checkpoint_threads
                )`,
                'observation_checkpoint_root_history',
                { materialized: true }
            )
            .addCommonTableExpression(
                `SELECT execution.id, execution."tenantId", execution."organizationId",
                LEAD(execution."createdAt") OVER (PARTITION BY execution."tenantId", execution."organizationId",
                    execution."threadId" ORDER BY execution."createdAt", execution.id) AS "nextStartedAt",
                COUNT(*) OVER (PARTITION BY execution."tenantId", execution."organizationId",
                    execution."threadId", execution."createdAt") AS "simultaneousStarts",
                COUNT(*) FILTER (WHERE execution.status = 'running' AND execution."completedAt" IS NULL
                    AND execution."createdAt" <= :storedObservationAt) OVER (PARTITION BY execution."tenantId",
                    execution."organizationId", execution."threadId") AS "openRoots"
            FROM observation_checkpoint_root_history execution JOIN observation_checkpoint_threads thread
                ON execution."tenantId" = thread."tenantId" AND execution."organizationId" = thread."organizationId"
                    AND execution."threadId" = thread."threadId"`,
                'observation_checkpoint_windows',
                { materialized: true }
            )
            .addCommonTableExpression(
                `SELECT candidate.*, boundary."nextStartedAt"
            FROM observation_checkpoint_candidates candidate JOIN observation_checkpoint_windows boundary
                ON boundary.id = candidate.id AND boundary."tenantId" = candidate."tenantId"
                    AND boundary."organizationId" = candidate."organizationId"
            WHERE boundary."simultaneousStarts" = 1
                AND boundary."openRoots" = CASE WHEN candidate."createdAt" <= :storedObservationAt THEN 1 ELSE 0 END`,
                'observation_checkpoint_owners',
                { materialized: true }
            )
            .addCommonTableExpression(
                `SELECT owner."rootId", MAX(write."createdAt") AS "lastCheckpointAt"
            FROM observation_checkpoint_owners owner JOIN copilot_checkpoint_writes write
                ON write.thread_id = owner."threadId" AND write."tenantId" = owner."tenantId"
                AND write."organizationId" = owner."organizationId" AND write.checkpoint_ns = ''
                AND write.type = 'json' AND write.channel IN ('messages', '__error__')
                AND write."createdAt" >= owner."createdAt" AND write."createdAt" <= :storedObservationAt
                AND (owner."nextStartedAt" IS NULL OR write."createdAt" < owner."nextStartedAt")
            JOIN copilot_checkpoint checkpoint ON checkpoint.thread_id = write.thread_id
                AND checkpoint.checkpoint_ns = write.checkpoint_ns AND checkpoint.checkpoint_id = write.checkpoint_id
                AND checkpoint."tenantId" = owner."tenantId" AND checkpoint."organizationId" = owner."organizationId"
                AND checkpoint."createdAt" >= owner."createdAt" AND checkpoint."createdAt" <= :storedObservationAt
                AND (owner."nextStartedAt" IS NULL OR checkpoint."createdAt" < owner."nextStartedAt")
            GROUP BY owner."rootId"`,
                'observation_checkpoint_times',
                { materialized: true }
            )
            .leftJoin(
                'observation_checkpoint_times',
                'checkpoint_activity',
                'checkpoint_activity."rootId" = records.id'
            )
    )
}
