import { AuthorizationService } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { authorizeTaskRuntimeRead } from '../services/project-task-read-access'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import type { TaskResultRead } from './project-task-result-page'
import { createHash } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { projectTaskSpecificationSchema, type AgentDeliveryRecovery } from '@xpert-ai/contracts'
import { Repository } from 'typeorm'
import { z } from 'zod/v3'
import { AgentInvocationFactoryService } from '../../agent-invocation/invocation-factory.service'
import { AgentInvocationEntity } from '../../agent-invocation/invocation.entity'
import { invocationCanRelease } from '../../agent-invocation/invocation-control-evidence'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectAccessService } from '../services/project-access.service'
import { projectTaskInvocationView, runtimeToolId } from './project-task-invocation-view'
import { projectTaskExecutionForReader } from './project-task-execution-identity'
import { ProjectTaskRuntimeContextService } from './project-task-runtime-context.service'
import { projectTaskRuntimeError } from './project-task-runtime.errors'
import { createProjectTaskSpecificationSnapshot } from './project-task-specification'
import { reviewReport } from './project-task-evidence'
import { diagnoseReviewReport } from './project-task-review-report-diagnostic'
import { AgentRuntimeDelivery, AgentRuntimeInbox } from '../../handoff/runtime-messaging/runtime-message.entity'
import { CommandBus } from '@nestjs/cqrs'
import { ControlProjectTaskExecutionCommand } from '../commands/control-project-task-execution.command'
import { taskDecisionOptions } from './project-task-decision-reference'
import { ProjectTaskResultUnavailable } from './project-task-result-unavailable'

@Injectable()
export class ProjectTaskRuntimeReadService {
    constructor(
        @InjectRepository(XpertProjectTask) private readonly tasks: Repository<XpertProjectTask>,
        private readonly access: XpertProjectAccessService,
        private readonly context: ProjectTaskRuntimeContextService,
        private readonly factory: AgentInvocationFactoryService,
        private readonly commandBus: CommandBus,
        private readonly authorization: AuthorizationService
    ) {}

