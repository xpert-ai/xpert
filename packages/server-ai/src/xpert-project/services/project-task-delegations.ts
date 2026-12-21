// Delegation follows persisted execution identity, including durable continuations.
// Child outcomes are read-only evidence; they never change the parent's business/runtime state.
import type { ProjectTaskGraph, ProjectTaskDelegatedExecution, IXpertProjectTaskExecution } from '@xpert-ai/contracts'
import type { AgentInvocation, ProjectTaskContext } from '@xpert-ai/plugin-sdk'
import { ExecutionTaskControl } from '@xpert-ai/server-core'
import { EntityManager, In } from 'typeorm'
import { AgentInvocationEntity, AgentRuntimeBindingEntity } from '../../agent-invocation/invocation.entity'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import { projectTaskInvocationView } from '../runtime/project-task-invocation-view'
import { taskViewExecutionColumns } from '../views/task-data/task-view.columns'
import { pipelineDelegationConversations } from '../pipeline/queries/pipeline-delegation-conversations'

type Attempt = ProjectTaskGraph['executions'][number]

/** Called only after Project read authorization; all reads share the caller's transaction. */
export async function readProjectTaskDelegations(
    manager: EntityManager,
    context: ProjectTaskContext,
    parents: Attempt[]
): Promise<Map<string, ProjectTaskDelegatedExecution[]>> {
    const result = new Map<string, ProjectTaskDelegatedExecution[]>()
    const { tenantId, organizationId, userId } = context.actor
    if (!tenantId || !organizationId || !userId || !parents.length) return result
    const scope = { tenantId, organizationId }
    const projectScope = { ...scope, projectId: context.projectId }
    const owners = new Map<string, Set<string>>()
    const own = (executionId: string, parentId: string) => {
        const ids = owners.get(executionId) ?? new Set<string>()
        ids.add(parentId)
        owners.set(executionId, ids)
    }
    for (const parent of parents)
        if (parent.agentExecutionId && !parent.invocationId) own(parent.agentExecutionId, parent.id)

    // Native Invocation handles carry the actual Assistant run identity.
    const nativeIds = parents.filter((parent) => parent.runtimeProvider === 'xpert-task' && parent.invocationId)
    if (nativeIds.length) {
        const records = await manager
            .getRepository(AgentInvocationEntity)
            .createQueryBuilder('record')
            .select('record.id', 'id')
            .addSelect("record.invocation #>> '{handle,runId}'", 'executionId')
            .where({ ...scope, ownerId: userId, id: In(nativeIds.map((item) => item.invocationId)) })
            .andWhere("record.invocation #>> '{scope,projectId}' = :projectId", projectScope)
            .andWhere("record.invocation #>> '{request,target,provider}' = 'xpert-task'")
            .getRawMany<{ id: string; executionId: string | null }>()
        for (const record of records)
            if (record.executionId)
                for (const parent of nativeIds.filter((item) => item.invocationId === record.id))
                    own(record.executionId, parent.id)
    }
    if (!owners.size) return result
    const controls = await manager
        .getRepository(ExecutionTaskControl)
        .createQueryBuilder('control')
        .select(['control.id', 'control.attempts'])
        .where({ ...scope, kind: 'execution' })
        .andWhere('control.attempts ?| ARRAY[:...executions]', { executions: [...owners.keys()] })
        .getMany()
    for (const control of controls) {
        const ids = new Set(control.attempts.flatMap((id) => [...(owners.get(id) ?? [])]))
        for (const executionId of control.attempts) for (const parentId of ids) own(executionId, parentId)
    }

    // Do not fetch prompts, transcripts, credentials or result bodies for cards.
    const query = authorizedDispatches(manager, projectScope, userId)
        .select('record.id', 'id')
        .addSelect(
            "jsonb_set(jsonb_set(record.invocation - 'result', '{request,input}', '{}'::jsonb), '{request,target,configuration}', '{}'::jsonb)",
            'invocation'
        )
        .andWhere("record.invocation #>> '{activity,presentation}' = 'coding'")
        .orderBy('record.createdAt', 'ASC')
        .addOrderBy('record.id', 'ASC')
    const records = await query
        .clone()
        .andWhere("record.invocation #>> '{scope,parentExecutionId}' IN (:...parents)", { parents: [...owners.keys()] })
        .getRawMany<{ id: string; invocation: AgentInvocation }>()
    if (!records.length) return result
    const conversations = await pipelineDelegationConversations(manager, context, owners)
    const recoveryOwners = new Map<string, Set<string>>()
    for (const { invocation } of records) {
        const ref = invocation.request.dispatch?.projectTask
        if (!ref || ref.projectId !== context.projectId) continue
        const reserved = conversations.get(invocation.scope.conversationId)
        const parents = [...(owners.get(invocation.scope.parentExecutionId) ?? [])].filter((id) => reserved?.has(id))
        if (!parents.length) continue
        const key = `${invocation.scope.conversationId}:${ref.projectTaskId}`
        const ids = recoveryOwners.get(key) ?? new Set<string>()
        for (const id of parents) ids.add(id)
        recoveryOwners.set(key, ids)
    }
    if (recoveryOwners.size) {
        const recovered = await query
            .clone()
            .andWhere(
                "concat(record.invocation #>> '{scope,conversationId}', ':', record.invocation #>> '{request,dispatch,projectTask,projectTaskId}') IN (:...keys)",
                { keys: [...recoveryOwners.keys()] }
            )
            .getRawMany<{ id: string; invocation: AgentInvocation }>()
        const seen = new Set(records.map((item) => item.id))
        for (const record of recovered) if (!seen.has(record.id)) records.push(record)
    }
    const attempts = await manager.find(XpertProjectTaskExecution, {
        where: { ...projectScope, invocationId: In(records.map((item) => item.id)) },
        select: { ...taskViewExecutionColumns, conversationId: true, createdAt: true },
        loadEagerRelations: false
    })
    const tasks = attempts.length
        ? await manager.find(XpertProjectTask, {
              where: { ...projectScope, id: In([...new Set(attempts.map((item) => item.taskId))]) },
              select: ['id', 'title', 'name'],
              loadEagerRelations: false
          })
        : []
    const byInvocation = new Map(attempts.map((item) => [item.invocationId, item]))
    const titles = new Map(tasks.map((item) => [item.id, item.title || item.name]))
    for (const { id, invocation } of records) {
        const attempt = byInvocation.get(id)
        const ref = invocation.request.dispatch?.projectTask
        if (
            !attempt ||
            !titles.has(attempt.taskId) ||
            invocation.id !== id ||
            invocation.scope.userId !== userId ||
            invocation.scope.tenantId !== tenantId ||
            invocation.scope.organizationId !== organizationId ||
            invocation.scope.conversationId !== attempt.conversationId ||
            ref?.projectId !== context.projectId ||
            ref.projectTaskId !== attempt.taskId ||
            ref.taskExecutionId !== attempt.id
        )
            continue
        const observed = projectTaskInvocationView<IXpertProjectTaskExecution>(attempt, invocation)
        const summary: ProjectTaskDelegatedExecution = {
            id: observed.id,
            taskId: observed.taskId,
            taskTitle: titles.get(attempt.taskId),
            attempt: observed.attempt,
            createdAt: observed.createdAt,
            status: observed.status,
            invocationId: observed.invocationId,
            invocationStatus: observed.invocationStatus,
            runtimeProvider: observed.runtimeProvider,
            runtimeToolId: observed.runtimeToolId,
            runtimeStartedAt: observed.runtimeStartedAt,
            runtimeCompletedAt: observed.runtimeCompletedAt,
            error: (invocation.error ?? observed.error)?.slice(0, 300)
        }
        const parentIds =
            owners.get(invocation.scope.parentExecutionId) ??
            recoveryOwners.get(`${invocation.scope.conversationId}:${attempt.taskId}`) ??
            []
        for (const parentId of parentIds) {
            if (parentId === attempt.id) continue
            const children = result.get(parentId) ?? []
            if (!children.some((child) => child.id === summary.id)) children.push(summary)
            result.set(parentId, children)
        }
    }
    for (const children of result.values())
        children.sort(
            (a, b) =>
                new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() ||
                a.attempt - b.attempt ||
                a.id.localeCompare(b.id)
        )
    return result
}

