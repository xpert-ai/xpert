import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Repository } from 'typeorm'
import { z } from 'zod/v3'
import { AgentInvocationFactoryService } from '../../../agent-invocation/invocation-factory.service'
import { AgentInvocationEntity } from '../../../agent-invocation/invocation.entity'
import { RequestRuntimeResultCheckCommand } from '../../../handoff/runtime-messaging/runtime-result-check.handler'
import { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'
import { ProjectTaskRuntimeContextService } from '../../runtime/project-task-runtime-context.service'
import { projectTaskRuntimeError } from '../../runtime/project-task-runtime.errors'
import { XpertProjectAccessService } from '../../services/project-access.service'
import {
    ControlProjectTaskExecutionCommand,
    ProjectTaskExecutionControlReceipt
} from '../control-project-task-execution.command'
import { ResolveProjectTaskExecutionCommand } from '../resolve-project-task-execution.command'

@CommandHandler(ControlProjectTaskExecutionCommand)
export class ControlProjectTaskExecutionHandler implements ICommandHandler<ControlProjectTaskExecutionCommand> {
    constructor(
        @InjectRepository(XpertProjectTaskExecution) private readonly attempts: Repository<XpertProjectTaskExecution>,
        private readonly access: XpertProjectAccessService,
        private readonly context: ProjectTaskRuntimeContextService,
        private readonly factory: AgentInvocationFactoryService,
        private readonly commands: CommandBus
    ) {}

    async execute(command: ControlProjectTaskExecutionCommand): Promise<ProjectTaskExecutionControlReceipt> {
        const { projectId, taskId, executionId, action } = command
        await this.access.assertCanEdit(projectId)
        if (
            !z
                .object({
                    projectId: z.string().uuid(),
                    taskId: z.string().uuid(),
                    executionId: z.string().uuid(),
                    action: z.enum(['cancel', 'retry-result-delivery'])
                })
                .safeParse(command).success
        )
            throw projectTaskRuntimeError('Invalid')
        const actor = this.context.actor()
        // Resolve only the selected persisted link. Reading unrelated historical
        // providers must never be a prerequisite for controlling this execution.
        const target = await this.commands.execute(
            new ResolveProjectTaskExecutionCommand(
                { projectId, actor },
                { kind: 'task_execution', taskExecutionId: executionId }
            )
        )
        if (target.taskId !== taskId || !target.invocationId) throw projectTaskRuntimeError('NotFound')
        const record = await this.attempts.manager.findOneBy(AgentInvocationEntity, {
            id: target.invocationId,
            tenantId: actor.tenantId,
            organizationId: actor.organizationId ?? IsNull(),
            ownerId: actor.userId
        })
        if (!record) throw projectTaskRuntimeError('Scope')
        if (action === 'retry-result-delivery') {
            await this.commands.execute(
                new RequestRuntimeResultCheckCommand(record.id, {
                    tenantId: actor.tenantId,
                    organizationId: actor.organizationId,
                    ownerId: actor.userId
                })
            )
            return { action, invocationId: record.id, outcome: 'retry-requested' }
        }
        const invocation = await this.factory.createCapturedApi(record.invocation.scope).cancel(record.id)
        return {
            action,
            invocationId: invocation.id,
            status: invocation.status,
            controlEvidence: invocation.controlEvidence
        }
    }
}
