import { Command } from '@nestjs/cqrs'
import type { ProjectTaskAcceptanceReceipt, ProjectTaskContext } from '@xpert-ai/plugin-sdk'

/** Read current acceptance, or a recorded acceptance decision for historical results, under Project access. */
export class ReadProjectTaskAcceptanceCommand extends Command<ProjectTaskAcceptanceReceipt | null> {
    constructor(
        readonly context: ProjectTaskContext,
        readonly taskId: string,
        readonly decisionId?: string
    ) {
        super()
    }
}