// A task dispatch can predate activity capture. Expose its timing and exact project
// parent only, without granting access to a coding activity feed or changing the
// task graph's coding-only delegation contract.
export async function readTimelineParents(manager: EntityManager, context: ProjectTaskContext, items: Attempt[]) {
    const { tenantId, organizationId, userId } = context.actor
    const ids = items.filter((a) => a.invocationId && a.runtimeProvider !== 'xpert-task').map((a) => a.id)
    const links = new Map<string, { parentAttemptId: string; registeredAt: string }>()
    if (!tenantId || !organizationId || !userId || !ids.length) return links
    const rows = await authorizedDispatches(manager, { tenantId, organizationId, projectId: context.projectId }, userId)
        .innerJoin(
            XpertProjectTaskExecution,
            'parent',
            `parent."tenantId"=attempt."tenantId" AND parent."organizationId"=attempt."organizationId"
       AND parent."projectId"=attempt."projectId" AND parent.id<>attempt.id
       AND parent."agentExecutionId"::text = record.invocation #>> '{scope,parentExecutionId}'`
        )
        .select('attempt.id', 'id')
        .addSelect('parent.id', 'parentAttemptId')
        .addSelect("record.invocation ->> 'createdAt'", 'registeredAt')
        .andWhere('attempt.id IN (:...ids)', { ids })
        .andWhere("record.invocation -> 'activity' IS NULL")
        .getRawMany<{ id: string; parentAttemptId: string; registeredAt: string }>()
    const ambiguous = new Set<string>()
    for (const { id, parentAttemptId, registeredAt } of rows) {
        if (links.has(id)) ambiguous.add(id)
        else links.set(id, { parentAttemptId, registeredAt })
    }
    for (const id of ambiguous) links.delete(id)
    return links
}

