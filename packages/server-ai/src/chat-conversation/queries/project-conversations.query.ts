import { Query } from '@nestjs/cqrs'
import type { TChatConversationStatus } from '@xpert-ai/contracts'
import type { creatorSummary } from '../../shared/creator-summary'

export interface ProjectConversationItem {
    id: string
    title: string | null
    threadId: string | null
    status: TChatConversationStatus | null
    updatedAt: Date
    creator: ReturnType<typeof creatorSummary>
    assistantName: string | null
}

/** Read a page of ordinary Project conversations from an authorized Assistant View. */
export class ReadProjectConversationsQuery extends Query<{ items: ProjectConversationItem[]; total: number }> {
    constructor(
        public readonly projectId: string,
        public readonly assistantId: string,
        public readonly skip: number,
        public readonly take: number
    ) {
        super()
    }
}
