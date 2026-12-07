import {
    COPILOT_CHECKPOINT_RETENTION_DAYS_SETTING,
    COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING,
    DEFAULT_COPILOT_CHECKPOINT_RETENTION_DAYS,
    MAX_COPILOT_CHECKPOINT_RETENTION_DAYS
} from '@xpert-ai/contracts'
import { setDefaultTenantId } from '@xpert-ai/plugin-sdk'
import { QueryFailedError, Repository } from 'typeorm'
import { CopilotCheckpoint } from './copilot-checkpoint.entity'
import { CopilotCheckpointRetentionService } from './retention.service'

type QueryMock = jest.Mock<Promise<unknown[]>, [string, unknown[]?]>

type ManagerMock = {
    query: QueryMock
    connection: {
        createQueryRunner: jest.Mock<QueryRunnerMock, []>
    }
}

type QueryRunnerMock = {
    query: QueryMock
    connect: jest.Mock<Promise<void>, []>
    release: jest.Mock<Promise<void>, []>
    isTransactionActive: boolean
    startTransaction: jest.Mock<Promise<void>, []>
    commitTransaction: jest.Mock<Promise<void>, []>
    rollbackTransaction: jest.Mock<Promise<void>, []>
}

function createQueryRunner(): QueryRunnerMock {
    const runner: QueryRunnerMock = {
        query: jest.fn(),
        connect: jest.fn().mockResolvedValue(undefined),
        release: jest.fn().mockResolvedValue(undefined),
        isTransactionActive: false,
        startTransaction: jest.fn(async () => {
            runner.isTransactionActive = true
        }),
        commitTransaction: jest.fn(async () => {
            runner.isTransactionActive = false
        }),
        rollbackTransaction: jest.fn(async () => {
            runner.isTransactionActive = false
        })
    }
    return runner
}

function createManager(queryRunner = createQueryRunner()): ManagerMock {
    return {
        query: jest.fn(),
        connection: {
            createQueryRunner: jest.fn(() => queryRunner)
        }
    }
}

function createService(manager = createManager(), transactionalManager = createManager()) {
    const deleteQuery = transactionalManager.query
    const recheck = jest.fn(async (ids: string[]) => ids.map((id) => ({ id })))
    const sizes = jest.fn(async (ids: string[]) => ids.map((id) => ({ id, payloadBytes: '0' })))
    const queryRunner = manager.connection.createQueryRunner()
    queryRunner.query.mockImplementation((sql: string, params?: unknown[]) =>
        sql.startsWith('WITH RECURSIVE')
            ? recheck(params?.[6] as string[])
            : sql.includes('DELETE FROM')
              ? deleteQuery(sql, params)
              : Promise.resolve([])
    )

    const repository = {
        manager: {
            ...manager,
            query: (sql: string, params?: unknown[]) =>
                sql.startsWith('WITH candidates AS MATERIALIZED')
                    ? sizes(params?.[0] as string[])
                    : manager.query(sql, params)
        }
    }

    const service = new CopilotCheckpointRetentionService(repository as unknown as Repository<CopilotCheckpoint>)

    return {
        service,
        recheck,
        sizes,
        manager,
        transactionalManager,
        queryRunner
    }
}

const defaultTenantId = '00000000-0000-0000-0000-000000000100'
const statementTimeout = () =>
    new QueryFailedError(
        'DELETE',
        [],
        Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })
    )

