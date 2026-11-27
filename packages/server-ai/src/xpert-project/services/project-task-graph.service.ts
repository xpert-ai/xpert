import { taskViewTaskColumns, taskViewExecutionColumns } from '../views/task-data/task-view.columns'
import { latestTaskExecutor } from '../runtime/project-task-executor'
import { projectTaskRuntimeError } from '../runtime/project-task-runtime.errors'
import { observeProjectTaskInvocations } from '../runtime/project-task-invocation-view'
// Task graph reads never acquire projection locks or invoke plugin callbacks.
// Runtime success does not override a provider's business acceptance status.
import { createHash } from 'node:crypto'
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { t } from 'i18next'
import { EntityManager, In, IsNull, LessThan, Repository } from 'typeorm'
import {
    validateProjectTaskGraph,
    type ProjectTaskGraph,
    type ProjectTaskNode,
    type ProjectTaskExecutionTarget,
    type ProjectTaskGraphChange
} from '@xpert-ai/contracts'
import {
    projectPipelineInvocationScopeSchema,
    ProjectTaskProviderRegistry,
    ProjectPipelineProjectionProviderRegistry,
    type ProjectTaskContext
} from '@xpert-ai/plugin-sdk'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import { ProjectAccessRuntimeService } from './project-access-runtime.service'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { projectTaskRuntimeTiming } from './project-task-runtime-timing'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { Xpert } from '../../xpert/xpert.entity'
import { avatarForChat } from '../../shared/avatar'
import { registeredProjectTaskTypes } from './project-task-types'
import { ProjectPipelineTaskLinkEntity } from '../pipeline/persistence/pipeline.entity'
import { AgentInvocationEntity, AgentRuntimeBindingEntity } from '../../agent-invocation/invocation.entity'
import { readPipelineTaskOwnership } from '../pipeline/queries/pipeline-task-ownership'
import { pipelineTaskFacts } from '../pipeline/queries/pipeline-task-facts'
import { readTaskPipelineInfo } from '../pipeline/queries/pipeline-task-disposition'

import { ProjectTaskProjectionService } from './task-projection/project-task-projection.service'
export { projectTaskIdentity } from './project-task-identity'

@Injectable()
export class ProjectTaskGraphService {
    constructor(
        @InjectRepository(XpertProjectTask) private readonly tasks: Repository<XpertProjectTask>,
        private readonly access: ProjectAccessRuntimeService,
        private readonly providers: ProjectTaskProviderRegistry,
        private readonly projection: ProjectTaskProjectionService,
        private readonly pipelineProviders: ProjectPipelineProjectionProviderRegistry
    ) {}

    private where(context: ProjectTaskContext) {
        return {
            projectId: context.projectId,
            tenantId: context.actor.tenantId,
            organizationId: context.actor.organizationId ?? IsNull()
        }
    }

    private async assertRead(context: ProjectTaskContext) {
        const readable = await this.access.listReadable({ actor: context.actor, projectIds: [context.projectId] })
        if (!readable.length) throw new ForbiddenException(t('server-ai:Error.ProjectTaskAccessDenied'))
        return readable[0]
    }

    async graph(context: ProjectTaskContext): Promise<ProjectTaskGraph> {
        const access = await this.assertRead(context)
        return {
            ...(await this.readGraph(context, await this.projection.diagnostics(context))),
            canEditPlan: !access.archived && ['owner', 'manager', 'editor'].includes(access.role)
        }
    }

    async refresh(context: ProjectTaskContext) {
        return this.projection.request(context)
    }

    /** Used by the Pipeline reader to observe task facts and graph structure in the same MVCC snapshot. */
    async graphWithinTransaction(
        context: ProjectTaskContext,
        manager: EntityManager,
        taskIds?: string[],
        compact = false
    ) {
        const access = await this.assertRead(context)
        return {
            ...(await this.readGraph(context, [], manager, { taskIds, compact })),
            canEditPlan: !access.archived && ['owner', 'manager', 'editor'].includes(access.role)
        }
    }

    async viewContext(context: ProjectTaskContext) {
        const access = await this.assertRead(context)
        const project = await this.tasks.manager.findOne(XpertProject, {
            where: {
                id: context.projectId,
                tenantId: context.actor.tenantId,
                organizationId: context.actor.organizationId ?? IsNull()
            },
            select: ['id', 'name'],
            loadEagerRelations: false
        })
        return {
            projectId: context.projectId,
            projectTitle: project?.name,
            canEditPlan: !access.archived && ['owner', 'manager', 'editor'].includes(access.role)
        }
    }

