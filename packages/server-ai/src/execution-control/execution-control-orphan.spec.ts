import type { DataSource, EntityManager } from 'typeorm'
import type { TaskControlStore } from '@xpert-ai/server-core'
import { ExecutionCancelledError } from './execution-cancelled.error'
import { ExecutionControl } from './execution-control.entity'
import { ExecutionControlStore } from './execution-control.store'

const scope = { tenantId: 'tenant-1', organizationId: 'org-1', threadId: 'thread-1' }

type FakeTask = {
    id: string
    rootId: string
    tenantId: string
    organizationId: string
    threadId: string
    kind: 'execution' | 'mcp-operation'
    policy: 'attached' | 'detached' | 'shared'
    drainOnPause: boolean
    currentExecutionId?: string
    attempts: string[]
    state: 'queued' | 'running' | 'paused' | 'unknown' | 'completed'
}

function makeControl(overrides: Partial<ExecutionControl> = {}): ExecutionControl {
    return Object.assign(new ExecutionControl(), {
        id: 'row-root',
        tenantId: scope.tenantId,
        organizationId: scope.organizationId,
        threadId: scope.threadId,
        executionId: 'exec-root',
        rootExecutionId: 'exec-root',
        ownership: { policy: 'attached' as const, rootExecutionId: 'exec-root' },
        ancestors: ['exec-root'],
        desired: 'running' as const,
        revision: 1,
        graphEnded: false,
        work: [],
        ...overrides
    })
}

function makeTask(executionId: string, overrides: Partial<FakeTask> = {}): FakeTask {
    return {
        id: `task-${executionId}`,
        rootId: 'task-exec-root',
        tenantId: scope.tenantId,
        organizationId: scope.organizationId,
        threadId: scope.threadId,
        kind: 'execution',
        policy: 'attached',
        drainOnPause: false,
        currentExecutionId: executionId,
        attempts: [executionId],
        state: 'running',
        ...overrides
    }
}

function createHarness(initialControls: ExecutionControl[], initialTasks: FakeTask[], updateAffected = 1) {
    const controls = new Map(initialControls.map((row) => [row.executionId, row]))
    const clone = (row: ExecutionControl) => Object.assign(new ExecutionControl(), structuredClone(row))
    const manager = {
        findOne: jest.fn(async (_entity: unknown, options: { where: { executionId: string } }) => {
            const row = controls.get(options.where.executionId)
            return row ? clone(row) : null
        }),
        findOneOrFail: jest.fn(async (_entity: unknown, options: { where: { executionId: string } }) => {
            const row = controls.get(options.where.executionId)
            if (!row) throw new Error(`missing control ${options.where.executionId}`)
            return clone(row)
        }),
        find: jest.fn(async () => [...controls.values()].map(clone)),
        save: jest.fn(async (row: ExecutionControl) => {
            controls.set(row.executionId, clone(row))
            return row
        }),
        update: jest.fn(
            async (_entity: unknown, criteria: { executionId: string }, patch: Partial<ExecutionControl>) => {
                if (updateAffected !== 1) return { affected: updateAffected }
                const existing = controls.get(criteria.executionId)
                if (!existing) throw new Error(`missing control ${criteria.executionId}`)
                controls.set(criteria.executionId, Object.assign(clone(existing), structuredClone(patch)))
                return { affected: 1 }
            }
        )
    }
    const tasks = {
        desired: jest.fn(async () => 'running'),
        execution: jest.fn(
            async (executionId: string) =>
                initialTasks.find((t) => t.kind === 'execution' && t.currentExecutionId === executionId) ?? null
        ),
        read: jest.fn(async (id: string) => initialTasks.find((t) => t.id === id) ?? null),
        descendants: jest.fn(async () => initialTasks),
        change: jest.fn(async () => undefined),
        receipt: jest.fn(async () => undefined)
    }
    const store = new ExecutionControlStore({} as DataSource, tasks as unknown as TaskControlStore)
    return { store, manager: manager as unknown as EntityManager, rawManager: manager, controls, tasks }
}

