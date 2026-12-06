import { Command } from '@nestjs/cqrs'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import type { ProjectPipelineStart, ProjectPipelineStartReceipt } from '@xpert-ai/contracts'

/** Materialize or reconcile an authorized domain subject; retries retain its current run and round. */
export class EnsureProjectDeliveryCommand extends Command<ProjectPipelineStartReceipt> {
    constructor(
        readonly context: ProjectPipelineContext,
        readonly input: ProjectPipelineStart
    ) {
        super()
    }
}