    async viewIndex(context: ProjectTaskContext) {
        const access = await this.assertRead(context)
        return {
            ...(await this.readGraph(context, await this.projection.diagnostics(context), this.tasks.manager, {
                compact: true
            })),
            canEditPlan: !access.archived && ['owner', 'manager', 'editor'].includes(access.role)
        }
    }

    async viewExecutions(context: ProjectTaskContext, input: { taskIds: string[]; after?: string; limit: number }) {
        await this.assertRead(context)
        const before = input.after
            ? await this.tasks.manager.findOne(XpertProjectTaskExecution, {
                  where: { ...this.where(context), id: input.after, taskId: In(input.taskIds) },
                  select: ['id', 'createdAt'],
                  loadEagerRelations: false
              })
            : undefined
        if (input.after && !before) throw new NotFoundException(t('server-ai:Error.ProjectTaskNotFound'))
        const graph = await this.readGraph(context, [], this.tasks.manager, {
            compact: true,
            taskIds: input.taskIds,
            page: { limit: input.limit, before: before ? { id: before.id, createdAt: before.createdAt } : undefined }
        })
        const hasNext = graph.executions.length > input.limit
        return {
            items: graph.executions.slice(0, input.limit),
            next: hasNext ? graph.executions[input.limit - 1].id : null
        }
    }