    async get(
        projectId: string,
        taskId: string,
        observe = true,
        selection?: { executionId?: string; includeDecisions?: boolean }
    ) {
        if (!z.string().uuid().safeParse(taskId).success) throw projectTaskRuntimeError('Invalid')
        const actor = this.context.actor()
        const { canObserve } = await authorizeTaskRuntimeRead(this.access, projectId, actor, this.authorization)
        observe = observe && canObserve
        const task = await this.tasks.findOne({
            where: { id: taskId, projectId, tenantId: actor.tenantId, organizationId: actor.organizationId },
            relations: selection ? ['steps'] : ['steps', 'executions']
        })
        if (!task) throw projectTaskRuntimeError('NotFound')
        if (selection) {
            task.executions = selection.executionId
                ? await this.tasks.manager.find(XpertProjectTaskExecution, {
                      where: {
                          id: selection.executionId,
                          taskId,
                          projectId,
                          tenantId: actor.tenantId,
                          organizationId: actor.organizationId
                      },
                      loadEagerRelations: false
                  })
                : []
            if (selection.executionId && !task.executions.length) throw projectTaskRuntimeError('NotFound')
        }
        const specification = projectTaskSpecificationSchema.safeParse({
            version: 1,
            title: task.title || task.name,
            description: task.description ?? undefined,
            requirements: task.requirements ?? [],
            steps: task.steps.map(({ stepIndex, description }) => ({ stepIndex, description }))
        })
        const principal = RequestContext.currentApiPrincipal()
        const audience = principal?.resourceScope
        const executions = []
        for (const execution of [...(task.executions ?? [])].sort((a, b) => b.attempt - a.attempt)) {
            if (!execution.invocationId) {
                executions.push(projectTaskExecutionForReader(execution, task.controlKind))
                continue
            }
            const record = await this.tasks.manager.getRepository(AgentInvocationEntity).findOneBy({
                id: execution.invocationId,
                tenantId: actor.tenantId,
                organizationId: actor.organizationId,
                ownerId: actor.userId
            })
            if (!record) {
                executions.push({
                    ...projectTaskInvocationView(execution),
                    observation:
                        execution.createdById !== actor.userId
                            ? 'restricted'
                            : execution.dispatchState === 'pending'
                              ? 'pending'
                              : 'unknown'
                })
                continue
            }
            const reference = record.invocation.request.dispatch?.projectTask
            if (
                reference?.projectId !== projectId ||
                reference.projectTaskId !== taskId ||
                reference.taskExecutionId !== execution.id
            )
                throw projectTaskRuntimeError('Invalid')
            const saved = record.invocation
            const scope = saved.scope
            if (
                record.id !== execution.invocationId ||
                saved.id !== record.id ||
                execution.taskId !== taskId ||
                execution.projectId !== projectId ||
                scope.projectId !== projectId ||
                scope.tenantId !== actor.tenantId ||
                scope.organizationId !== actor.organizationId ||
                scope.userId !== actor.userId
            )
                throw projectTaskRuntimeError('Invalid')
            // A project reader can see the attempt outcome. A different Assistant's
            // invocation, prompt and tools remain private even when it has settled.
            if (
                (audience?.kind === 'assistant' &&
                    (!scope.callerXpertId || scope.callerXpertId !== audience.xpertId)) ||
                (principal?.principalType === 'client_secret' && !audience)
            ) {
                const settled = invocationCanRelease(saved)
                executions.push({
                    id: execution.id,
                    taskId,
                    projectId,
                    attempt: execution.attempt,
                    status: settled ? saved.status : execution.status,
                    observation: 'restricted' as const,
                    invocationStatus: saved.status,
                    executionSettled: settled,
                    observedAt: saved.updatedAt,
                    invocationId: undefined,
                    threadId: undefined
                })
                continue
            }
            const invocation =
                observe && !invocationCanRelease(saved)
                    ? await this.factory.createCapturedApi(saved.scope).inspect(record.id)
                    : record.invocation
            const where = {
                invocationId: invocation.id,
                tenantId: actor.tenantId,
                organizationId: actor.organizationId,
                ownerId: actor.userId
            }
            const [delivery, consumption] = await Promise.all([
                this.tasks.manager
                    .getRepository(AgentRuntimeDelivery)
                    .find({ where, select: ['state', 'lastError', 'updatedAt'] }),
                this.tasks.manager
                    .getRepository(AgentRuntimeInbox)
                    .find({ where, select: ['state', 'lastError', 'updatedAt'] })
            ])
            executions.push({
                ...projectTaskInvocationView(execution, invocation),
                invocationStatus: invocation.status,
                executionSettled: invocationCanRelease(invocation),
                controlEvidence: invocation.controlEvidence,
                invocationRevision: invocation.revision,
                runtimeProvider: invocation.request.target.provider,
                runtimeToolId: runtimeToolId(invocation.handle),
                executionBudget: invocation.handle?.runner?.executionBudget && {
                    maxDurationSeconds: invocation.handle.runner.executionBudget.maxDurationSeconds,
                    deadline: invocation.handle.runner.executionBudget.deadline
                },
                reviewReport: reviewReport(execution.purpose, invocation.result?.text),
                reviewReportDiagnostic:
                    invocation.status === 'succeeded' && execution.purpose?.type === 'review'
                        ? diagnoseReviewReport(execution.purpose, invocation.result?.text)
                        : null,
                requestedDelivery: invocation.request.input.delivery,
                delivery,
                consumption,
                evidence: [
                    { type: 'invocation_result' as const, invocationId: invocation.id, revision: invocation.revision },
                    ...(invocation.result?.artifacts ?? []).flatMap((artifact) =>
                        artifact.versionId
                            ? [{ type: 'artifact' as const, artifactId: artifact.id, versionId: artifact.versionId }]
                            : []
                    )
                ],
                progress: invocation.progress,
                result: invocation.result
                    ? {
                          text: invocation.result.text,
                          textTruncated: invocation.result.textTruncated,
                          report: invocation.result.report,
                          deliveryHistory: invocation.result.deliveryHistory,
                          data: invocation.result.data,
                          items: invocation.result.items,
                          artifacts: invocation.result.artifacts,
                          export: invocation.result.export
                      }
                    : undefined,
                interaction: invocation.interaction,
                error: invocation.error,
                observedAt: invocation.updatedAt,
                // No timestamp is fabricated from admission or process receipt creation.
                runtimeStartedAt: invocation.progress?.startedAt ?? null
            })
        }
        // Hierarchy navigation does not inspect child invocations or establish acceptance.
        const children = selection
            ? []
            : await this.tasks.find({
                  where: {
                      projectId,
                      tenantId: actor.tenantId,
                      organizationId: actor.organizationId,
                      parentTaskId: task.id
                  },
                  select: ['id', 'name', 'title', 'kind', 'status', 'revision', 'reviewSubject'],
                  order: { createdAt: 'ASC', id: 'ASC' },
                  loadEagerRelations: false
              })
        // A coordinated implementation's reviews are siblings; standalone reviews are its children.
        const related =
            !selection && (task.kind ?? 'task') === 'task' && !task.reviewSubject
                ? task.parentTaskId
                    ? await this.tasks.find({
                          where: {
                              projectId,
                              tenantId: actor.tenantId,
                              organizationId: actor.organizationId,
                              parentTaskId: task.parentTaskId
                          },
                          select: ['id', 'name', 'title', 'kind', 'status', 'revision', 'reviewSubject'],
                          order: { createdAt: 'ASC', id: 'ASC' },
                          loadEagerRelations: false
                      })
                    : children
                : []
        return {
            ...task,
            decisionOptions:
                !selection || selection.includeDecisions
                    ? await taskDecisionOptions(this.tasks.manager, actor, task)
                    : [],
            childTasks: children.map((child) => ({
                id: child.id,
                title: child.title || child.name,
                kind: child.kind,
                status: child.status,
                revision: child.revision
            })),
            reviewTasks: related
                .filter((child) => child.reviewSubject?.implementationTaskId === task.id)
                .map((child) => ({
                    id: child.id,
                    title: child.title || child.name,
                    kind: child.kind,
                    status: child.status,
                    revision: child.revision,
                    reviewSubject: child.reviewSubject
                })),
            specificationSnapshot: specification.success
                ? createProjectTaskSpecificationSnapshot(specification.data)
                : null,
            executions
        }
    }

