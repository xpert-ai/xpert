import { In, type Repository } from 'typeorm'
import { currentRunWriter, guardProducerWrite } from '../chat-conversation/thread-run-writer'
import { ChatMessage } from './chat-message.entity'

/** The proof and the message mutation share a transaction, including for partial updates. */
export function writeProducerMessages<T>(
    messages: Repository<ChatMessage>,
    executionId: string | undefined,
    threadId: string | undefined,
    write: (repository: Repository<ChatMessage>) => Promise<T>
): Promise<T> {
    const proof = currentRunWriter()
    if (!threadId && !executionId && !proof) return write(messages)
    return messages.manager.transaction(async (manager) => {
        await guardProducerWrite(manager, executionId ?? proof?.binding.executionId, proof, threadId)
        return write(manager.getRepository(ChatMessage))
    })
}

/** Only pending steer requests from this run may be returned to the queue. */
export async function queuePendingSteer(
    messages: Repository<ChatMessage>,
    conversationId: string | undefined,
    executionId: string | undefined,
    threadId: string | undefined
) {
    if (!conversationId || !executionId) return
    const pending = {
        conversationId,
        targetExecutionId: executionId,
        followUpMode: 'steer' as const,
        followUpStatus: 'pending' as const
    }
    const rows = await messages.find({ where: pending, select: { id: true } })
    if (!rows.length) return
    await writeProducerMessages(messages, executionId, threadId, (repo) =>
        repo.update({ ...pending, id: In(rows.map(({ id }) => id)) }, { followUpMode: 'queue' })
    )
}