    private async readGraph(
        context: ProjectTaskContext,
        diagnostics: ProjectTaskGraph['diagnostics'] = [],
        manager: EntityManager = this.tasks.manager,
        options: {
            compact?: boolean
            taskIds?: string[]
            page?: { before?: { id: string; createdAt?: Date }; limit: number }
        } = {}
    ): Promise<ProjectTaskGraph> {
        const rows = await manager.find(XpertProjectTask, {
            where: { ...this.where(context), ...(options.taskIds ? { id: In(options.taskIds) } : {}) },
            ...(options.compact ? { select: taskViewTaskColumns, loadEagerRelations: false } : {}),
            order: { createdAt: 'ASC' }
        })
        const executionWhere = { ...this.where(context), ...(options.taskIds ? { taskId: In(options.taskIds) } : {}) }
        const before = options.page?.before
        const storedExecutions = await manager.find(XpertProjectTaskExecution, {
            where: before
                ? [
                      { ...executionWhere, createdAt: LessThan(before.createdAt) },
                      { ...executionWhere, createdAt: before.createdAt, id: LessThan(before.id) }
                  ]
                : executionWhere,
            ...(options.compact ? { select: taskViewExecutionColumns, loadEagerRelations: false } : {}),
            ...(options.page ? { take: options.page.limit + 1 } : {}),
            order: options.page ? { createdAt: 'DESC', id: 'DESC' } : { startedAt: 'ASC', attempt: 'ASC' }
        })
        const ownership = await readPipelineTaskOwnership(manager, context, rows)
        const pipelineFacts = await pipelineTaskFacts(manager, context, rows, storedExecutions, ownership)
        const { instancesById, dispositions, placement } = await readTaskPipelineInfo(manager, context, rows, ownership)
        for (const row of rows) row.assigneeXpertId ??= pipelineFacts.assignees.get(row.id)
        const executions = await observeProjectTaskInvocations(
            manager,
            {
                projectId: context.projectId,
                tenantId: context.actor.tenantId,
                organizationId: context.actor.organizationId
            },
            storedExecutions,
            options.compact
        )
        const ids = executions.flatMap((item) => (item.agentExecutionId ? [item.agentExecutionId] : []))
        const runtime = ids.length
            ? await manager.find(XpertAgentExecution, {
                  select: ['id', 'status', 'createdAt', 'completedAt'],
                  loadEagerRelations: false,
                  where: {
                      id: In(ids),
                      tenantId: context.actor.tenantId,
                      organizationId: context.actor.organizationId ?? IsNull()
                  }
              })
            : []
        const runtimeById = new Map(runtime.map((run) => [run.id, run]))
        const observed = executions.map((item) => {
            const pipelineAttemptKind = pipelineFacts.kinds.get(item.id)
            if (item.invocationId) return { ...item, pipelineAttemptKind }
            const run = runtimeById.get(item.agentExecutionId)
            return {
                ...item,
                pipelineAttemptKind,
                ...(run ? { runtimeProvider: 'xpert-task' } : {}),
                // Runtime timestamps are separate from domain acceptance/lease timestamps.
                ...(pipelineFacts.services.get(item.id) ?? projectTaskRuntimeTiming(run))
            }
        })
        const observedByTask = new Map<string, typeof observed>()
        for (const attempt of observed) {
            const attempts = observedByTask.get(attempt.taskId) ?? []
            attempts.push(attempt)
            observedByTask.set(attempt.taskId, attempts)
        }
        const nodes = rows.map((row) =>
            toProjectTaskNode(
                row,
                (observedByTask.get(row.id) ?? []).map((item) => ({
                    ...item,
                    startedAt:
                        item.invocationId || item.agentExecutionId
                            ? item.runtimeStartedAt
                                ? new Date(item.runtimeStartedAt)
                                : null
                            : item.startedAt,
                    completedAt:
                        item.invocationId || item.agentExecutionId
                            ? item.runtimeCompletedAt
                                ? new Date(item.runtimeCompletedAt)
                                : null
                            : item.completedAt
                }))
            )
        )
        const scope = { tenantId: context.actor.tenantId, organizationId: context.actor.organizationId ?? IsNull() }
        const assigneeIds = [
            ...new Set([
                ...rows.flatMap((row) => (row.assigneeXpertId ? [row.assigneeXpertId] : [])),
                ...observed.flatMap((attempt) => (attempt.xpertId ? [attempt.xpertId] : []))
            ])
        ]
        const [project, assignees] = await Promise.all([
            manager.findOne(XpertProject, {
                where: { id: context.projectId, ...scope },
                select: ['id', 'name']
            }),
            assigneeIds.length
                ? manager.find(Xpert, {
                      where: { id: In(assigneeIds), ...scope },
                      select: ['id', 'title', 'name', 'avatar']
                  })
                : Promise.resolve([])
        ])
        const assistants = new Map(assignees.map((item) => [item.id, item]))
        const typeRegistrations = new Map<string, ReturnType<typeof registeredProjectTaskTypes>>()
        for (const provider of [
            ...this.providers.list(context.actor.organizationId ?? undefined),
            ...this.pipelineProviders.listForActor(context.actor)
        ]) {
            try {
                typeRegistrations.set(provider.key, registeredProjectTaskTypes(provider))
            } catch {
                // Invalid/unavailable registrations cannot erase persisted business identity.
            }
        }
        // Read the host-owned binding from persisted rows; do not expand the public graph node contract.
        const reviewTaskIds = new Set(rows.filter((row) => row.reviewSubject).map((row) => row.id))
        const displayNodes = nodes.map((node) => {
            const assistant = assistants.get(node.assigneeXpertId)
            return {
                ...node,
                ...placement.get(node.id),
                pipelineInstanceTitle: instancesById.get(node.pipelineInstanceId)?.title,
                pipelineDisposition: dispositions.get(node.id) ?? node.pipelineDisposition,
                presentation: typeRegistrations.get(node.providerKey)?.get(node.taskType) ?? null,
                executor: latestTaskExecutor(
                    observedByTask.get(node.id) ?? [],
                    reviewTaskIds.has(node.id) ? 'review' : 'implementation'
                ),
                assigneeName: assistant ? assistant.title || assistant.name : null,
                assigneeAvatar: avatarForChat(assistant?.avatar) ?? null
            }
        })
        const displayExecutions = observed.map((attempt) => {
            const executor = attempt.xpertId ? assistants.get(attempt.xpertId) : undefined
            return { ...attempt, executorName: executor ? executor.title || executor.name : null }
        })
        const cursor = createHash('sha256')
            .update(JSON.stringify([project?.name, displayNodes, displayExecutions, diagnostics]))
            .digest('hex')
        return {
            projectId: context.projectId,
            projectTitle: project?.name,
            tasks: displayNodes,
            executions: displayExecutions,
            diagnostics,
            cursor
        }
    }

