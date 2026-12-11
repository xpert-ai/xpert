import type { ProjectTaskFileDelivery } from '@xpert-ai/contracts'
import { Command } from '@nestjs/cqrs'
import type { ProjectPipelineAssistantContext } from '@xpert-ai/plugin-sdk'

/** Reuse an operation's ordinary summary task during preparation; requires trusted executor scope and Project edit access. */
export class EnsureProjectPipelineTaskCommand extends Command<{ taskId: string }> {
    constructor(
        readonly context: ProjectPipelineAssistantContext,
        readonly title: string,
        readonly requirements: string[],
        readonly fileDelivery?: ProjectTaskFileDelivery,
        readonly description?: string
    ) {
        super()
    }
}
