import { isAgentInvocationTerminal, RequestContext } from '@xpert-ai/plugin-sdk'
import { observeProjectTaskInvocations } from '../runtime/project-task-invocation-view'
import { projectTaskExecutionForReader } from '../runtime/project-task-execution-identity'
import { projectTaskRuntimeError } from '../runtime/project-task-runtime.errors'
import {
    IXpertProjectTask,
    IXpertProjectTaskConversation,
    IXpertProjectTaskExecution,
    mapTranslationLanguage,
    OrderTypeEnum
} from '@xpert-ai/contracts'
import { DeepPartial } from '@xpert-ai/server-common'
import { TenantOrganizationAwareCrudService } from '@xpert-ai/server-core'
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { I18nService } from 'nestjs-i18n'
import { t } from 'i18next'
import { EntityManager, In, IsNull, JsonContains, Not, Repository } from 'typeorm'
import { XpertProjectTaskStep } from '../entities/project-task-step.entity'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectTaskConversation } from '../entities/project-task-conversation.entity'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { XpertProject } from '../entities/project.entity'
import { assertOrdinaryTask, assertOrdinaryTaskInput, assertNativeExecutionInput } from './project-task-ownership'
import { XpertProjectXpertBindingService } from './project-xpert-binding.service'

@Injectable()
export class XpertProjectTaskService extends TenantOrganizationAwareCrudService<XpertProjectTask> {
    readonly #logger = new Logger(XpertProjectTaskService.name)

    constructor(
        @InjectRepository(XpertProjectTask)
        repository: Repository<XpertProjectTask>,
        @InjectRepository(XpertProjectTaskStep)
        private stepRepository: Repository<XpertProjectTaskStep>,
        @InjectRepository(XpertProjectTaskConversation)
        private readonly conversationLinkRepository: Repository<XpertProjectTaskConversation>,
        @InjectRepository(XpertProjectTaskExecution)
        private readonly executionRepository: Repository<XpertProjectTaskExecution>,
        @InjectRepository(ChatConversation)
        private readonly conversationRepository: Repository<ChatConversation>,
        @InjectRepository(XpertProject)
        private readonly projectRepository: Repository<XpertProject>,
        private readonly i18n: I18nService,
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly xpertBindings: XpertProjectXpertBindingService
    ) {
        super(repository)
    }

    async translate(key: string, options?: any) {
        options ??= {}
        options.lang = mapTranslationLanguage(RequestContext.getLanguageCode())
        return await this.i18n.t(key, options)
    }

    private taskScope() {
        return { tenantId: RequestContext.currentTenantId(), organizationId: RequestContext.getOrganizationId() }
    }

    private async lockProject(manager: EntityManager, projectId: string) {
        const project = await manager.getRepository(XpertProject).findOne({
            where: { id: projectId, ...this.taskScope() },
            lock: { mode: 'pessimistic_write' }
        })
        if (!project) throw new NotFoundException('Xpert project not found')
    }

