import { Query } from '@nestjs/cqrs'
import type { TreePage } from '../../chat-conversation/project-tree/schema'

/** Read task associations or attempts within an independently authorized Project conversation. */
export class ReadConversationTasksQuery extends Query<TreePage> {
    constructor(
        readonly projectId: string,
        readonly conversationId: string,
        readonly assistantId: string,
        readonly cursor: string | undefined,
        readonly limit: number,
        readonly taskId?: string
    ) {
        super()
    }
}