describe('CopilotCheckpointRetentionService', () => {
    beforeEach(() => {
        setDefaultTenantId(defaultTenantId)
        jest.spyOn(Date, 'now').mockReturnValue(1_000)
    })

    afterEach(() => {
        setDefaultTenantId(null)
        jest.restoreAllMocks()
    })

    it('registers scheduled cleanup as a daily cron job', () => {
        const runScheduledCleanup = Reflect.get(CopilotCheckpointRetentionService.prototype, 'runScheduledCleanup')

        expect(typeof runScheduledCleanup).toBe('function')
        const metadata = Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', runScheduledCleanup)

        expect(metadata).toEqual(expect.objectContaining({ cronTime: '0 0 3 * * *' }))
    })

    it('scheduled cleanup runs execute without dry-run fallback', async () => {
        const { service, queryRunner } = createService()
        const execute = jest.spyOn(service, 'execute').mockResolvedValue({
            deletedCheckpointCount: 0,
            deletedWriteCount: 0,
            batches: 0,
            elapsedMs: 0,
            batchLimitReached: false,
            timeoutRetries: 0
        })

        const runScheduledCleanup = Reflect.get(service, 'runScheduledCleanup')
        expect(typeof runScheduledCleanup).toBe('function')
        queryRunner.query.mockResolvedValueOnce([{ locked: true }]).mockResolvedValueOnce([{ unlocked: true }])
        await Reflect.apply(runScheduledCleanup, service, [])

        expect(execute).toHaveBeenCalledTimes(1)
        expect(Reflect.get(service, 'dryRun')).toBeUndefined()
    })

    it('scheduled cleanup skips execute when another instance holds the retention lock', async () => {
        const { service, queryRunner } = createService()
        const execute = jest.spyOn(service, 'execute')
        queryRunner.query.mockResolvedValueOnce([{ locked: false }])

        const runScheduledCleanup = Reflect.get(service, 'runScheduledCleanup')
        expect(typeof runScheduledCleanup).toBe('function')
        await Reflect.apply(runScheduledCleanup, service, [])

        expect(execute).not.toHaveBeenCalled()
        expect(queryRunner.query.mock.calls[0][0]).toContain('pg_try_advisory_lock')
        expect(queryRunner.release).toHaveBeenCalledTimes(1)
    })

    it('scheduled cleanup releases the retention lock after execute', async () => {
        const { service, queryRunner } = createService()
        const execute = jest.spyOn(service, 'execute').mockResolvedValue({
            deletedCheckpointCount: 0,
            deletedWriteCount: 0,
            batches: 0,
            elapsedMs: 0,
            batchLimitReached: false,
            timeoutRetries: 0
        })
        queryRunner.query.mockResolvedValueOnce([{ locked: true }]).mockResolvedValueOnce([{ unlocked: true }])

        const runScheduledCleanup = Reflect.get(service, 'runScheduledCleanup')
        expect(typeof runScheduledCleanup).toBe('function')
        await Reflect.apply(runScheduledCleanup, service, [])

        expect(execute).toHaveBeenCalledTimes(1)
        expect(queryRunner.query.mock.calls[0][0]).toContain('pg_try_advisory_lock')
        expect(queryRunner.query.mock.calls[1][0]).toContain('pg_advisory_unlock')
        expect(queryRunner.release).toHaveBeenCalledTimes(1)
    })

    it('does not delete or dry-run when cleanup is disabled in the default tenant', async () => {
        const { service, manager } = createService()

        manager.query.mockResolvedValueOnce([])

        const result = await service.execute()

        expect(result).toEqual({
            deletedCheckpointCount: 0,
            deletedWriteCount: 0,
            batches: 0,
            elapsedMs: 0,
            batchLimitReached: false,
            timeoutRetries: 0
        })
        expect(manager.connection.createQueryRunner().startTransaction).not.toHaveBeenCalled()
        expect(Reflect.get(service, 'dryRun')).toBeUndefined()
    })

    it('executes date-expired cleanup in batches and deletes writes before checkpoints', async () => {
        const { service, manager, transactionalManager } = createService()
        const batchRows = [
            { id: '00000000-0000-0000-0000-000000000001' },
            { id: '00000000-0000-0000-0000-000000000002' }
        ]

        manager.query.mockResolvedValueOnce(batchRows).mockResolvedValueOnce([])
        transactionalManager.query.mockResolvedValueOnce([{ count: '3' }]).mockResolvedValueOnce([{ count: '2' }])

        const result = await service.execute({ batchSize: 2 })

        expect(result).toEqual({
            deletedCheckpointCount: 2,
            deletedWriteCount: 3,
            batches: 1,
            elapsedMs: 0,
            batchLimitReached: false,
            timeoutRetries: 0
        })
        expect(manager.query.mock.calls[0][0]).toContain('ORDER BY c."createdAt", c.id')
        expect(manager.query.mock.calls[0][0]).toContain('LIMIT $5::int')
        expect(manager.query.mock.calls[0][0]).toContain('td.value::int <= $4::int')
        expect(manager.query.mock.calls[0][0]).toContain('te.name = $1')
        expect(manager.query.mock.calls[0][0]).toContain("lower(COALESCE(te.value, '')) IN ('1', 'true', 'yes', 'on')")
        expect(manager.query.mock.calls[0][0]).not.toContain('pg_column_size')
        expect(manager.query.mock.calls[0][0]).not.toContain('row_number()')
        expect(manager.query.mock.calls[0][1]).toEqual([
            COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING,
            COPILOT_CHECKPOINT_RETENTION_DAYS_SETTING,
            DEFAULT_COPILOT_CHECKPOINT_RETENTION_DAYS,
            MAX_COPILOT_CHECKPOINT_RETENTION_DAYS,
            2,
            defaultTenantId
        ])
        expect(manager.connection.createQueryRunner().startTransaction).toHaveBeenCalledTimes(1)
        expect(transactionalManager.query.mock.calls[0][0]).toContain('DELETE FROM copilot_checkpoint_writes')
        expect(transactionalManager.query.mock.calls[1][0]).toContain('DELETE FROM copilot_checkpoint')
        expect(manager.query.mock.calls[0][0]).toContain('thread."runControl" IS NOT NULL')
        expect(manager.query.mock.calls[0][0]).toContain('m."inputCheckpoint"')
    })

    it('skips a batch that acquired a protected reference after discovery', async () => {
        const { service, manager, transactionalManager, recheck } = createService()
        const id = '00000000-0000-0000-0000-000000000001'
        manager.query.mockResolvedValueOnce([{ id }])
        recheck.mockResolvedValueOnce([])
        expect(await service.execute()).toMatchObject({ deletedCheckpointCount: 0, deletedWriteCount: 0 })
        expect(recheck).toHaveBeenCalledWith([id])
        expect(transactionalManager.query).not.toHaveBeenCalled()
    })

    it('scopes write deletion candidates by tenant and organization', async () => {
        const { service, manager, transactionalManager } = createService()

        manager.query.mockResolvedValueOnce([{ id: '00000000-0000-0000-0000-000000000001' }]).mockResolvedValueOnce([])
        transactionalManager.query.mockResolvedValueOnce([{ count: '1' }]).mockResolvedValueOnce([{ count: '1' }])

        await service.execute({ batchSize: 1 })

        expect(manager.query.mock.calls[0][0]).toContain('te."tenantId" = $6::uuid')
        expect(manager.query.mock.calls[0][0]).toContain('td."tenantId" = te."tenantId"')
        expect(transactionalManager.query.mock.calls[0][0]).toContain('"tenantId"')
        expect(transactionalManager.query.mock.calls[0][0]).toContain('"organizationId"')
        expect(transactionalManager.query.mock.calls[0][0]).toContain('w."tenantId" IS NOT DISTINCT FROM c."tenantId"')
        expect(transactionalManager.query.mock.calls[0][0]).toContain(
            'w."organizationId" IS NOT DISTINCT FROM c."organizationId"'
        )
    })

    it('stops cleanup when the per-run batch limit is reached', async () => {
        const { service, manager, transactionalManager } = createService()
        const batchRows = [{ id: '00000000-0000-0000-0000-000000000001' }]

        manager.query.mockResolvedValue(batchRows)
        transactionalManager.query.mockResolvedValueOnce([{ count: '1' }]).mockResolvedValueOnce([{ count: '1' }])

        const result = await service.execute({ batchSize: 1, maxBatchesPerRun: 1 })

        expect(result).toEqual({
            deletedCheckpointCount: 1,
            deletedWriteCount: 1,
            batches: 1,
            elapsedMs: 0,
            batchLimitReached: true,
            timeoutRetries: 0
        })
        expect(manager.connection.createQueryRunner().startTransaction).toHaveBeenCalledTimes(1)
        expect(manager.query).toHaveBeenCalledTimes(1)
    })

    it('caps oversized batch options to internal batch limits', async () => {
        const { service, manager, transactionalManager } = createService()
        manager.query.mockResolvedValue([{ id: '00000000-0000-0000-0000-000000000001' }])
        transactionalManager.query.mockResolvedValue([{ count: '1' }])

        const result = await service.execute({ batchSize: 50_000, maxBatchesPerRun: 50_000 })

        expect(result).toEqual({
            deletedCheckpointCount: 20,
            deletedWriteCount: 20,
            batches: 20,
            elapsedMs: 0,
            batchLimitReached: true,
            timeoutRetries: 0
        })
        expect(manager.query).toHaveBeenCalledTimes(20)
        expect(manager.query.mock.calls[0][1]).toEqual([
            COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING,
            COPILOT_CHECKPOINT_RETENTION_DAYS_SETTING,
            DEFAULT_COPILOT_CHECKPOINT_RETENTION_DAYS,
            MAX_COPILOT_CHECKPOINT_RETENTION_DAYS,
            1000,
            defaultTenantId
        ])
    })

    it('skips queries when the default tenant identity is unavailable', async () => {
        setDefaultTenantId(null)
        const { service, manager } = createService()
        expect(await service.execute()).toMatchObject({ deletedCheckpointCount: 0, batches: 0 })
        expect(manager.query).not.toHaveBeenCalled()
        expect(manager.connection.createQueryRunner().startTransaction).not.toHaveBeenCalled()
    })

    it('does not report success when a batch transaction fails', async () => {
        const { service, manager, transactionalManager } = createService()

        manager.query.mockResolvedValueOnce([{ id: '00000000-0000-0000-0000-000000000001' }])
        transactionalManager.query.mockRejectedValueOnce(new Error('delete failed'))

        await expect(service.execute({ batchSize: 1 })).rejects.toThrow('delete failed')
    })

    it('bounds the actual transaction by payload size', async () => {
        const { service, manager, sizes, recheck, transactionalManager } = createService()
        manager.query.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }])
        sizes.mockImplementation(async (ids) => ids.map((id) => ({ id, payloadBytes: String(32 * 1024 * 1024) })))
        transactionalManager.query.mockResolvedValue([{ count: '2' }])
        expect(await service.execute({ maxBatchesPerRun: 1 })).toMatchObject({ deletedCheckpointCount: 2 })
        expect(recheck).toHaveBeenCalledWith(['a', 'b'])
    })

    it('rolls back before rediscovering a smaller batch and counts only committed deletes', async () => {
        const { service, manager, transactionalManager, queryRunner } = createService()
        manager.query
            .mockResolvedValueOnce(['a', 'b', 'c', 'd'].map((id) => ({ id })))
            .mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }])
        transactionalManager.query
            .mockResolvedValueOnce([{ count: '9' }])
            .mockRejectedValueOnce(statementTimeout())
            .mockResolvedValueOnce([{ count: '3' }])
            .mockResolvedValueOnce([{ count: '2' }])
        expect(await service.execute({ batchSize: 4, maxBatchesPerRun: 1 })).toMatchObject({
            deletedCheckpointCount: 2,
            deletedWriteCount: 3,
            batches: 1,
            timeoutRetries: 1,
            batchLimitReached: true
        })
        expect(manager.query.mock.calls[1][1]?.[4]).toBe(2)
        expect(queryRunner.rollbackTransaction).toHaveBeenCalledTimes(1)
        expect(queryRunner.rollbackTransaction.mock.invocationCallOrder[0]).toBeLessThan(
            manager.query.mock.invocationCallOrder[1]
        )
        expect(queryRunner.commitTransaction).toHaveBeenCalledTimes(1)
        expect(queryRunner.release).toHaveBeenCalledTimes(2)
    })

    it('rechecks references after rollback and does not delete newly protected rows', async () => {
        const { service, manager, recheck, transactionalManager, queryRunner } = createService()
        manager.query.mockResolvedValue([{ id: 'a' }, { id: 'b' }])
        recheck.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }]).mockResolvedValueOnce([])
        transactionalManager.query.mockRejectedValueOnce(statementTimeout())
        expect(await service.execute()).toMatchObject({
            deletedCheckpointCount: 0,
            deletedWriteCount: 0,
            timeoutRetries: 1
        })
        expect(recheck).toHaveBeenCalledTimes(2)
        expect(transactionalManager.query).toHaveBeenCalledTimes(1)
        expect(queryRunner.rollbackTransaction).toHaveBeenCalledTimes(1)
    })

    it('stops shrinking at one checkpoint', async () => {
        const { service, manager, transactionalManager, queryRunner } = createService()
        manager.query.mockImplementation(async (_sql, params) =>
            ['a', 'b', 'c', 'd'].slice(0, Number(params?.[4])).map((id) => ({ id }))
        )
        transactionalManager.query.mockRejectedValue(statementTimeout())
        await expect(service.execute({ batchSize: 4 })).rejects.toThrow('statement timeout')
        expect(manager.query.mock.calls.map((call) => call[1]?.[4])).toEqual([4, 2, 1])
        expect(queryRunner.rollbackTransaction).toHaveBeenCalledTimes(3)
    })

    it('does not retry when rollback fails', async () => {
        const { service, manager, transactionalManager, queryRunner } = createService()
        manager.query.mockResolvedValue([{ id: 'a' }, { id: 'b' }])
        transactionalManager.query.mockRejectedValue(statementTimeout())
        queryRunner.rollbackTransaction.mockRejectedValue(new Error('rollback unavailable'))
        await expect(service.execute()).rejects.toThrow('rollback unavailable')
        expect(manager.query).toHaveBeenCalledTimes(1)
        expect(queryRunner.release).toHaveBeenCalledTimes(1)
    })

    it('does not replay an uncertain commit, even if its error resembles a timeout', async () => {
        const { service, manager, transactionalManager, queryRunner } = createService()
        manager.query.mockResolvedValue([{ id: 'a' }, { id: 'b' }])
        transactionalManager.query.mockResolvedValue([{ count: 2 }])
        queryRunner.commitTransaction.mockRejectedValue(statementTimeout())
        await expect(service.execute()).rejects.toThrow('statement timeout')
        expect(manager.query).toHaveBeenCalledTimes(1)
    })
})
