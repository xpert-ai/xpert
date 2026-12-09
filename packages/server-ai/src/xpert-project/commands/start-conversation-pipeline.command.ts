import { Command } from '@nestjs/cqrs'
import type { ProjectPipelineStart, ProjectPipelineStartReceipt } from '@xpert-ai/contracts'
import type { ProjectPipelineContext, RuntimeIdentityScope } from '@xpert-ai/plugin-sdk'
import type { ConversationTurn } from '../../chat-conversation/conversation-turn'

/** Starts a pipeline with a host-owned invocation origin and current Project command authority. */
export class StartConversationPipelineCommand extends Command<ProjectPipelineStartReceipt> {
    constructor(
        readonly context: ProjectPipelineContext,
        readonly request: ProjectPipelineStart,
        readonly scope: RuntimeIdentityScope,
        readonly turn: ConversationTurn
    ) {
        super()
    }
}
