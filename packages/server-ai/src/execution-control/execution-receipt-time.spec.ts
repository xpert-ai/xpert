import type { DataSource, EntityManager } from 'typeorm'
import type { TaskControlStore } from '@xpert-ai/server-core'
import { ExecutionControl } from './execution-control.entity'
import { ExecutionControlStore } from './execution-control.store'

it('records callback admission and completion once, preserving timestamps on duplicate completion', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-07T00:00:00Z'))
    try {
        const root = Object.assign(new ExecutionControl(), {
            executionId: 'run',
            rootExecutionId: 'run',
            ancestors: ['run'],
            work: [],
            ownership: { policy: 'attached' as const, rootExecutionId: 'run' },
            desired: 'running' as const,
            tenantId: 'tenant',
            organizationId: 'org',
            threadId: 'thread',
            graphEnded: false
        })
        const manager = {
            findOne: async (entity: unknown) =>
                entity === ExecutionControl ? root : { runControl: { executionId: 'run', state: 'running' } },
            findOneOrFail: async () => root,
            find: async () => [root],
            save: jest.fn(async () => root)
        } as unknown as EntityManager
        const database = {
            transaction: async (work: (manager: EntityManager) => Promise<void>) => work(manager)
        } as unknown as DataSource
        const tasks = { execution: async () => null } as unknown as TaskControlStore
        const store = new ExecutionControlStore(database, tasks)
        await expect(store.admit('run', 'wrong', 'foreign-root')).rejects.toThrow()
        expect(root.work).toEqual([])
        await store.admit('run', 'call', 'run')
        expect(root.work).toMatchObject([{ startedAt: '2026-12-07T00:00:00.000Z', settled: false }])
        jest.advanceTimersByTime(120000)
        await store.settle('run', 'call')
        expect(root.work).toMatchObject([
            {
                startedAt: '2026-12-07T00:00:00.000Z',
                settledAt: '2026-12-07T00:02:00.000Z',
                settled: true,
                resolution: 'callback'
            }
        ])
        jest.advanceTimersByTime(120000)
        await store.settle('run', 'call')
        expect(root.work[0].settledAt).toBe('2026-12-07T00:02:00.000Z')
    } finally {
        jest.useRealTimers()
    }
})
