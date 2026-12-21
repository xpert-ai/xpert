import { capabilityMethodFor } from '../../shared/runtime/capability-method'
import { Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { ProjectTasksRuntimeCapability, type ProjectTasksApi, type ProjectTaskContext } from '@xpert-ai/plugin-sdk'
import type { ProjectTaskGraphChange } from '@xpert-ai/contracts'
import { RuntimeCapabilityProvider } from '../../shared/runtime/runtime-capability-provider.decorator'
import { ReadProjectTaskAcceptanceCommand } from '../commands/read-project-task-acceptance.command'
import { ReadProjectTaskCandidateCommand } from '../commands/read-project-task-candidate.command'
import { ProjectTaskGraphService } from '../services/project-task-graph.service'
import { ResolveProjectTaskExecutionCommand } from '../commands/index'

const CapabilityMethod = capabilityMethodFor(ProjectTasksRuntimeCapability)

@Injectable()
@RuntimeCapabilityProvider(ProjectTasksRuntimeCapability)
export class ProjectTasksRuntimeService implements ProjectTasksApi {
    constructor(
        private readonly tasks: ProjectTaskGraphService,
        private readonly commands: CommandBus
    ) {}

    readCandidate(context: ProjectTaskContext, taskId: string) {
        return this.commands.execute(new ReadProjectTaskCandidateCommand(context, taskId))
    }

    @CapabilityMethod({ access: 'read' })
    readAcceptance(context: ProjectTaskContext, taskId: string) {
        return this.commands.execute(new ReadProjectTaskAcceptanceCommand(context, taskId))
    }
    @CapabilityMethod({ access: 'read' })
    graph(context: ProjectTaskContext) {
        return this.tasks.graph(context)
    }
    @CapabilityMethod({ access: 'write' })
    refresh(context: ProjectTaskContext) {
        return this.tasks.refresh(context)
    }
    @CapabilityMethod({ access: 'write' })
    change(context: ProjectTaskContext, input: ProjectTaskGraphChange) {
        return this.tasks.change(context, input)
    }
    @CapabilityMethod({ access: 'read' })
    resolveExecution(context: ProjectTaskContext, taskExecutionId: string) {
        return this.commands.execute(
            new ResolveProjectTaskExecutionCommand(context, { kind: 'task_execution', taskExecutionId })
        )
    }
}