    async change(context: ProjectTaskContext, input: ProjectTaskGraphChange): Promise<ProjectTaskGraph> {
        await this.access.assertEdit(context)
        const graph = await this.graph(context)
        const current = graph.tasks.find((task) => task.id === input.taskId)
        if (!current) throw new NotFoundException(t('server-ai:Error.ProjectTaskNotFound'))
        if (current.revision !== input.expectedRevision)
            throw new ConflictException(t('server-ai:Error.ProjectTaskRevisionConflict'))
        const next = graph.tasks.map((task) => (task.id === input.taskId ? { ...task, ...input, id: task.id } : task))
        try {
            validateProjectTaskGraph(next)
        } catch (error) {
            throw new BadRequestException(error instanceof Error ? error.message : String(error))
        }
        const relationsChanged = input.parentTaskId !== undefined || input.predecessorIds !== undefined
        if (
            (current.providerKey ||
                current.pipelineInstanceId ||
                (current.controlKind && current.controlKind !== 'ordinary')) &&
            relationsChanged
        ) {
            throw new BadRequestException(t('server-ai:Error.ProjectTaskProviderCommandRequired'))
        }
        await this.tasks.manager.transaction(async (manager) => {
            await manager.findOneOrFail(XpertProject, {
                where: { id: context.projectId, tenantId: context.actor.tenantId },
                lock: { mode: 'pessimistic_write' }
            })
            const row = await manager.findOneOrFail(XpertProjectTask, {
                where: { id: input.taskId, ...this.where(context) },
                lock: { mode: 'pessimistic_write' }
            })
            if (row.revision !== input.expectedRevision)
                throw new ConflictException(t('server-ai:Error.ProjectTaskRevisionConflict'))
            // The plan form also submits unchanged relations. Compare the locked row so schedule
            // edits still work without exposing the host-owned binding through the public graph.
            if (row.reviewSubject) {
                const parentChanged =
                    input.parentTaskId !== undefined && input.parentTaskId !== (row.parentTaskId ?? null)
                const predecessors = row.predecessorIds ?? []
                const requested = input.predecessorIds
                const dependenciesChanged =
                    requested !== undefined &&
                    (requested.length !== predecessors.length ||
                        requested.some((id) => !predecessors.includes(id)) ||
                        predecessors.some((id) => !requested.includes(id)))
                if (parentChanged || dependenciesChanged) throw projectTaskRuntimeError('Owned')
            }
            const rows = await manager.find(XpertProjectTask, { where: this.where(context) })
            validateProjectTaskGraph(
                rows.map((item) =>
                    item.id === input.taskId
                        ? { ...toProjectTaskNode(item, []), ...input, id: item.id }
                        : toProjectTaskNode(item, [])
                )
            )
            if (!row.providerKey && !row.pipelineInstanceId && (!row.controlKind || row.controlKind === 'ordinary')) {
                if (input.parentTaskId !== undefined) row.parentTaskId = input.parentTaskId
                if (input.predecessorIds !== undefined) row.predecessorIds = input.predecessorIds
            }
            if (input.plannedStartAt !== undefined)
                row.plannedStartAt = input.plannedStartAt ? new Date(input.plannedStartAt) : null
            if (input.plannedEndAt !== undefined)
                row.plannedEndAt = input.plannedEndAt ? new Date(input.plannedEndAt) : null
            if (input.estimatedDurationMs !== undefined) row.estimatedDurationMs = input.estimatedDurationMs
            await manager.save(row)
        })
        return this.graph(context)
    }

