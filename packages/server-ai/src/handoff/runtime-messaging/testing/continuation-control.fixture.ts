import { TaskControlStore } from '@xpert-ai/server-core'
import type { DataSource } from 'typeorm'
import { ChatConversationThread } from '../../../chat-conversation/conversation-thread.entity'
import { ThreadRunControlService } from '../../../chat-conversation/thread-run-control.service'
import { testRegistry } from '../../../chat-conversation/testing/process-owner.fixture'
import { ExecutionControlStore } from '../../../execution-control/execution-control.store'

export function continuationControl(database: DataSource) {
    return new ThreadRunControlService(
        database.getRepository(ChatConversationThread),
        database,
        new ExecutionControlStore(database, new TaskControlStore(database)),
        undefined,
        testRegistry()
    )
}