    async saveAll(...entities: IXpertProjectTask[]) {
        const items: XpertProjectTask[] = []
        for (const entity of entities) {
            const { parentTaskId, ...fields } = entity
            assertOrdinaryTaskInput(fields)
            const existing = entity.id ? await this.repository.findOneBy({ id: entity.id, ...this.taskScope() }) : null
            const projectId = existing?.projectId ?? entity.projectId
            if (!projectId || (existing && entity.projectId && entity.projectId !== existing.projectId))
                throw new NotFoundException('Project task not found')
            items.push(
                await this.repository.manager.transaction(async (manager) => {
                    await this.lockProject(manager, projectId)
                    const repository = manager.getRepository(XpertProjectTask)
                    if (entity.id) {
                        const current = await repository.findOneBy({ id: entity.id, projectId, ...this.taskScope() })
                        if (current) {
                            // Existing relationships must go through the revision-checked graph API.
                            // Recheck under the project lock: another writer may have created this ID.
                            assertOrdinaryTaskInput(entity)
                            assertOrdinaryTask(current)
                        }
                        await this.assertBusinessStatus(manager, entity.id, entity.status)
                    }
                    if (parentTaskId != null) {
                        if (typeof parentTaskId !== 'string' || !parentTaskId) throw projectTaskRuntimeError('State')
                        // Validate the parent in the same transaction as creation and task completion.
                        const parent = await repository.findOneBy({ id: parentTaskId, projectId, ...this.taskScope() })
                        if (
                            !parent ||
                            parent.kind !== 'summary' ||
                            ['done', 'completed', 'cancelled'].includes(parent.status)
                        )
                            throw new BadRequestException({
                                code: 'PROJECT_TASK_PARENT_INVALID',
                                message: t('server-ai:Error.ProjectTaskParentInvalid', {
                                    defaultValue:
                                        'parentTaskId must identify an existing ordinary summary task in this Project that is not completed or cancelled. Create the summary first and use its returned ID; a Pipeline stage cannot be the parent.'
                                }),
                                field: 'parentTaskId',
                                parentTaskId,
                                observed: parent
                                    ? { kind: parent.kind, status: parent.status, controlKind: parent.controlKind }
                                    : null
                            })
                        assertOrdinaryTask(parent)
                    }
                    const task = await repository.save({
                        ...entity,
                        projectId,
                        ...this.taskScope(),
                        createdById: RequestContext.currentUserId()
                    })
                    if (entity.steps) {
                        task.steps = await manager.getRepository(XpertProjectTaskStep).save(
                            entity.steps.map((step) => ({
                                ...step,
                                taskId: task.id,
                                ...this.taskScope(),
                                createdById: RequestContext.currentUserId()
                            }))
                        )
                    }
                    return task
                })
            )
        }
        return items
    }

    async updateTaskSteps(
        projectId: string,
        threadId: string | undefined,
        ...entities: DeepPartial<IXpertProjectTask>[]
    ) {
        return this.repository.manager.transaction(async (manager) => {
            // Completion and dispatch share the project lock, including implicit completion from steps.
            await this.lockProject(manager, projectId)
            const repository = manager.getRepository(XpertProjectTask)
            const tasks = await repository.find({
                where: { projectId, ...this.taskScope() },
                relations: ['steps', 'executions'],
                order: { createdAt: OrderTypeEnum.ASC }
            })
            const updated = new Map<string, XpertProjectTask>()
            for (const entity of entities) {
                const task = tasks.find(
                    (item) =>
                        (entity.id && item.id === entity.id) ||
                        (Boolean(threadId) &&
                            item.threadId === threadId &&
                            !!entity.name &&
                            item.name === entity.name) ||
                        (!!entity.name && item.name === entity.name)
                )
                if (!task) throw new NotFoundException('Project task not found')
                assertOrdinaryTask(task)
                assertOrdinaryTaskInput(entity)
                if (entity.assigneeXpertId !== undefined) {
                    const project = await manager.getRepository(XpertProject).findOne({
                        where: { id: projectId, ...this.taskScope() },
                        relations: ['xperts']
                    })
                    if (!project) throw new NotFoundException('Xpert project not found')
                    task.assigneeXpertId = await this.resolveAssigneeXpertId(project, entity.assigneeXpertId)
                }
                await this.assertBusinessStatus(manager, task.id, entity.status)
                for (const step of entity.steps ?? []) {
                    const taskStep =
                        task.steps.find((item) => item.stepIndex === step.stepIndex) || task.steps[step.stepIndex - 1]
                    if (!taskStep) throw new BadRequestException('Project task step not found')
                    taskStep.status = step.status
                    if (step.notes) taskStep.notes = [taskStep.notes, step.notes].filter(Boolean).join('\n')
                }
                task.steps = await manager.getRepository(XpertProjectTaskStep).save(task.steps)
                if (entity.status) task.status = entity.status
                else if (
                    !task.executions?.some((execution) => execution.invocationId) &&
                    task.steps.length > 0 &&
                    task.steps.every((step) => step.status === 'done')
                )
                    task.status = 'done'
                await this.assertBusinessStatus(manager, task.id, task.status)
                await repository.save(task)
                updated.set(task.id, task)
            }
            // The caller updates execution bookkeeping for these results; unrelated Pipeline projections have a different owner.
            // Return each touched task once even when several inputs update its steps.
            return [...updated.values()]
        })
    }