describe('ExecutionControlStore.settleOrphan', () => {
    it('does not attribute inherited termination to a lost owner', async () => {
        const { store, manager, controls, tasks } = createHarness([makeControl()], [makeTask('exec-root')])
        tasks.desired.mockResolvedValue('terminated')
        await store.settleOrphan(manager, scope, 'exec-root')
        expect(controls.get('exec-root')).toMatchObject({ desired: 'terminated', terminationCause: 'stopped' })
    })

    it('closes unsettled root-owned work as owner_lost without fabricating settledAt or clobbering intent', async () => {
        const root = makeControl({
            work: [
                {
                    id: 'tool-done',
                    executionId: 'exec-root',
                    settled: true,
                    startedAt: '2026-12-10T02:10:30.000Z',
                    settledAt: '2026-12-10T02:10:33.260Z',
                    resolution: 'callback'
                },
                {
                    id: 'tool-lost',
                    executionId: 'exec-root',
                    settled: false,
                    startedAt: '2026-12-10T02:10:34.000Z'
                }
            ]
        })
        const { store, manager, rawManager, controls, tasks } = createHarness([root], [makeTask('exec-root')])

        expect(await store.settleOrphan(manager, scope, 'exec-root')).toBe(true)

        expect(rawManager.update).toHaveBeenCalledWith(
            ExecutionControl,
            {
                id: 'row-root',
                executionId: 'exec-root',
                tenantId: scope.tenantId,
                organizationId: scope.organizationId,
                revision: 2
            },
            expect.objectContaining({ work: expect.any(Array) })
        )
        const saved = controls.get('exec-root')
        expect(saved.desired).toBe('terminated')
        expect(saved.revision).toBe(2)
        expect(saved.graphEnded).toBe(true)
        expect(saved.work).toEqual([
            {
                id: 'tool-done',
                executionId: 'exec-root',
                settled: true,
                startedAt: '2026-12-10T02:10:30.000Z',
                settledAt: '2026-12-10T02:10:33.260Z',
                resolution: 'callback'
            },
            {
                id: 'tool-lost',
                executionId: 'exec-root',
                settled: true,
                startedAt: '2026-12-10T02:10:34.000Z',
                resolution: 'owner_lost'
            }
        ])
        expect(saved.work[1].settledAt).toBeUndefined()
        expect(tasks.receipt).toHaveBeenCalledWith('task-exec-root', 'completed', undefined, manager)
    })

    it('closes an attached same-process child execution and its unsettled work when no external child is open', async () => {
        const root = makeControl({
            work: [{ id: 'child-tool-lost', executionId: 'exec-child', settled: false }]
        })
        const child = makeControl({
            id: 'row-child',
            executionId: 'exec-child',
            ownership: { policy: 'attached', parentExecutionId: 'exec-root', rootExecutionId: 'exec-root' },
            ancestors: ['exec-root', 'exec-child'],
            graphEnded: false
        })
        const childTask = makeTask('exec-child', { drainOnPause: true, state: 'running' })
        const { store, manager, controls, tasks } = createHarness([root, child], [makeTask('exec-root'), childTask])

        expect(await store.settleOrphan(manager, scope, 'exec-root')).toBe(true)

        expect(controls.get('exec-child').graphEnded).toBe(true)
        expect(controls.get('exec-root').graphEnded).toBe(true)
        expect(controls.get('exec-root').work).toEqual([
            { id: 'child-tool-lost', executionId: 'exec-child', settled: true, resolution: 'owner_lost' }
        ])
        expect(tasks.receipt).toHaveBeenCalledWith('task-exec-child', 'completed', undefined, manager)
        expect(tasks.receipt).toHaveBeenCalledWith('task-exec-root', 'completed', undefined, manager)
    })

    it('keeps orphan waiting without mutating work when an attached non-execution descendant is still running', async () => {
        const root = makeControl({
            work: [{ id: 'child-tool-pending', executionId: 'exec-child', settled: false }]
        })
        const child = makeControl({
            id: 'row-child',
            executionId: 'exec-child',
            ownership: { policy: 'attached', parentExecutionId: 'exec-root', rootExecutionId: 'exec-root' },
            ancestors: ['exec-root', 'exec-child'],
            graphEnded: false
        })
        const childTask = makeTask('exec-child', { drainOnPause: true, state: 'running' })
        const mcpTask = makeTask('mcp-1', {
            id: 'task-mcp-1',
            kind: 'mcp-operation',
            currentExecutionId: undefined,
            attempts: [],
            state: 'running'
        })
        const { store, manager, rawManager, controls, tasks } = createHarness(
            [root, child],
            [makeTask('exec-root'), childTask, mcpTask]
        )

        expect(await store.settleOrphan(manager, scope, 'exec-root')).toBe(false)

        expect(rawManager.update).not.toHaveBeenCalled()
        expect(controls.get('exec-child').graphEnded).toBe(false)
        expect(controls.get('exec-root').work[0].settled).toBe(false)
        expect(tasks.receipt).not.toHaveBeenCalled()
    })

    it('keeps orphan waiting without mutating work when a non-draining child execution has not ended', async () => {
        const root = makeControl({
            work: [
                { id: 'root-lost', executionId: 'exec-root', settled: false },
                { id: 'child-pending', executionId: 'exec-job', settled: false }
            ]
        })
        const job = makeControl({
            id: 'row-job',
            executionId: 'exec-job',
            rootExecutionId: 'exec-job',
            ownership: { policy: 'attached', parentExecutionId: 'exec-root', rootExecutionId: 'exec-job' },
            ancestors: ['exec-job'],
            graphEnded: true
        })
        const jobTask = makeTask('exec-job', { drainOnPause: false, state: 'completed' })
        const { store, manager, rawManager, controls, tasks } = createHarness(
            [root, job],
            [makeTask('exec-root'), jobTask]
        )

        expect(await store.settleOrphan(manager, scope, 'exec-root')).toBe(false)

        expect(rawManager.update).not.toHaveBeenCalled()
        expect(controls.get('exec-root').work.map((w) => w.settled)).toEqual([false, false])
        expect(tasks.receipt).not.toHaveBeenCalled()
    })

    it('rejects orphan settlement when the scoped revision-guarded work update affects no rows', async () => {
        const root = makeControl({
            work: [{ id: 'tool-lost', executionId: 'exec-root', settled: false }]
        })
        const { store, manager, tasks } = createHarness([root], [makeTask('exec-root')], 0)

        await expect(store.settleOrphan(manager, scope, 'exec-root')).rejects.toBeInstanceOf(ExecutionCancelledError)
        expect(tasks.receipt).not.toHaveBeenCalled()
    })
})
