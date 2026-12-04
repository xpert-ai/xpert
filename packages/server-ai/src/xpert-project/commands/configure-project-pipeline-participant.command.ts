import { Command } from '@nestjs/cqrs'
import type { ProjectPipelineParticipantUpdate } from '@xpert-ai/contracts'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'

/**
 * Configure a current responsibility from a management surface with trusted actor/Project scope and parsed input.
 * Domain eligibility still applies; this operation does not dispatch work or grant approval.
 */
export class ConfigureProjectPipelineParticipantCommand extends Command<{ accepted: true }> {
    constructor(
        readonly context: ProjectPipelineContext,
        readonly input: ProjectPipelineParticipantUpdate
    ) {
        super()
    }
}