    async createTask(projectId: string, input: Partial<IXpertProjectTask>) {
        const { parentTaskId, ...fields } = input
        assertOrdinaryTaskInput(fields)
        await this.validateTaskMode(projectId, input.status)
        const project = await this.projectRepository.findOne({
            where: { id: projectId, ...this.taskScope() },
            relations: ['xperts']
        })
        if (!project) throw new NotFoundException('Xpert project not found')
        const assigneeXpertId = await this.resolveAssigneeXpertId(project, input.assigneeXpertId)
        const [task] = await this.saveAll({
            ...fields,
            ...(parentTaskId !== undefined ? { parentTaskId } : {}),
            projectId,
            assigneeXpertId,
            name: input.name?.trim() || input.title?.trim() || 'Untitled task',
            title: input.title ?? input.name,
            status: input.status ?? 'todo',
            priority: input.priority ?? 'medium',
            steps: input.steps ?? []
        } as IXpertProjectTask)
        return task
    }

    async updateTask(projectId: string, taskId: string, input: Partial<IXpertProjectTask>) {
        await this.validateTaskMode(projectId, input.status)
        const project = await this.projectRepository.findOne({
            where: { id: projectId, ...this.taskScope() },
            relations: ['xperts']
        })
        if (!project) throw new NotFoundException('Xpert project not found')
        const nextInput = { ...input } as Partial<IXpertProjectTask>
        assertOrdinaryTaskInput(input)
        if (Object.prototype.hasOwnProperty.call(input, 'assigneeXpertId'))
            nextInput.assigneeXpertId = await this.resolveAssigneeXpertId(project, input.assigneeXpertId)
        return this.repository.manager.transaction(async (manager) => {
            await this.lockProject(manager, projectId)
            const repository = manager.getRepository(XpertProjectTask)
            const task = await repository.findOneBy({ id: taskId, projectId, ...this.taskScope() })
            if (!task) throw new NotFoundException('Project task not found')
            assertOrdinaryTask(task)
            await this.assertBusinessStatus(manager, task.id, input.status)
            Object.assign(task, nextInput, { projectId })
            return repository.save(task)
        })
    }

    private async assertBusinessStatus(manager: EntityManager, taskId: string, status?: IXpertProjectTask['status']) {
        if (!status || !['done', 'completed'].includes(status)) return
        const current = await manager.getRepository(XpertProjectTask).findOneBy({ id: taskId, ...this.taskScope() })
        // A review result and a coordinated delivery complete through their owning workflows.
        // The caller holds the project lock, including when completed steps imply task completion.
        if (
            current?.fileDelivery ||
            current?.reviewSubject ||
            (current?.kind === 'summary' &&
                (await manager.getRepository(XpertProjectTaskExecution).existsBy({
                    ...this.taskScope(),
                    projectId: current.projectId,
                    purpose: JsonContains({ type: 'implementation', coordination: { taskId } })
                })))
        )
            throw projectTaskRuntimeError('DecisionRequired')
        if (
            await manager
                .getRepository(XpertProjectTaskExecution)
                .existsBy({ taskId, ...this.taskScope(), invocationId: Not(IsNull()) })
        )
            throw projectTaskRuntimeError('DecisionRequired')
    }

