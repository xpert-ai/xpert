import { AsyncLocalStorage } from 'node:async_hooks'
import type { TaskControlRef } from '@xpert-ai/plugin-sdk'

const context = new AsyncLocalStorage<{ reference: TaskControlRef; execution?: () => string | undefined }>()
export const currentTaskControl = () => context.getStore()?.reference
export const currentTaskExecution = () => context.getStore()?.execution?.()
export const withTaskControl = <T>(reference: TaskControlRef, work: () => T, execution?: () => string | undefined): T =>
	context.run({ reference, execution }, work)

/**
 * Bind the producer's scope to iterator creation, reads and cleanup, including early cancellation.
 * The caller supplies the captured scope because the generator body starts only on the first read.
 * An execution can have a producer scope before it has a registered task.
 */
export async function* taskControlledStream<T>(
	reference: TaskControlRef | undefined,
	source: () => AsyncIterable<T> | Promise<AsyncIterable<T>>,
	execution?: () => string | undefined,
	scope: <R>(work: () => R) => R = (work) => work()
): AsyncGenerator<T> {
	// An unbound producer must not inherit the reader's task. Exit only the task context so the
	// captured writer remains in scope. Yield outside both scopes to restore the reader.
	const run = <R>(work: () => R) =>
		scope(() => (reference ? withTaskControl(reference, work, execution) : context.exit(work)))
	const stream = await run(source)
	const iterator = run(() => stream[Symbol.asyncIterator]())
	try {
		while (true) {
			const next = await run(() => iterator.next())
			if (next.done) return
			yield next.value
		}
	} finally {
		await run(() => iterator.return?.())
	}
}
