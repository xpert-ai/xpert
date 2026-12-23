// Keep writer identity in the producer's async context, never in serialized graph configuration.
// The transaction's shared lock serializes admission with process revocation.
import { AsyncLocalStorage } from 'node:async_hooks'
import { ExecutionCancelledError } from '../execution-control/execution-cancelled.error'
import type { ChatConversationThread } from './conversation-thread.entity'
import type { EntityManager } from 'typeorm'
import { hasRunBinding, invalidRunBinding, readRunOwner, sameOwner, type ThreadRunOwner } from './thread-run-owner'

/** Local proof captured at admission. Only the binding is persisted and compared with the locked Thread. */
export interface RunWriter {
    readonly threadId: string
    readonly binding: ThreadRunOwner
    /** Fast local check of the process session and lease epoch. It cannot detect a remote revocation. */
    readonly live: () => boolean
    /** Revalidate the original session before taking database locks. A replacement session cannot inherit the claim. */
    readonly reconfirm: () => Promise<void>
}

const runWriter = new AsyncLocalStorage<RunWriter | undefined>()
export const currentRunWriter = () => runWriter.getStore()
/** Scope the producer to async work created inside the callback. Passing undefined clears any inherited writer. */
export function withRunWriter<T>(writer: RunWriter | undefined, work: () => T): T {
    return runWriter.run(writer, work)
}

export async function ownerState(manager: EntityManager, id: string, lock = false) {
    const rows: { state: 'active' | 'suspect' | 'revoked' }[] = await manager.query(
        'SELECT state FROM chat_run_owner_session WHERE id = $1' + (lock ? ' FOR SHARE' : ''),
        [id]
    )
    return rows[0]?.state
}

/**
 * Use the same transaction for the locked Thread, this session check and the protected write.
 * Completion may persist the results of already admitted work during suspicion. Starting new work
 * additionally requires an active session and a valid local heartbeat.
 */
export async function acceptsRunWriter(
    manager: EntityManager,
    metadata: Record<string, unknown> | undefined,
    executionId: string,
    writer = currentRunWriter(),
    completion = false
): Promise<boolean> {
    const owner = readRunOwner(metadata)
    if (!owner) return false
    if (!writer || owner.executionId !== executionId || !sameOwner(owner, writer.binding)) return false
    const state = await ownerState(manager, owner.ownerId, true)
    return completion ? state === 'active' || state === 'suspect' : state === 'active' && writer.live()
}

// A missing async scope cannot authorize a producer. Resolve only the protected
// target, never a replacement writer. The normal root path needs no extra lookup.
export async function guardProducerWrite(
    manager: EntityManager,
    executionId: string | undefined,
    writer = currentRunWriter(),
    threadId?: string
) {
    if (!executionId && !threadId) return
    const reject = () => {
        throw new ExecutionCancelledError(executionId ?? threadId, 'Execution ownership ended')
    }
    type Target = Pick<ChatConversationThread, 'metadata' | 'runControl' | 'threadId'>
    const byThread = async (id: string): Promise<Target | undefined> => {
        const rows: Target[] = await manager.query(
            'SELECT "threadId", metadata, "runControl" FROM chat_conversation_thread WHERE "threadId"=$1 FOR SHARE',
            [id]
        )
        return rows[0]
    }
    let thread: Target | undefined
    let root = executionId
    if (writer && writer.binding.executionId === executionId) {
        if (threadId && threadId !== writer.threadId) reject()
        thread = await byThread(writer.threadId)
    } else if (executionId) {
        // Attached children inherit the root claim. Detached and shared roots have their own lifecycle.
        const targets: (Target & { rootExecutionId: string; terminationCause?: string; policy: string })[] =
            await manager.query(
                `SELECT t."threadId", t.metadata, t."runControl", e."rootExecutionId", r."terminationCause",
                    r.ownership->>'policy' AS policy
             FROM execution_control e JOIN execution_control r ON r."executionId"=e."rootExecutionId"
             JOIN chat_conversation_thread t ON t."threadId"=r."threadId" AND t."tenantId"=r."tenantId"
                 AND t."organizationId" IS NOT DISTINCT FROM r."organizationId"
             WHERE e."executionId"=$1 FOR SHARE OF t`,
                [executionId]
            )
        const target = targets[0]
        if (target) {
            if (target.policy === 'detached' || target.policy === 'shared') return
            // An attached child can write only to its root Thread, even when the caller supplies another target.
            if (threadId != null && threadId !== target.threadId) reject()
            if (target.terminationCause === 'owner_lost' || invalidRunBinding(target.metadata)) reject()
            if (!readRunOwner(target.metadata)) {
                if (
                    target.runControl?.executionId === target.rootExecutionId &&
                    ['running', 'pausing', 'terminating'].includes(target.runControl.state)
                )
                    reject()
                if (writer && writer.binding.executionId === target.rootExecutionId) reject()
                return
            }
            thread = target
            root = target.rootExecutionId
        }
    }
    if (!thread) {
        // A missing execution row cannot bypass an active Thread claim.
        // Nested checkpoint writes may carry only the graph thread ID.
        if (writer && writer.binding.executionId === executionId) reject()
        const target = threadId && (await byThread(threadId))
        if (target && (hasRunBinding(target.metadata) || ['running', 'pausing'].includes(target.runControl?.state)))
            reject()
        return
    }
    if (
        !writer ||
        thread.threadId !== writer.threadId ||
        thread.runControl?.executionId !== root ||
        !['running', 'pausing', 'terminating'].includes(thread.runControl.state) ||
        !(await acceptsRunWriter(manager, thread.metadata, root, writer, true))
    )
        reject()
}
