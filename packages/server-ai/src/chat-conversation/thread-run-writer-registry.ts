// A local writer is visible only after its database transaction commits.
import { createHash } from 'node:crypto'
import type { ChatConversationThread } from './conversation-thread.entity'
import type { RunWriter } from './thread-run-writer'
import { clearRunOwner, RUN_OWNER_KEY } from './thread-run-owner'

/** Retain the last committed generation until all earlier transaction callbacks have settled. */
interface Slot {
    committed: number
    pending: number
    current?: RunWriter
}
/** Stage the metadata change under the Thread row lock. The caller persists the row in that transaction. */
export interface WriterTransition {
    claim(thread: ChatConversationThread, writer: RunWriter): void
    release(thread: ChatConversationThread): void
}

// Do not include thread ids, request payloads, database errors or credentials in maintenance diagnostics.
export function executionLogKey(executionId: string) {
    return createHash('sha256').update(executionId).digest('hex').slice(0, 16)
}

/** Process-local lookup for admitted producers. Cross-instance authority remains in PostgreSQL. */
export class ThreadRunWriterRegistry {
    private readonly slots = new Map<string, Slot>()
    private generation = 0

    writer(threadId: string, executionId: string) {
        const writer = this.slots.get(threadId)?.current
        return writer?.binding.executionId === executionId ? writer : undefined
    }

    /** Drain/recovery may commit on another replica. Drop only the producer that actually exited. */
    producerEnded(writer: RunWriter) {
        const slot = this.slots.get(writer.threadId)
        if (slot?.current !== writer) return
        slot.current = undefined
        this.prune(writer.threadId, slot)
    }

    /** Allocate the generation under the row lock and publish only after commit, even if callbacks finish out of order. */
    async transition<T>(threadId: string, transaction: (transition: WriterTransition) => Promise<T>): Promise<T> {
        let slot: Slot | undefined
        let generation = 0
        let next: RunWriter | undefined
        const stage = (entry?: RunWriter) => {
            if (!slot) {
                slot = this.slots.get(threadId) ?? { committed: 0, pending: 0 }
                slot.pending++
                this.slots.set(threadId, slot)
                generation = ++this.generation
            }
            next = entry
        }
        try {
            const result = await transaction({
                claim: (thread, writer) => {
                    thread.metadata = { ...thread.metadata, [RUN_OWNER_KEY]: writer.binding }
                    stage(writer)
                },
                release: (thread) => {
                    clearRunOwner(thread)
                    stage()
                }
            })
            if (slot && generation > slot.committed) {
                slot.committed = generation
                slot.current = next
            }
            return result
        } finally {
            if (slot) {
                slot.pending--
                this.prune(threadId, slot)
            }
        }
    }

    private prune(threadId: string, slot: Slot) {
        if (!slot.pending && !slot.current && this.slots.get(threadId) === slot) this.slots.delete(threadId)
    }

    clear() {
        this.slots.clear()
    }
}
