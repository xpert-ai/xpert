import type { NativeObservation } from './activity.observation'

// Only project identifiers and the actor's own metadata cross the discovery boundary.
// Projections must never select raw invocation handles, command input, or message bodies.
export type Source = 'thread' | 'task' | 'pipeline' | 'invocation' | 'service'
export interface ActivityRow {
    id: string
    kind: Source
    status: string
    title: string | null
    assistant: string | null
    executor?: string | null
    project: string | null
    thread?: string | null
    conversation?: string | null
    instance?: string | null
    round?: string | null
    operation?: string | null
    invocation?: string | null
    linkedInvocation?: string | null
    execution?: string | null
    /** Exact native run owned by the caller. Parent, dispatch and service links do not qualify. */
    nativeId?: string | null
    observation?: NativeObservation
    node?: string | null
    coding?: boolean
    diagnostics?: boolean
    provider?: string | null
    started: Date | null
    updated: Date
    finished?: Date | null
    progress?: Date | null
    attention?: string | null
    own?: boolean
    attempt?: number
}
export interface Step {
    id: string
    title: string
    status: string
    round: string
    operation?: string
    updated: Date
}
const ownChat = `c."tenantId"=$1 AND c."organizationId"=$2 AND c."createdById"=$3 AND c.purpose='private'`
const activeInvocation = "i.invocation->>'status' NOT IN ('succeeded','failed','cancelled')"
export const scanLimit = 500
export function activitySources(history: boolean, shared: boolean, focusExecution = false, scoped = false) {
    // The cap applies after the host's published versions and exact delegation links
    // have been matched. Only the two native sources accept an execution deep link.
    const nativeFamily = focusExecution ? '$5::text[]' : '$4::text[]'
    const executor = 'coalesce(e."xpertId"::text,g."xpertId"::text)'
    const taskScope = scoped
        ? `AND (${executor}=ANY(${nativeFamily})
            OR (i."ownerId"::text=$3::text AND i.invocation#>>'{scope,callerXpertId}'=ANY(${nativeFamily}))
            OR EXISTS (
              SELECT 1 FROM xpert_project_pipeline_run launch
              WHERE launch.id=coalesce(op."runId",g."runId") AND launch."projectId"=e."projectId"
                AND launch."tenantId"=$1 AND launch."organizationId"=$2 AND launch."deletedAt" IS NULL
                AND launch.origin->>'userId'=$3::text
                AND launch.origin#>>'{assistant,xpertId}'=ANY(${nativeFamily})
            ))`
        : ''
    const limit = ` ORDER BY updated DESC, id LIMIT ${scanLimit + 1}`
    const nativeLimit = focusExecution
        ? ` ORDER BY (x.id=$4::uuid) DESC NULLS LAST, updated DESC, id LIMIT ${scanLimit + 1}`
        : limit
    const state = (live: string) => (history ? `NOT (${live})` : `(${live})`)
    // An older attempt may still say "running" after its exact native execution stopped.
    // An unresolved dispatch is not evidence that work is still running.
    // The dispatcher can leave the attempt in queued state after the provider has returned.
    // Only the exact linked invocation supplies its outcome. A cancellation request is not an exit.
    const settled = `coalesce(i.invocation->>'status' IN ('succeeded','failed')
        OR (i.invocation->>'status'='cancelled' AND i.invocation#>>'{controlEvidence,state}'='settled'),false)`
    const ended = `(x."completedAt" IS NOT NULL OR coalesce(x.status IN ('success','error','timeout'),false))`
    const taskLive = `e.status IN ('queued','running') AND e."completedAt" IS NULL
        AND NOT ${ended} AND NOT (${settled})`
    const taskStatus = `CASE
        WHEN e.status NOT IN ('queued','running') THEN e.status::text
        WHEN ${settled} THEN i.invocation->>'status'
        WHEN ${ended} THEN CASE x.status::text
            WHEN 'success' THEN 'succeeded' WHEN 'error' THEN 'failed' WHEN 'timeout' THEN 'timeout' ELSE 'completed' END
        WHEN e."completedAt" IS NOT NULL THEN 'completed'
        WHEN e."invocationId" IS NOT NULL AND e."dispatchState" IS DISTINCT FROM 'pending'
          AND (i.id IS NULL OR i.invocation->>'status' IN ('unknown','cancelling','cancelled')) THEN 'unknown'
        WHEN e."invocationId" IS NULL AND e."dispatchState" IS DISTINCT FROM 'pending'
          AND x.id IS NULL AND e."threadId" IS NOT NULL THEN 'unknown'
        WHEN i.invocation->>'status' IN ('waiting','running','queued') THEN i.invocation->>'status'
        ELSE e.status::text END`
    const threadStatus = `coalesce(t.status,c.status)`
    // A historic deep link may select a previous attempt in a thread now paused on a newer one.
    // Never replace the current control target with the requested historical execution.
    const suspended = `(${threadStatus} IN ('paused','interrupted')${focusExecution && history ? ' AND x.id IS DISTINCT FROM $4::uuid' : ''})`
    const threadLive = `coalesce(${threadStatus} IN ('busy','pausing','paused','interrupted')
        AND (NOT ${ended} OR ${suspended}), false)`
    // Project membership is resolved in batches, before any project content is returned.
    return {
        thread:
            `SELECT 'thread' AS kind, t."threadId" AS id,
            c.id AS conversation, t."threadId" AS thread,
            coalesce(nullif(trim(t.metadata->>'title'),''),c.title) AS title,
            c."xpertId" AS assistant,c."projectId" AS project,
            CASE WHEN ${ended} AND NOT coalesce(${suspended},false)
                 THEN CASE x.status WHEN 'success' THEN 'succeeded' WHEN 'error' THEN 'failed' WHEN 'timeout' THEN 'timeout' ELSE 'completed' END
                 ELSE ${threadStatus} END AS status,
            x."createdAt" AS started, x.id AS execution, x.id AS "nativeId", x."completedAt" AS finished,
            greatest(x."updatedAt",t."updatedAt") AS updated
            FROM chat_conversation c
            JOIN LATERAL (
              SELECT "threadId",metadata,status,"updatedAt" FROM chat_conversation_thread
                WHERE "conversationId"=c.id AND "tenantId"=$1 AND "organizationId"=$2
              UNION ALL
              SELECT c."threadId",NULL,c.status,c."updatedAt" WHERE c."threadId" IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM chat_conversation_thread WHERE "conversationId"=c.id AND "threadId"=c."threadId"
                AND "tenantId"=$1 AND "organizationId"=$2)
            ) t ON true
            LEFT JOIN (
                SELECT DISTINCT ON ("threadId","xpertId") "threadId","xpertId",id,status,"createdAt","updatedAt","completedAt"
                FROM xpert_agent_execution WHERE "tenantId"=$1 AND "organizationId"=$2 AND "createdById"=$3
                  AND "parentId" IS NULL AND "threadId" IS NOT NULL
                  ${scoped ? `AND "xpertId"::text=ANY(${nativeFamily})` : ''}
                ORDER BY "threadId","xpertId",${focusExecution && history ? '(id=$4::uuid) DESC,' : ''}"createdAt" DESC,id DESC
            ) x ON x."threadId"=t."threadId" AND x."xpertId"=c."xpertId"
            WHERE ${ownChat} ${history ? 'AND ' + ended : ''} AND t."threadId" IS NOT NULL
              ${scoped ? `AND c."xpertId"::text=ANY(${nativeFamily})` : ''}
              AND ${state(threadLive)}` + nativeLimit,
        service:
            `SELECT 'service' AS kind,s.id,s.name AS title,s.provider,s.status,s."startedAt" AS started,
            s."updatedAt" AS updated,s."stoppedAt" AS finished,s."ownerExecutionId" AS execution,
            c."xpertId" AS assistant,c."projectId" AS project,c."threadId" AS thread,c.id AS conversation
            FROM sandbox_managed_service s LEFT JOIN chat_conversation c ON c.id=s."conversationId" AND ${ownChat}
            WHERE s."tenantId"=$1 AND s."organizationId"=$2
              AND (c.id IS NOT NULL OR (s."conversationId" IS NULL AND s."createdById"=$3))
              ${scoped ? 'AND c."xpertId"::text=ANY($4::text[])' : ''}
              AND ${state("s.status IN ('starting','running','stopping','lost')")}` + limit,
        invocation:
            `SELECT 'invocation' AS kind, i.id, i.invocation#>>'{request,target,provider}' AS provider,
            i.invocation#>>'{scope,callerXpertId}' AS assistant, i.invocation#>>'{scope,projectId}' AS project,
            i.invocation#>>'{scope,pipelineOrigin,instanceId}' AS instance,
            i.invocation#>>'{scope,pipelineOrigin,roundId}' AS round,
            i.invocation#>>'{scope,pipelineOrigin,operationId}' AS operation,
            i.invocation#>>'{scope,conversationId}' AS conversation,
            i.invocation#>>'{scope,parentExecutionId}' AS execution,
            i.invocation->>'status' AS status,i."createdAt" AS started,i."updatedAt" AS updated,
            CASE WHEN NOT (${activeInvocation}) THEN nullif(i.invocation->>'completedAt','')::timestamptz END AS finished,
            (i.invocation#>>'{activity,presentation}'='coding'
              OR i.invocation#>>'{request,dispatch,projectTask,taskExecutionId}' IS NOT NULL
              OR i.invocation#>>'{scope,callerType}'='project_pipeline') AS coding,
            i.invocation#>>'{progress,attention,id}' IS NOT NULL AS diagnostics,
            last_event."createdAt" AS progress
            FROM agent_invocation i
            JOIN agent_runtime_binding b ON b."tenantId"=$1 AND b."organizationId"=$2
              AND b.id::text=i.invocation#>>'{request,target,bindingId}' AND b.enabled
              AND b."workspaceIds" ? (i.invocation#>>'{scope,workspaceId}')
            LEFT JOIN LATERAL (
                SELECT a."createdAt" FROM agent_invocation_activity_item a
                WHERE a."invocationId"=i.id AND a."tenantId"=$1 AND a."organizationId"=$2 ORDER BY a.seq DESC LIMIT 1
            ) last_event ON true
            WHERE i."tenantId"=$1 AND i."organizationId"=$2 AND i."ownerId"=$3
              AND i.invocation#>>'{request,target,configuration,executionContext,type}' IS DISTINCT FROM 'group_member'
              AND i.invocation->>'id'=i.id::text
              AND i.invocation#>>'{scope,userId}'=i."ownerId"::text
              AND i.invocation#>>'{scope,tenantId}'=i."tenantId"::text
              AND i.invocation#>>'{scope,organizationId}'=i."organizationId"::text
              AND (i.invocation#>>'{scope,callerXpertId}' IS NOT NULL OR
                   i.invocation#>>'{scope,callerType}' IN ('project_agent','project_pipeline'))
              ${scoped ? `AND (i.invocation#>>'{scope,callerXpertId}'=ANY($4::text[]) OR i.id::text=ANY($5::text[]))` : ''}
              AND ${state(activeInvocation)}` + limit,
        pipeline:
            `SELECT 'pipeline' AS kind,r.id,p.title,p.id AS instance,q.id AS round,
            r.origin#>>'{assistant,xpertId}' AS assistant,r."projectId" AS project,CASE WHEN q.state='awaiting_new_subject' AND r.state IN ('waiting','active')
              THEN q.state ELSE r.state END AS status,
            r.origin#>>'{assistant,conversationId}' AS conversation,r.origin#>>'{assistant,threadId}' AS thread,
            r.origin#>>'{assistant,executionId}' AS execution,
            (r.origin->>'userId'=$3::text OR (r.origin IS NULL AND r."createdById"::text=$3::text)) AS own,
            r."createdAt" AS started,greatest(q."updatedAt",r."updatedAt") AS updated,
            ${history ? 'r."updatedAt"' : 'NULL'} AS finished,
            a.kind AS attention
            FROM xpert_project_pipeline_instance p JOIN xpert_project_pipeline_run r
              ON ${history ? '' : 'r.id=p."currentRunId" AND'} r."instanceId"=p.id AND r."projectId"=p."projectId"
              AND r."tenantId"=$1 AND r."organizationId"=$2 AND r."deletedAt" IS NULL
            LEFT JOIN LATERAL (SELECT id, state, "updatedAt" FROM xpert_project_pipeline_round
                WHERE "runId"=r.id AND "tenantId"=$1 AND "organizationId"=$2 AND "projectId"=p."projectId"
                  AND "deletedAt" IS NULL ${history ? '' : 'AND id=p."currentRoundId"'}
                ORDER BY sequence DESC LIMIT 1) q ON true
            LEFT JOIN LATERAL (SELECT kind FROM xpert_project_pipeline_attention
                WHERE "instanceId"=p.id AND "roundId"=q.id AND state='open'
                  AND "tenantId"=$1 AND "organizationId"=$2 AND "deletedAt" IS NULL
                ORDER BY "updatedAt" DESC LIMIT 1) a ON true
            WHERE p."tenantId"=$1 AND p."organizationId"=$2 AND p."deletedAt" IS NULL
              ${scoped ? `AND (r.origin#>>'{assistant,xpertId}'=ANY($4::text[]) OR q.id=ANY($5::uuid[]))` : ''}
              ${shared ? '' : 'AND (r.origin->>\'userId\'=$3::text OR (r.origin IS NULL AND r."createdById"::text=$3::text))'}
              AND ${state("r.state IN ('pending','active','waiting','cancelling','awaiting_new_subject')")}` + limit,
        task:
            `SELECT 'task' AS kind,e.id,coalesce(nullif(t.title,''),t.name) AS title,e."projectId" AS project,
            ${executor} AS executor,NULL AS assistant,e."conversationId" AS conversation,
            coalesce(e."threadId",x."threadId") AS thread,e."invocationId" AS invocation,i.id AS "linkedInvocation",e."agentExecutionId" AS execution,
            CASE WHEN e."createdById"=$3 THEN x.id ELSE NULL END AS "nativeId",
            coalesce(op."instanceId",g."instanceId") AS instance,coalesce(op."roundId",g."roundId") AS round,
            coalesce(op."nodeInstanceId",g."nodeInstanceId") AS node,
            op.id AS operation,${taskStatus} AS status,e.attempt,
            e."createdById"=$3 AS own,e."startedAt" AS started,
            greatest(e."updatedAt",x."completedAt",i."updatedAt") AS updated,
            coalesce(e."completedAt",x."completedAt",CASE WHEN ${settled} THEN nullif(i.invocation->>'completedAt','')::timestamptz END) AS finished
            FROM xpert_project_task_execution e JOIN xpert_project_task t ON t.id=e."taskId"
               AND t."projectId"=e."projectId" AND t."tenantId"=$1 AND t."organizationId"=$2 AND t."deletedAt" IS NULL
            LEFT JOIN xpert_agent_execution x ON x.id::text=e."agentExecutionId"::text AND e."invocationId" IS NULL
               AND x."tenantId"=$1 AND x."organizationId"=$2 AND x."createdById"=e."createdById"
               AND x."xpertId"::text=e."xpertId"::text AND (e."threadId" IS NULL OR x."threadId"=e."threadId")
            LEFT JOIN xpert_project_pipeline_operation op ON op.id::text=e."sourceKey"
               AND op."tenantId"=$1 AND op."organizationId"=$2 AND op."projectId"=e."projectId" AND op."deletedAt" IS NULL
            LEFT JOIN agent_invocation i ON i.id=e."invocationId" AND i."tenantId"=$1 AND i."organizationId"=$2
               AND i.invocation#>>'{scope,projectId}'=e."projectId"::text
               AND i.invocation->>'id'=i.id::text AND (
                    (i.invocation#>>'{request,dispatch,projectTask,taskExecutionId}'=e.id::text
                    AND i.invocation#>>'{request,dispatch,projectTask,projectTaskId}'=e."taskId"::text) OR
                    (i.invocation#>>'{scope,pipelineOrigin,operationId}'=e."sourceKey"
                    AND i.invocation#>>'{scope,pipelineOrigin,nodeInstanceId}'=op."nodeInstanceId"::text))
            LEFT JOIN xpert_project_pipeline_native_grant g ON g."executionId"::text=e."agentExecutionId"::text
               AND g."tenantId"=$1 AND g."organizationId"=$2 AND g."projectId"=e."projectId" AND g."deletedAt" IS NULL
            WHERE e."tenantId"=$1 AND e."organizationId"=$2 AND e."deletedAt" IS NULL
              ${taskScope}
              ${shared ? '' : 'AND e."createdById"=$3'} AND ${state(taskLive)}` + nativeLimit
    }
}

export const pipelineSteps = `SELECT n.id,n."roundId" AS round,coalesce(n.projection->>'title',n."nodeKey") AS title,
    n.projection#>>'{state,lifecycle}' AS status, n."updatedAt" AS updated, o.id AS operation
    FROM xpert_project_pipeline_node n
    LEFT JOIN xpert_project_pipeline_operation o ON o."nodeInstanceId"=n.id AND o."roundId"=n."roundId"
      AND o."tenantId"=$1 AND o."organizationId"=$2 AND o."projectId"=n."projectId" AND o."deletedAt" IS NULL
    WHERE n."tenantId"=$1 AND n."organizationId"=$2 AND n."roundId"=ANY($3::uuid[])
      AND n."deletedAt" IS NULL AND n.disposition='active'
    ORDER BY n."createdAt",n.id,o.attempt DESC`
