import { Query } from '@nestjs/cqrs'
import type { TreePage, TreeParameters } from '../project-tree/schema'

/** Read a bounded child page after revalidating the current Assistant, Project and conversation. */
export class ReadConversationTreeQuery extends Query<TreePage> {
    constructor(
        readonly assistantId: string,
        readonly input: TreeParameters,
        readonly cursor: string | undefined,
        readonly limit: number
    ) {
        super()
    }
}
