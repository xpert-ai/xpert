import { projectRuntimeActions } from '../../authorization/project-member-actions'
import { AuthorizationService } from '@xpert-ai/server-core'
import { resolveTaskReadAccess } from './project-task-read-access'
import { taskViewTaskColumns, taskViewExecutionColumns } from '../views/task-data/task-view.columns'
import { latestTaskExecutor } from '../runtime/project-task-executor'
import { readProjectTaskDelegations, readTimelineParents } from './project-task-delegations'
import { projectTaskRuntimeError } from '../runtime/project-task-runtime.errors'
import { observeProjectTaskInvocations } from '../runtime/project-task-invocation-view'
import { projectTaskExecutionForReader } from '../runtime/project-task-execution-identity'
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
    type ProjectTaskGraphChange
} from '@xpert-ai/contracts'
import {
    ProjectTaskProviderRegistry,
    ProjectPipelineProjectionProviderRegistry,
    type ProjectTaskContext
} from '@xpert-ai/plugin-sdk'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import { ProjectAccessRuntimeService } from './project-access-runtime.service'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { projectTaskRuntimeTiming } from './project-task-runtime-timing'
import { Xpert } from '../../xpert/xpert.entity'
import { avatarForChat } from '../../shared/avatar'
import { registeredProjectTaskTypes } from './project-task-types'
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
        private readonly pipelineProviders: ProjectPipelineProjectionProviderRegistry,
        private readonly authorization: AuthorizationService
    ) {}

    private where(context: ProjectTaskContext) {
        return {
            projectId: context.projectId,
            tenantId: context.actor.tenantId,
            organizationId: context.actor.organizationId ?? IsNull()
        }
    }

    async graph(context: ProjectTaskContext): Promise<ProjectTaskGraph> {
        const access = await resolveTaskReadAccess(this.access, context, this.authorization)
        return {
            ...(await this.readGraph(context, await this.projection.diagnostics(context))),
            canEditPlan: access.canEditPlan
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
        const access = await resolveTaskReadAccess(this.access, context, this.authorization)
        return {
            ...(await this.readGraph(context, [], manager, { taskIds, compact })),
            canEditPlan: access.canEditPlan
        }
    }

    async viewContext(context: ProjectTaskContext) {
        const access = await resolveTaskReadAccess(this.access, context, this.authorization)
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
            canEditPlan: access.canEditPlan
        }
    }

    async viewIndex(context: ProjectTaskContext) {
        const access = await resolveTaskReadAccess(this.access, context, this.authorization)
        return {
            ...(await this.readGraph(context, await this.projection.diagnostics(context), this.tasks.manager, {
                compact: true
            })),
            canEditPlan: access.canEditPlan
        }
    }

    async viewExecutions(context: ProjectTaskContext, input: { taskIds: string[]; after?: string; limit: number }) {
        await resolveTaskReadAccess(this.access, context, this.authorization)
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
        const items = graph.executions.slice(0, input.limit)
        const parents = await readTimelineParents(this.tasks.manager, context, items)
        return {
            items: items.map((item) =>
                parents.has(item.id) ? { ...item, timelineParent: parents.get(item.id) } : item
            ),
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
        diagnostics = [...diagnostics, ...pipelineFacts.diagnostics]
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
        const taskKinds = new Map(rows.map((task) => [task.id, task.controlKind]))
        const runtimeColumns: (keyof XpertAgentExecution)[] = ['id', 'status', 'createdAt', 'completedAt']
        if (!options.compact && executions.some((item) => taskKinds.get(item.taskId) === 'pipeline' && item.agentKey))
            runtimeColumns.push('createdById')
        const runtime = ids.length
            ? await manager.find(XpertAgentExecution, {
                  select: runtimeColumns,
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
                ...projectTaskExecutionForReader(
                    item,
                    taskKinds.get(item.taskId),
                    options.compact ? undefined : context.actor.userId,
                    run?.createdById
                ),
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
                      loadEagerRelations: false,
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
        const delegations = await readProjectTaskDelegations(manager, context, observed)
        const displayExecutions = observed.map((attempt) => {
            const executor = attempt.xpertId ? assistants.get(attempt.xpertId) : undefined
            return {
                ...attempt,
                executorName: executor ? executor.title || executor.name : null,
                ...(delegations.has(attempt.id) ? { delegations: delegations.get(attempt.id) } : {})
            }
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
        const editor = await this.access.assertEdit(context)
        const allowed = await projectRuntimeActions(this.authorization, context, editor, { command: 'task.update' })
        if (!allowed['task.update']) throw new ForbiddenException()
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
