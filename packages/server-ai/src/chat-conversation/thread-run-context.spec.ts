import { Observable, Subject, take } from 'rxjs'
import { currentTaskControl, currentTaskExecution, withTaskControl } from '@xpert-ai/server-core'
import { agentEventSource, executeAgent, executeOwned } from './thread-run-context'
import { currentRunWriter, withRunWriter, type RunWriter } from './thread-run-writer'

const writer = (claimId: string): RunWriter => ({
    threadId: 'thread',
    binding: { version: 2, ownerId: 'process', executionId: 'run', claimId },
    live: () => true,
    reconfirm: async () => {}
})

describe('producer context at deferred execution boundaries', () => {
    const original = writer('old'),
        resumed = writer('new')
    afterEach(() => {
        expect(currentRunWriter()).toBeUndefined()
        expect(currentTaskControl()).toBeUndefined()
        expect(currentTaskExecution()).toBeUndefined()
    })
    it.each(
        ['complete', 'error', 'cancel'].flatMap((terminal) => [
            { terminal, scope: 'admitted', owner: original },
            { terminal, scope: 'unbound', owner: undefined }
        ])
    )(
        'preserves the $scope producer across subscription, a foreign emission and $terminal',
        async ({ terminal, owner }) => {
            const events = new Subject<number>()
            const seen: (RunWriter | undefined)[] = []
            const record = () => {
                seen.push(currentRunWriter())
            }
            const control = owner && { ensureExecution: jest.fn().mockResolvedValue(owner) }
            const output = await withRunWriter(resumed, () =>
                executeAgent(control, 'thread', 'run', async () => {
                    await Promise.resolve()
                    record()
                    return new Observable<number>((subscriber) => {
                        record()
                        const subscription = events.subscribe(subscriber)
                        return () => {
                            record()
                            subscription.unsubscribe()
                        }
                    })
                })
            )
            const sub = withRunWriter(resumed, () =>
                output.subscribe({ next: record, error: record, complete: record })
            )
            withRunWriter(resumed, () => {
                events.next(1)
                if (terminal === 'complete') events.complete()
                else if (terminal === 'error') events.error(new Error('source stopped'))
                else sub.unsubscribe()
                expect(currentRunWriter()).toBe(resumed)
            })
            expect(seen).toHaveLength(terminal === 'cancel' ? 4 : 5)
            expect(seen.every((value) => value === owner)).toBe(true)
            if (control) expect(control.ensureExecution).toHaveBeenCalledTimes(1)
        }
    )
    it('handles immediate cancellation without running the producer a second time', async () => {
        let teardown: RunWriter
        const result = await executeOwned(
            original,
            async () =>
                new Observable<number>((subscriber) => {
                    subscriber.next(1)
                    expect(subscriber.closed).toBe(true)
                    return () => {
                        teardown = currentRunWriter()
                    }
                })
        )
        result.pipe(take(1)).subscribe()
        expect(teardown).toBe(original)
    })
    it('clears both identities for an unbound iterator and restores its reader after early return', async () => {
        const task = { version: 2 as const, targetId: 'reader' }
        const identity = () => [currentRunWriter(), currentTaskControl(), currentTaskExecution()]
        const seen: string[] = []
        const record = (step: string) => {
            expect(identity()).toEqual([undefined, undefined, undefined])
            seen.push(step)
        }
        const open = agentEventSource(undefined, async () => {
            record('create')
            return (async function* () {
                try {
                    await Promise.resolve()
                    record('read')
                    yield 1
                } finally {
                    await Promise.resolve()
                    record('return')
                }
            })()
        })
        await withRunWriter(resumed, () =>
            withTaskControl(
                task,
                async () => {
                    for await (const item of await open()) {
                        expect(item).toBe(1)
                        expect(identity()).toEqual([resumed, task, 'reader-run'])
                        break
                    }
                    expect(identity()).toEqual([resumed, task, 'reader-run'])
                },
                () => 'reader-run'
            )
        )
        expect(seen).toEqual(['create', 'read', 'return'])
    })
    it('keeps concurrent iterators and early return isolated, with and without task control', async () => {
        await Promise.all(
            [original, resumed].map(async (owner, index) => {
                const task = index ? { version: 2 as const, targetId: 'task' } : undefined
                const steps: RunWriter[] = []
                const open = withRunWriter(owner, () =>
                    agentEventSource(task, async function* () {
                        try {
                            await Promise.resolve()
                            steps.push(currentRunWriter())
                            expect(currentTaskControl()).toEqual(task)
                            yield 1
                        } finally {
                            steps.push(currentRunWriter())
                            expect(currentTaskControl()).toEqual(task)
                        }
                    })
                )
                const other = index ? original : resumed
                await withRunWriter(other, async () => {
                    for await (const item of await open()) {
                        expect(item).toBe(1)
                        expect(currentRunWriter()).toBe(other)
                        break
                    }
                })
                expect(steps).toEqual([owner, owner])
            })
        )
    })
})
