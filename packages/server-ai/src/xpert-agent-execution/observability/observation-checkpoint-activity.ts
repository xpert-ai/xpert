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
    return qb
        .addCommonTableExpression(
            `SELECT member."rootId", member.id, member."threadId", member."tenantId", member."organizationId",
                member."createdAt", (
                    SELECT MIN(later."createdAt") FROM ${executions} later
                    WHERE later."tenantId" = member."tenantId" AND later."organizationId" = member."organizationId"
                        AND later."threadId" = member."threadId" AND later."parentId" IS NULL
                        AND later."createdAt" > member."createdAt"
                ) AS "nextStartedAt"
            FROM observation_members member JOIN ${executions} execution ON execution.id = member.id
                AND execution."tenantId" = member."tenantId" AND execution."organizationId" = member."organizationId"
            WHERE member.id = member."rootId" AND execution."parentId" IS NULL
                AND member.status = 'running' AND member."completedAt" IS NULL AND member."threadId" IS NOT NULL
                AND EXISTS (
                    SELECT 1 FROM chat_message reply WHERE reply."executionId" = member.id
                        AND reply."tenantId" = member."tenantId" AND reply."organizationId" = member."organizationId"
                        AND reply."createdInThreadId" = member."threadId"
                        AND reply.role IN ('ai', 'assistant') AND reply."deletedAt" IS NULL
                )
                AND NOT EXISTS (
                    SELECT 1 FROM ${executions} other
                    WHERE other."tenantId" = member."tenantId" AND other."organizationId" = member."organizationId"
                        AND other."threadId" = member."threadId" AND other."parentId" IS NULL AND other.id <> member.id
                        AND (other."createdAt" = member."createdAt"
                            OR (other.status = 'running' AND other."completedAt" IS NULL
                                AND other."createdAt" <= :storedObservationAt))
                )`,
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
        .leftJoin('observation_checkpoint_times', 'checkpoint_activity', 'checkpoint_activity."rootId" = records.id')
}
