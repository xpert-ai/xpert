import { Command } from '@nestjs/cqrs'
import type { ConversationResourceCard } from '@xpert-ai/contracts'

/** Read a stage's accepted outputs and presentation cards; requires trusted conversation scope and current Project access. */
export class CollectProjectPipelineTaskCommand extends Command<{
    collected: boolean
    cards: ConversationResourceCard[]
} | null> {
    constructor(
        readonly projectId: string,
        readonly conversationId: string,
        readonly taskId: string
    ) {
        super()
    }
}