    async resolveExecution(context: ProjectTaskContext, taskExecutionId: string): Promise<ProjectTaskExecutionTarget> {
        await this.assertRead(context)
        const attempt = await this.tasks.manager.findOneBy(XpertProjectTaskExecution, {
            id: taskExecutionId,
            ...this.where(context)
        })
        let executionId = attempt?.agentExecutionId
        let invocationId: string | undefined
        let codingInvocationId: string | undefined
        if (attempt?.invocationId) {
            const record = await this.tasks.manager.findOneBy(AgentInvocationEntity, {
                id: attempt.invocationId,
                tenantId: context.actor.tenantId,
                organizationId: context.actor.organizationId ?? IsNull(),
                ownerId: context.actor.userId
            })
            if (record?.invocation.scope.callerType === 'project_pipeline') {
                const parsed = projectPipelineInvocationScopeSchema.safeParse(record.invocation.scope)
                const source = parsed.success ? parsed.data : null
                if (
                    !source ||
                    source.userId !== context.actor.userId ||
                    source.tenantId !== context.actor.tenantId ||
                    source.organizationId !== context.actor.organizationId ||
                    source.projectId !== context.projectId ||
                    source.pipelineOrigin.operationId !== attempt.sourceKey ||
                    record.invocation.request.callId !== attempt.sourceKey ||
                    record.invocation.id !== attempt.invocationId ||
                    !(await this.tasks.manager.existsBy(ProjectPipelineTaskLinkEntity, {
                        ...this.where(context),
                        taskId: attempt.taskId,
                        nodeInstanceId: source.pipelineOrigin.nodeInstanceId
                    }))
                )
                    throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
                const binding = await this.tasks.manager.findOneBy(AgentRuntimeBindingEntity, {
                    id: record.invocation.request.target.bindingId,
                    tenantId: source.tenantId,
                    organizationId: source.organizationId,
                    enabled: true
                })
                if (!binding || !binding.workspaceIds.includes(source.workspaceId))
                    throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
                return {
                    kind: 'runtime_invocation',
                    projectId: context.projectId,
                    taskId: attempt.taskId,
                    taskExecutionId: attempt.id,
                    invocationId: record.invocation.id,
                    codingInvocationId:
                        record.invocation.activity?.presentation === 'coding' ? record.invocation.id : undefined
                }
            }
            if (
                record?.invocation.request.dispatch?.projectTask?.taskExecutionId === attempt.id &&
                record.invocation.scope.projectId === context.projectId &&
                record.invocation.scope.conversationId === attempt.conversationId
            ) {
                executionId = record.invocation.scope.parentExecutionId
                invocationId = record.invocation.id
                if (record.invocation.activity?.presentation === 'coding') codingInvocationId = record.invocation.id
            }
        }
        if (!attempt?.conversationId || !executionId)
            throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
        const conversation = await this.tasks.manager.findOneBy(ChatConversation, {
            id: attempt.conversationId,
            ...this.where(context)
        })
        if (!conversation?.threadId || (!conversation.xpertId && !invocationId))
            throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
        const scope = { tenantId: context.actor.tenantId, organizationId: context.actor.organizationId ?? IsNull() }
        // Registered conversation branches are navigable; internal expert graph threads are not.
        const thread = attempt.threadId
            ? await this.tasks.manager.findOneBy(ChatConversationThread, { threadId: attempt.threadId, ...scope })
            : null
        if (thread && thread.conversationId !== conversation.id)
            throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
        let execution = await this.tasks.manager.findOneBy(XpertAgentExecution, {
            id: executionId,
            ...scope
        })
        const seen = new Set<string>()
        let belongs = false
        while (execution && !seen.has(execution.id)) {
            seen.add(execution.id)
            if (
                await this.tasks.manager.existsBy(ChatMessage, {
                    conversationId: conversation.id,
                    executionId: execution.id,
                    ...scope
                })
            ) {
                belongs = true
                break
            }
            execution = execution.parentId
                ? await this.tasks.manager.findOneBy(XpertAgentExecution, { id: execution.parentId, ...scope })
                : null
        }
        if (!belongs) throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
        return {
            projectId: context.projectId,
            taskId: attempt.taskId,
            taskExecutionId: attempt.id,
            invocationId,
            codingInvocationId,
            conversationId: conversation.id,
            threadId: thread?.threadId ?? conversation.threadId,
            agentExecutionId: executionId,
            xpertId: conversation.xpertId
        }
    }
}

export function toProjectTaskNode(row: XpertProjectTask, executions: XpertProjectTaskExecution[]): ProjectTaskNode {
    const starts = executions.flatMap((item) => (item.startedAt ? [item.startedAt.getTime()] : []))
    const ends = executions.flatMap((item) => (item.completedAt ? [item.completedAt.getTime()] : []))
    return {
        id: row.id,
        controlKind: row.controlKind ?? (row.providerKey ? 'provider' : 'ordinary'),
        pipelineInstanceId: row.pipelineInstanceId ?? null,
        pipelineDisposition: row.pipelineDisposition ?? null,
        title: row.title ?? row.name,
        kind: row.kind ?? 'task',
        taskType: row.type ?? null,
        progress: row.progress ?? null,
        status:
            row.status === 'completed'
                ? 'done'
                : row.status === 'pending'
                  ? 'todo'
                  : row.status === 'failed'
                    ? 'blocked'
                    : row.status,
        parentTaskId: row.parentTaskId ?? null,
        predecessorIds: row.predecessorIds ?? [],
        providerKey: row.providerKey ?? null,
        sourceKey: row.sourceKey ?? null,
        revision: row.revision ?? 1,
        plannedStartAt: row.plannedStartAt?.toISOString() ?? null,
        plannedEndAt: row.plannedEndAt?.toISOString() ?? null,
        estimatedDurationMs: row.estimatedDurationMs ?? null,
        diagnostic: row.diagnostic ?? null,
        actualStartAt: starts.length ? new Date(Math.min(...starts)).toISOString() : null,
        actualEndAt:
            ends.length && executions.every((item) => item.completedAt)
                ? new Date(Math.max(...ends)).toISOString()
                : null,
        assigneeXpertId: row.assigneeXpertId ?? null
    }
}
