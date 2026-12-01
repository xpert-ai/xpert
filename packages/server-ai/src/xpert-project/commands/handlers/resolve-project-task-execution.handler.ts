// A readable Project alone does not authorize private invocation content. Persisted
// attempt links and runtime ownership must agree; resolving never starts or controls work.
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { t } from 'i18next'
import { IsNull, Repository } from 'typeorm'
import type { ProjectTaskExecutionTarget } from '@xpert-ai/contracts'
import { projectPipelineInvocationScopeSchema } from '@xpert-ai/plugin-sdk'
import { AgentInvocationEntity, AgentRuntimeBindingEntity } from '../../../agent-invocation/invocation.entity'
import { ChatConversation } from '../../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../../chat-conversation/conversation-thread.entity'
import { ChatMessage } from '../../../chat-message/chat-message.entity'
import { XpertAgentExecution } from '../../../xpert-agent-execution/agent-execution.entity'
import { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'
import { ProjectPipelineTaskLinkEntity } from '../../pipeline/persistence/pipeline.entity'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ResolveProjectTaskExecutionCommand } from '../resolve-project-task-execution.command'

@CommandHandler(ResolveProjectTaskExecutionCommand)
export class ResolveProjectTaskExecutionHandler implements ICommandHandler<ResolveProjectTaskExecutionCommand> {
    constructor(
        @InjectRepository(XpertProjectTaskExecution) private readonly attempts: Repository<XpertProjectTaskExecution>,
        private readonly access: ProjectAccessRuntimeService
    ) {}
    async execute({ context, selector }: ResolveProjectTaskExecutionCommand): Promise<ProjectTaskExecutionTarget> {
        const readable = await this.access.listReadable({ actor: context.actor, projectIds: [context.projectId] })
        if (!readable.length) throw new ForbiddenException(t('server-ai:Error.ProjectTaskAccessDenied'))
        const projectScope = {
            projectId: context.projectId,
            tenantId: context.actor.tenantId,
            organizationId: context.actor.organizationId ?? IsNull()
        }
        const attempt = await this.attempts.findOneBy({
            ...projectScope,
            ...(selector.kind === 'task_execution'
                ? { id: selector.taskExecutionId }
                : { invocationId: selector.invocationId })
        })
        if (!attempt) throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
        let executionId = attempt.agentExecutionId
        let invocationId: string | undefined
        let codingInvocationId: string | undefined
        if (attempt.invocationId) {
            const record = await this.attempts.manager.findOneBy(AgentInvocationEntity, {
                id: attempt.invocationId,
                tenantId: context.actor.tenantId,
                organizationId: context.actor.organizationId ?? IsNull(),
                ownerId: context.actor.userId
            })
            if (
                !record ||
                record.invocation.id !== attempt.invocationId ||
                record.invocation.scope.userId !== context.actor.userId ||
                record.invocation.scope.tenantId !== context.actor.tenantId ||
                record.invocation.scope.organizationId !== context.actor.organizationId ||
                record.invocation.scope.projectId !== context.projectId
            )
                throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
            if (record.invocation.scope.callerType === 'project_pipeline') {
                const parsed = projectPipelineInvocationScopeSchema.safeParse(record.invocation.scope)
                const source = parsed.success ? parsed.data : null
                if (
                    !source ||
                    source.pipelineOrigin.operationId !== attempt.sourceKey ||
                    record.invocation.request.callId !== attempt.sourceKey ||
                    !(await this.attempts.manager.existsBy(ProjectPipelineTaskLinkEntity, {
                        ...projectScope,
                        taskId: attempt.taskId,
                        nodeInstanceId: source.pipelineOrigin.nodeInstanceId
                    }))
                )
                    throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
                const binding = await this.attempts.manager.findOneBy(AgentRuntimeBindingEntity, {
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
            const task = record.invocation.request.dispatch?.projectTask
            if (
                task?.projectId !== context.projectId ||
                task.projectTaskId !== attempt.taskId ||
                task.taskExecutionId !== attempt.id ||
                record.invocation.scope.conversationId !== attempt.conversationId
            )
                throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
            executionId = record.invocation.scope.parentExecutionId
            invocationId = record.invocation.id
            if (record.invocation.activity?.presentation === 'coding') codingInvocationId = record.invocation.id
        }
        if (!attempt.conversationId || !executionId)
            throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
        const conversation = await this.attempts.manager.findOneBy(ChatConversation, {
            id: attempt.conversationId,
            ...projectScope
        })
        if (!conversation?.threadId || (!conversation.xpertId && !invocationId))
            throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
        const scope = { tenantId: context.actor.tenantId, organizationId: context.actor.organizationId ?? IsNull() }
        // Registered conversation branches are navigable; internal expert graph threads are not.
        const thread = attempt.threadId
            ? await this.attempts.manager.findOneBy(ChatConversationThread, { threadId: attempt.threadId, ...scope })
            : null
        if (thread && thread.conversationId !== conversation.id)
            throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
        let execution = await this.attempts.manager.findOneBy(XpertAgentExecution, {
            id: executionId,
            ...scope
        })
        const seen = new Set<string>()
        let belongs = false
        while (execution && !seen.has(execution.id)) {
            seen.add(execution.id)
            if (
                await this.attempts.manager.existsBy(ChatMessage, {
                    conversationId: conversation.id,
                    executionId: execution.id,
                    ...scope
                })
            ) {
                belongs = true
                break
            }
            execution = execution.parentId
                ? await this.attempts.manager.findOneBy(XpertAgentExecution, { id: execution.parentId, ...scope })
                : null
        }
        if (!belongs) {
            // The owned invocation and bidirectional Task link already authorize its
            // reference. An absent parent message must not block live CLI observation
            // or fabricate authorization to navigate the parent Assistant execution.
            if (invocationId)
                return {
                    kind: 'runtime_invocation',
                    projectId: context.projectId,
                    taskId: attempt.taskId,
                    taskExecutionId: attempt.id,
                    invocationId,
                    codingInvocationId
                }
            throw new NotFoundException(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
        }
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
