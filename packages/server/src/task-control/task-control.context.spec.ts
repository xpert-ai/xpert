import { AsyncLocalStorage } from 'node:async_hooks'
import { currentTaskControl, currentTaskExecution, taskControlledStream, withTaskControl } from './task-control.context'

describe('task context of deferred producers', () => {
	const consumer = { version: 2 as const, targetId: 'consumer' }
	const producer = { version: 2 as const, targetId: 'producer' }
	const scope = new AsyncLocalStorage<string>()
	const snapshot = () => [currentTaskControl()?.targetId, currentTaskExecution(), scope.getStore()]
	const consume = <T>(work: () => T) =>
		scope.run('reader', () => withTaskControl(consumer, work, () => 'reader-execution'))

	afterEach(() => expect(snapshot()).toEqual([undefined, undefined, undefined]))

	it.each([undefined, producer])('isolates creation, reads and early return with task %j', async (task) => {
		const seen: string[] = []
		const record = (step: string) => {
			seen.push(step)
			expect(snapshot()).toEqual([task?.targetId, task && 'producer-execution', 'writer'])
		}
		const stream = taskControlledStream(
			task,
			async () => {
				record('source')
				await Promise.resolve()
				return {
					[Symbol.asyncIterator]() {
						record('iterator')
						return {
							async next() {
								await Promise.resolve()
								record('next')
								return { done: false as const, value: 1 }
							},
							async return() {
								await Promise.resolve()
								record('return')
								return { done: true as const, value: undefined }
							}
						}
					}
				}
			},
			() => 'producer-execution',
			(work) => scope.run('writer', work)
		)
		expect(seen).toEqual([])
		await consume(async () => {
			for await (const value of stream) {
				expect(value).toBe(1)
				expect(snapshot()).toEqual(['consumer', 'reader-execution', 'reader'])
				break
			}
			expect(snapshot()).toEqual(['consumer', 'reader-execution', 'reader'])
		})
		expect(seen).toEqual(['source', 'iterator', 'next', 'return'])
	})

	it('restores the reader after an unbound producer fails', async () => {
		const failure = new Error('failed read')
		const stream = taskControlledStream(undefined, async function* () {
			yield snapshot()
			throw failure
		})
		await consume(async () => {
			expect((await stream.next()).value).toEqual([undefined, undefined, 'reader'])
			await expect(stream.next()).rejects.toBe(failure)
			expect(snapshot()).toEqual(['consumer', 'reader-execution', 'reader'])
		})
	})

	it('keeps concurrent task-bound and unbound producers isolated', async () => {
		await Promise.all(
			Array.from({ length: 100 }, (_, i) =>
				consume(async () => {
					const task = i % 2 ? { version: 2 as const, targetId: 'task-' + i } : undefined
					const stream = taskControlledStream(
						task,
						async function* () {
							await Promise.resolve()
							yield snapshot()
						},
						() => 'execution-' + i,
						(work) => scope.run('writer-' + i, work)
					)
					for await (const value of stream) {
						expect(value).toEqual([task?.targetId, task && 'execution-' + i, 'writer-' + i])
						expect(snapshot()).toEqual(['consumer', 'reader-execution', 'reader'])
					}
				})
			)
		)
	})
})
