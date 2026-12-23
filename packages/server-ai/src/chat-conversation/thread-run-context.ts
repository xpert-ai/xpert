// Capture the producer before graph work is deferred. Never look up the latest
// claim by execution ID inside a callback, since a resume may reuse that ID.
import type { Observable } from 'rxjs'
import { taskControlledStream } from '@xpert-ai/server-core'
import type { TaskControlRef } from '@xpert-ai/plugin-sdk'
import { scopedObservable } from '../shared/agent/scoped-observable'
import { currentRunWriter, withRunWriter, type RunWriter } from './thread-run-writer'

/** The admission result must identify the producer that owns subsequent deferred work. */
interface RunAdmission {
    ensureExecution(threadId: string, executionId: string): Promise<RunWriter>
}

/** An absent writer is an explicit scope. Lazy work must never borrow the subscriber's claim. */
export function producerStream<T>(writer: RunWriter | undefined, stream: Observable<T>) {
    return scopedObservable(
        (work) => withRunWriter(writer, work),
        () => stream
    )
}

/** Stream construction can schedule work before a subscriber exists. Scope both phases to the same writer. */
export async function executeOwned<T>(writer: RunWriter | undefined, work: () => Promise<Observable<T>>) {
    const stream = await withRunWriter(writer, work)
    return producerStream(writer, stream)
}

/** Admit once per invocation. A later subscription must not resolve a new claim by execution ID. */
export async function executeAgent<T>(
    control: RunAdmission | undefined,
    threadId: string,
    executionId: string | undefined,
    work: () => Promise<Observable<T>>
) {
    const writer = executionId ? await control?.ensureExecution(threadId, executionId) : undefined
    return executeOwned(writer, work)
}

/** Capture at admission and subscribe lazily. The task and producer share one iterator. */
export function agentEventSource<T>(
    task: TaskControlRef | undefined,
    source: () => AsyncIterable<T> | Promise<AsyncIterable<T>>,
    execution?: () => string | undefined
) {
    const writer = currentRunWriter()
    // Scope creation, reads and cleanup even when both identities are absent on the producer.
    return () => taskControlledStream(task, source, execution, (work) => withRunWriter(writer, work))
}