function authorizedDispatches(
    manager: EntityManager,
    projectScope: { tenantId: string; organizationId: string; projectId: string },
    userId: string
) {
    const { tenantId, organizationId } = projectScope
    const scope = { tenantId, organizationId }
    return manager
        .getRepository(AgentInvocationEntity)
        .createQueryBuilder('record')
        .innerJoin(
            AgentRuntimeBindingEntity,
            'binding',
            `binding.id::text = record.invocation #>> '{request,target,bindingId}'
             AND binding."tenantId" = record."tenantId" AND binding."organizationId" = record."organizationId"
             AND binding.enabled = true AND binding."workspaceIds" @> to_jsonb(ARRAY[record.invocation #>> '{scope,workspaceId}'])`
        )
        .innerJoin(
            XpertProjectTaskExecution,
            'attempt',
            `attempt."invocationId" = record.id
            AND attempt."tenantId" = record."tenantId" AND attempt."organizationId" = record."organizationId"
            AND attempt."projectId"::text = record.invocation #>> '{scope,projectId}'
            AND attempt."projectId"::text = record.invocation #>> '{request,dispatch,projectTask,projectId}'
            AND attempt.id::text = record.invocation #>> '{request,dispatch,projectTask,taskExecutionId}'
            AND attempt."taskId"::text = record.invocation #>> '{request,dispatch,projectTask,projectTaskId}'
            AND attempt."conversationId"::text = record.invocation #>> '{scope,conversationId}'`
        )
        .where({ ...scope, ownerId: userId })
        .andWhere("record.invocation ->> 'id' = record.id::text")
        .andWhere("record.invocation #>> '{scope,userId}' = :userId", { userId })
        .andWhere("record.invocation #>> '{scope,tenantId}' = :tenantId", { tenantId })
        .andWhere("record.invocation #>> '{scope,organizationId}' = :organizationId", { organizationId })
        .andWhere("record.invocation #>> '{scope,projectId}' = :projectId", projectScope)
}

// An error notification needs only the exact delegation IDs, never the task's prompt or result.
export async function readOperationDispatchTasks(
    manager: EntityManager,
    context: ProjectTaskContext,
    operationId: string,
    taskIds: string[]
) {
    const { tenantId, organizationId, userId } = context.actor
    if (!tenantId || !organizationId || !userId || !taskIds.length) return []
    const scope = { tenantId, organizationId, projectId: context.projectId }
    const parents = await manager.find(XpertProjectTaskExecution, {
        where: { ...scope, taskId: In(taskIds), agentExecutionId: operationId, sourceKey: operationId },
        select: ['id', 'conversationId'],
        take: 2,
        loadEagerRelations: false
    })
    if (parents.length !== 1 || !parents[0].conversationId) return []
    const rows = await authorizedDispatches(manager, scope, userId)
        .andWhere("record.invocation #>> '{scope,parentExecutionId}' = :operationId", { operationId })
        .andWhere('attempt."conversationId" = :conversationId', { conversationId: parents[0].conversationId })
        .select('attempt."taskId"', 'taskId')
        .distinct(true)
        .limit(20)
        .getRawMany<{ taskId: string }>()
    return rows.map((item) => item.taskId)
}
