import { Query } from '@nestjs/cqrs'
import type { WorkbenchNavigationOpenPayload } from '@xpert-ai/contracts'

/** Resolve a canonical attempt destination after authorizing its Project and exact conversation association. */
export class ReadConversationAttemptTargetQuery extends Query<WorkbenchNavigationOpenPayload> {
    constructor(
        readonly projectId: string,
        readonly conversationId: string,
        readonly assistantId: string,
        readonly attemptId: string
    ) {
        super()
    }
}