    private async resolveAssigneeXpertId(project: XpertProject, requestedId?: string): Promise<string | undefined> {
        const normalizedId = typeof requestedId === 'string' ? requestedId.trim() : ''
        if (!normalizedId) return undefined
        const xpert = await this.xpertBindings.resolveCurrentById(normalizedId, this.taskScope())
        if (!xpert || !this.xpertBindings.contains(project, xpert)) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectTaskXpertNotMember', {
                    defaultValue: 'The task execution Xpert must be a member of this Project'
                })
            )
        }
        return xpert.id
    }

    private async validateTaskMode(projectId: string, status?: IXpertProjectTask['status']) {
        if (!status) return
        const project = await this.projectRepository.findOne({ where: { id: projectId } })
        if (!project) throw new NotFoundException('Xpert project not found')
        if (
            project.settings?.managementMode !== 'advanced' &&
            !['todo', 'in_progress', 'review', 'paused', 'done', 'blocked', 'cancelled'].includes(status)
        ) {
            throw new BadRequestException('Simple projects use the fixed task lanes')
        }
    }

    async observeExecutions(projectId: string, executions: IXpertProjectTaskExecution[]) {
        return observeProjectTaskInvocations(
            this.repository.manager,
            {
                projectId,
                tenantId: RequestContext.currentTenantId(),
                organizationId: RequestContext.getOrganizationId()
            },
            executions
        )
    }

    async listTaskRelations(projectId: string, taskId: string) {
        const task = await this.repository.findOne({ where: { id: taskId, projectId } })
        if (!task) throw new NotFoundException('Project task not found')
        const [conversations, executions] = await Promise.all([
            this.conversationLinkRepository.find({
                where: { projectId, taskId },
                relations: ['conversation'],
                order: { createdAt: OrderTypeEnum.ASC }
            }),
            this.executionRepository.find({ where: { projectId, taskId }, order: { createdAt: OrderTypeEnum.DESC } })
        ])
        return {
            conversations: conversations.map((link) => ({
                ...link,
                conversation: link.conversation
                    ? {
                          id: link.conversation.id,
                          threadId: link.conversation.threadId,
                          title: link.conversation.title,
                          status: link.conversation.status,
                          xpertId: link.conversation.xpertId
                      }
                    : undefined
            })),
            executions: (await this.observeExecutions(projectId, executions)).map((item) =>
                projectTaskExecutionForReader(item, task.controlKind)
            )
        }
    }

    async linkConversation(
        projectId: string,
        taskId: string,
        input: Pick<IXpertProjectTaskConversation, 'conversationId' | 'relationType'> &
            Partial<IXpertProjectTaskConversation>
    ) {
        const task = await this.repository.findOne({ where: { id: taskId, projectId } })
        if (!task) throw new NotFoundException('Project task not found')
        const conversation = await this.conversationRepository.findOne({ where: { id: input.conversationId } })
        if (!conversation || conversation.projectId !== projectId) {
            throw new NotFoundException('Project conversation not found')
        }
        const existing = await this.conversationLinkRepository.findOne({
            where: { projectId, taskId, conversationId: input.conversationId, relationType: input.relationType }
        })
        if (existing) return existing
        return this.conversationLinkRepository.save(
            this.conversationLinkRepository.create({
                projectId,
                taskId,
                conversationId: input.conversationId,
                relationType: input.relationType,
                isPrimary: input.isPrimary ?? false,
                sourceMessageId: input.sourceMessageId,
                sourceExecutionId: input.sourceExecutionId,
                tenantId: task.tenantId,
                organizationId: task.organizationId,
                createdById: RequestContext.currentUserId()
            })
        )
    }

    async createExecution(projectId: string, taskId: string, input: Partial<IXpertProjectTaskExecution>) {
        assertNativeExecutionInput(input)
        return this.repository.manager.transaction(async (manager) => {
            const scope = {
                tenantId: RequestContext.currentTenantId(),
                organizationId: RequestContext.getOrganizationId()
            }
            const project = await manager.getRepository(XpertProject).findOne({
                where: { id: projectId, ...scope },
                lock: { mode: 'pessimistic_write' }
            })
            if (!project) throw new NotFoundException('Xpert project not found')
            const task = await manager
                .getRepository(XpertProjectTask)
                .findOne({ where: { id: taskId, projectId, ...scope } })
            if (!task) throw new NotFoundException('Project task not found')
            assertOrdinaryTask(task)
            const executions = manager.getRepository(XpertProjectTaskExecution)
            if (!input.status || ['queued', 'running'].includes(input.status)) {
                const external = await executions.find({ where: { projectId, ...scope, invocationId: Not(IsNull()) } })
                const observed = await observeProjectTaskInvocations(manager, { projectId, ...scope }, external)
                if (observed.some((attempt) => !isAgentInvocationTerminal(attempt.invocationStatus)))
                    throw projectTaskRuntimeError('Busy')
            }
            if (input.conversationId) {
                const conversation = await manager
                    .getRepository(ChatConversation)
                    .findOne({ where: { id: input.conversationId, ...scope } })
                if (!conversation || conversation.projectId !== projectId)
                    throw new NotFoundException('Project conversation not found')
            }
            if (input.status === 'queued' && input.threadId && input.xpertId) {
                const queued = await executions.findOne({
                    where: {
                        projectId,
                        taskId,
                        threadId: input.threadId,
                        xpertId: input.xpertId,
                        status: 'queued',
                        invocationId: IsNull()
                    },
                    order: { createdAt: OrderTypeEnum.ASC }
                })
                if (queued) return queued
            }
            const latest = await executions.findOne({ where: { projectId, taskId }, order: { attempt: 'DESC' } })
            return executions.save(
                executions.create({
                    ...input,
                    projectId,
                    taskId,
                    attempt: (latest?.attempt ?? 0) + 1,
                    status: input.status ?? 'queued',
                    tenantId: task.tenantId,
                    organizationId: task.organizationId,
                    createdById: RequestContext.currentUserId()
                })
            )
        })
    }

    async updateExecution(
        projectId: string,
        taskId: string,
        executionId: string,
        input: Partial<IXpertProjectTaskExecution>
    ) {
        assertNativeExecutionInput(input)
        const execution = await this.executionRepository.findOne({ where: { id: executionId, projectId, taskId } })
        if (!execution) throw new NotFoundException('Project task execution not found')
        if (execution.invocationId) throw projectTaskRuntimeError('Owned')
        const task = await this.repository.findOneByOrFail({ id: taskId, projectId })
        assertOrdinaryTask(task)
        Object.assign(execution, input, { projectId, taskId })
        if (input.status && ['succeeded', 'failed', 'cancelled'].includes(input.status))
            execution.completedAt ??= new Date()
        if (input.status === 'running') execution.startedAt ??= new Date()
        return this.executionRepository.save(execution)
    }

    async claimExecution(projectId: string, input: { threadId?: string; xpertId?: string; agentExecutionId: string }) {
        if (!input.threadId || !input.xpertId) return null
        const execution = await this.executionRepository.findOne({
            where: {
                projectId,
                threadId: input.threadId,
                xpertId: input.xpertId,
                status: 'queued',
                invocationId: IsNull()
            },
            order: { createdAt: OrderTypeEnum.ASC }
        })
        if (!execution) return null
        const task = await this.repository.findOneByOrFail({ id: execution.taskId, projectId })
        if (task.providerKey || task.pipelineInstanceId || (task.controlKind && task.controlKind !== 'ordinary'))
            return null
        execution.agentExecutionId = input.agentExecutionId
        execution.status = 'running'
        execution.startedAt ??= new Date()
        return this.executionRepository.save(execution)
    }

    async reorder(projectId: string, items: Array<{ id: string; order: number; column?: string }>) {
        if (!items.length) return []
        return this.repository.manager.transaction(async (manager) => {
            const repository = manager.getRepository(XpertProjectTask)
            const tasks = await repository.find({ where: { projectId, id: In(items.map((item) => item.id)) } })
            const taskById = new Map(tasks.map((task) => [task.id, task]))
            if (tasks.length !== items.length) throw new NotFoundException('One or more project tasks were not found')
            for (const item of items) {
                const task = taskById.get(item.id)
                if (!task) continue
                assertOrdinaryTask(task)
                task.order = item.order
                if (item.column !== undefined) task.column = item.column
            }
            return repository.save(tasks)
        })
    }

    async batchUpdate(
        projectId: string,
        input: {
            ids: string[]
            status?: IXpertProjectTask['status']
            assigneeId?: string
            assigneeXpertId?: string
            priority?: IXpertProjectTask['priority']
        }
    ) {
        await this.validateTaskMode(projectId, input.status)
        return this.repository.manager.transaction(async (manager) => {
            await this.lockProject(manager, projectId)
            const repository = manager.getRepository(XpertProjectTask)
            const tasks = await repository.find({ where: { projectId, ...this.taskScope(), id: In(input.ids) } })
            if (tasks.length !== input.ids.length)
                throw new NotFoundException('One or more project tasks were not found')
            let assigneeXpertId: string | undefined
            if (input.assigneeXpertId !== undefined) {
                const project = await this.projectRepository.findOne({
                    where: { id: projectId, ...this.taskScope() },
                    relations: ['xperts']
                })
                if (!project) throw new NotFoundException('Xpert project not found')
                assigneeXpertId = await this.resolveAssigneeXpertId(project, input.assigneeXpertId)
            }
            for (const task of tasks) {
                await this.assertBusinessStatus(manager, task.id, input.status)
                assertOrdinaryTask(task)
                Object.assign(task, {
                    ...(input.status !== undefined ? { status: input.status } : {}),
                    ...(input.assigneeId !== undefined ? { assigneeId: input.assigneeId } : {}),
                    ...(input.assigneeXpertId !== undefined ? { assigneeXpertId } : {}),
                    ...(input.priority !== undefined ? { priority: input.priority } : {})
                })
            }
            return repository.save(tasks)
        })
    }
}
