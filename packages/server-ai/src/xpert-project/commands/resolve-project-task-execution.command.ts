import { Command } from '@nestjs/cqrs'
import type { ProjectTaskExecutionTarget } from '@xpert-ai/contracts'
import type { ProjectTaskContext } from '@xpert-ai/plugin-sdk'

export type ProjectTaskExecutionSelector =
    /** Resolve a persisted attempt within the authorized Project. */
    | { kind: 'task_execution'; taskExecutionId: string }
    /** Resolve the unique Project attempt linked to an owned runtime invocation. */
    | { kind: 'invocation'; invocationId: string }

/** Resolve an exact execution reference under current Project read authorization; grants no execution control. */
export class ResolveProjectTaskExecutionCommand extends Command<ProjectTaskExecutionTarget> {
    constructor(
        readonly context: ProjectTaskContext,
        readonly selector: ProjectTaskExecutionSelector
    ) {
        super()
    }
}