    async readResult(projectId: string, input: TaskResultRead) {
        // Paging must not refresh the runner and invalidate the very revision being read.
        // Delegation prompts are immutable for an execution; live progress cannot invalidate them.
        const detail = await this.get(projectId, input.taskId, false, { executionId: input.executionId })
        const attempt = detail.executions.find((execution) => execution.id === input.executionId)
        if (!attempt) throw projectTaskRuntimeError('NotFound')
        if ('observation' in attempt && attempt.observation === 'restricted') throw projectTaskRuntimeError('NotFound')
        if (!attempt.invocationId) throw projectTaskRuntimeError('NoInvocation')
        if (!('invocationRevision' in attempt)) throw projectTaskRuntimeError('NotFound')
        if (input.source !== 'prompt') {
            // An authorized failed or unfinished invocation can exist without a report.
            // Guessing newer revisions cannot produce one; retain absence as distinct from 404.
            if (!('result' in attempt) || !attempt.result)
                throw new ProjectTaskResultUnavailable(
                    {
                        projectId,
                        taskId: input.taskId,
                        executionId: attempt.id,
                        invocationId: attempt.invocationId,
                        invocationRevision: attempt.invocationRevision,
                        invocationStatus: attempt.invocationStatus,
                        error: attempt.error
                    },
                    attempt.conversationId,
                    attempt.threadId
                )
            if (attempt.invocationRevision !== input.expectedRevision)
                throw projectTaskRuntimeError('ResultRevisionChanged')
        }
        let text: string
        if (input.source === 'prompt') {
            const actor = this.context.actor()
            const record = await this.tasks.manager.getRepository(AgentInvocationEntity).findOneBy({
                id: attempt.invocationId,
                tenantId: actor.tenantId,
                organizationId: actor.organizationId,
                ownerId: actor.userId
            })
            const reference = record?.invocation.request.dispatch?.projectTask
            if (
                reference?.projectId !== projectId ||
                reference.projectTaskId !== input.taskId ||
                reference.taskExecutionId !== input.executionId
            )
                throw projectTaskRuntimeError('NotFound')
            const parsed = z.object({ prompt: z.string() }).safeParse(record.invocation.request.input)
            if (!parsed.success) throw projectTaskRuntimeError('NotFound')
            text = parsed.data.prompt
        } else {
            if (!('result' in attempt) || !attempt.result) throw projectTaskRuntimeError('ResultUnavailable')
            text = attempt.result.text ?? ''
        }
        if (input.offset > text.length) throw projectTaskRuntimeError('Invalid')
        const end = Math.min(text.length, input.offset + input.limit)
        return {
            taskId: input.taskId,
            executionId: input.executionId,
            invocationRevision: attempt.invocationRevision,
            source: input.source ?? 'report',
            offset: input.offset,
            nextOffset: end < text.length ? end : null,
            totalCharacters: text.length,
            sha256: createHash('sha256').update(text).digest('hex'),
            sourceTruncated:
                input.source === 'prompt' ? false : (('result' in attempt && attempt.result?.textTruncated) ?? false),
            text: text.slice(input.offset, end)
        }
    }

    async recoverDelivery(projectId: string, taskId: string, executionId: string, input: AgentDeliveryRecovery) {
        await this.access.assertCanEdit(projectId)
        const detail = await this.get(projectId, taskId)
        // A completed review may still need its report/artifacts exported. Recovery
        // changes delivery only; the invocation API retains authorization and CAS checks.
        if (detail.status === 'cancelled') throw projectTaskRuntimeError('Invalid')
        const attempt = detail.executions.find((item) => item.id === executionId)
        if (!attempt?.invocationId) throw projectTaskRuntimeError('NotFound')
        const actor = this.context.actor()
        const record = await this.tasks.manager.getRepository(AgentInvocationEntity).findOneBy({
            id: attempt.invocationId,
            tenantId: actor.tenantId,
            organizationId: actor.organizationId,
            ownerId: actor.userId
        })
        if (!record) throw projectTaskRuntimeError('Scope')
        const api = this.factory.createCapturedApi(record.invocation.scope)
        if (!api.recoverDelivery) throw projectTaskRuntimeError('Invalid')
        const invocation = await api.recoverDelivery(record.id, input)
        return {
            invocationId: invocation.id,
            revision: invocation.revision,
            status: invocation.status,
            result: invocation.result
        }
    }

    async control(projectId: string, taskId: string, executionId: string, action: 'cancel' | 'request-check') {
        // Compatibility for existing Workbench action keys; authorization lives in the Command.
        return this.commandBus.execute(
            new ControlProjectTaskExecutionCommand(
                projectId,
                taskId,
                executionId,
                action === 'cancel' ? 'cancel' : 'retry-result-delivery'
            )
        )
    }
}
