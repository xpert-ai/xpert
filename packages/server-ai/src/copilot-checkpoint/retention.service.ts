import {
    buildCandidateBatchSql,
    buildCandidatePayloadSizesSql,
    checkpointRetentionLocks,
    buildDeleteWritesByCheckpointIdsSql,
    buildDeleteCheckpointsByIdsSql
} from './retention.sql'
import {
    COPILOT_CHECKPOINT_RETENTION_DAYS_SETTING,
    COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING,
    DEFAULT_COPILOT_CHECKPOINT_RETENTION_DAYS,
    MAX_COPILOT_CHECKPOINT_RETENTION_DAYS,
    MIN_COPILOT_CHECKPOINT_RETENTION_DAYS
} from '@xpert-ai/contracts'
import { Injectable, Logger } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { InjectRepository } from '@nestjs/typeorm'
import { getDefaultTenantId } from '@xpert-ai/plugin-sdk'
import { QueryRunner, Repository } from 'typeorm'
import { t } from 'i18next'
import { CopilotCheckpoint } from './copilot-checkpoint.entity'
import { CheckpointRetentionPayloadSize, isRetentionStatementTimeout, selectRetentionBatch } from './retention.batch'

const DEFAULT_BATCH_SIZE = 1000
const DEFAULT_MAX_BATCHES_PER_RUN = 20
const RETENTION_CRON_LOCK_KEY = 840_139_001

export interface CopilotCheckpointRetentionOptions {
    retentionDays: number
    batchSize: number
    maxBatchesPerRun: number
}

export interface CopilotCheckpointRetentionExecuteResult {
    deletedCheckpointCount: number
    deletedWriteCount: number
    batches: number
    elapsedMs: number
    batchLimitReached: boolean
    timeoutRetries: number
}

@Injectable()
export class CopilotCheckpointRetentionService {
    readonly #logger = new Logger(CopilotCheckpointRetentionService.name)

    constructor(
        @InjectRepository(CopilotCheckpoint)
        private readonly checkpointRepository: Repository<CopilotCheckpoint>
    ) {}

    async execute(
        options: Partial<CopilotCheckpointRetentionOptions> = {}
    ): Promise<CopilotCheckpointRetentionExecuteResult> {
        const startedAt = Date.now()
        const config = resolveOptions(options)
        const defaultTenantId = getDefaultTenantId()
        let deletedCheckpointCount = 0
        let deletedWriteCount = 0
        let batches = 0
        let timeoutRetries = 0
        let batchSize = config.batchSize

        while (defaultTenantId && batches < config.maxBatchesPerRun) {
            const params = [...buildCandidateParams(config), batchSize, defaultTenantId]
            const rows = await this.checkpointRepository.manager.query(buildCandidateBatchSql(), params)
            const candidates = rows.map((row) => readString(row, 'id')).filter(Boolean)
            if (!candidates.length) break
            const sizes: CheckpointRetentionPayloadSize[] = await this.checkpointRepository.manager.query(
                buildCandidatePayloadSizesSql(),
                [candidates]
            )
            const selected = selectRetentionBatch(candidates, sizes)
            if (!selected.length) break
            const batchResult = await this.deleteBatch(params, selected)
            if (batchResult === 'retry') {
                batchSize = Math.max(1, Math.floor(selected.length / 2))
                timeoutRetries++
                this.#logger.warn(
                    t('server-ai:Error.CheckpointRetentionBatchRetry', {
                        defaultValue:
                            'Checkpoint retention batch rolled back after statement timeout; retrying with at most {{batchSize}} checkpoints',
                        batchSize
                    })
                )
                continue
            }
            if (!batchResult) break
            deletedWriteCount += batchResult.deletedWriteCount
            deletedCheckpointCount += batchResult.deletedCheckpointCount
            batches++
        }

        const result = {
            deletedCheckpointCount,
            deletedWriteCount,
            batches,
            elapsedMs: Date.now() - startedAt,
            batchLimitReached: batches >= config.maxBatchesPerRun,
            timeoutRetries
        }

        this.#logger.log(
            `checkpoint retention execute: checkpoints=${result.deletedCheckpointCount}, writes=${result.deletedWriteCount}, batches=${result.batches}, timeoutRetries=${result.timeoutRetries}, batchLimitReached=${result.batchLimitReached}, elapsedMs=${result.elapsedMs}`
        )

        return result
    }

    private async deleteBatch(params: (string | number)[], selected: string[]) {
        const manager = this.checkpointRepository.manager
        const runner = manager.queryRunner ?? manager.connection.createQueryRunner()
        const ownsRunner = !manager.queryRunner
        let phase: 'start' | 'delete' | 'commit' = 'start'
        try {
            if (ownsRunner) await runner.connect()
            await runner.startTransaction()
            phase = 'delete'
            await runner.query("SET LOCAL lock_timeout = '2s'")
            await runner.query("SET LOCAL statement_timeout = '10s'")
            for (const lock of checkpointRetentionLocks) await runner.query(lock)
            // Every retry rechecks references under the same locks as ordinary collection.
            const confirmed = await runner.query(buildCandidateBatchSql(true), [...params, selected])
            const ids = confirmed.map((row) => readString(row, 'id')).filter(Boolean)
            let result: { deletedWriteCount: number; deletedCheckpointCount: number } | null = null
            if (ids.length) {
                const [writes] = await runner.query(buildDeleteWritesByCheckpointIdsSql(), [ids])
                const [checkpoints] = await runner.query(buildDeleteCheckpointsByIdsSql(), [ids])
                result = {
                    deletedWriteCount: readNumber(writes, 'count'),
                    deletedCheckpointCount: readNumber(checkpoints, 'count')
                }
            }
            phase = 'commit'
            await runner.commitTransaction()
            return result
        } catch (error) {
            if (runner.isTransactionActive) {
                // TypeORM's transaction helper hides rollback failures. Retry only after an acknowledged rollback.
                await runner.rollbackTransaction()
                if (phase === 'delete' && selected.length > 1 && isRetentionStatementTimeout(error)) return 'retry'
            }
            throw error
        } finally {
            if (ownsRunner) await runner.release()
        }
    }

    @Cron('0 0 3 * * *')
    async runScheduledCleanup(): Promise<void> {
        const queryRunner = this.checkpointRepository.manager.connection.createQueryRunner()
        let connected = false

        try {
            await queryRunner.connect()
            connected = true

            const lockAcquired = await this.acquireRetentionCronLock(queryRunner)
            if (!lockAcquired) {
                return
            }

            try {
                await this.execute()
            } finally {
                await this.releaseRetentionCronLock(queryRunner)
            }
        } finally {
            if (connected) {
                await queryRunner.release()
            }
        }
    }

    private async acquireRetentionCronLock(queryRunner: QueryRunner): Promise<boolean> {
        try {
            const rows = await queryRunner.query('select pg_try_advisory_lock($1) as locked', [RETENTION_CRON_LOCK_KEY])
            if (!Array.isArray(rows) || rows.length === 0) {
                return false
            }
            const first = rows[0]
            if (!first || typeof first !== 'object' || !('locked' in first)) {
                return false
            }
            const locked = first.locked
            return locked === true || locked === 't' || locked === 1
        } catch (error) {
            this.#logger.warn(`checkpoint retention cron lock unavailable, skip this tick: ${getErrorMessage(error)}`)
            return false
        }
    }

    private async releaseRetentionCronLock(queryRunner: QueryRunner): Promise<void> {
        try {
            await queryRunner.query('select pg_advisory_unlock($1)', [RETENTION_CRON_LOCK_KEY])
        } catch (error) {
            this.#logger.warn(`checkpoint retention cron unlock failed: ${getErrorMessage(error)}`)
        }
    }
}

function resolveOptions(options: Partial<CopilotCheckpointRetentionOptions>): CopilotCheckpointRetentionOptions {
    return {
        retentionDays: normalizeRetentionDays(options.retentionDays),
        batchSize: normalizeBatchSize(options.batchSize),
        maxBatchesPerRun: normalizeMaxBatchesPerRun(options.maxBatchesPerRun)
    }
}

function normalizeRetentionDays(value: number | undefined): number {
    return Number.isInteger(value) &&
        value >= MIN_COPILOT_CHECKPOINT_RETENTION_DAYS &&
        value <= MAX_COPILOT_CHECKPOINT_RETENTION_DAYS
        ? value
        : DEFAULT_COPILOT_CHECKPOINT_RETENTION_DAYS
}

function normalizeBatchSize(value: number | undefined): number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0
        ? Math.min(value, DEFAULT_BATCH_SIZE)
        : DEFAULT_BATCH_SIZE
}

function normalizeMaxBatchesPerRun(value: number | undefined): number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0
        ? Math.min(value, DEFAULT_MAX_BATCHES_PER_RUN)
        : DEFAULT_MAX_BATCHES_PER_RUN
}

function buildCandidateParams(config: CopilotCheckpointRetentionOptions) {
    return [
        COPILOT_CHECKPOINT_RETENTION_ENABLED_SETTING,
        COPILOT_CHECKPOINT_RETENTION_DAYS_SETTING,
        config.retentionDays,
        MAX_COPILOT_CHECKPOINT_RETENTION_DAYS
    ]
}

function readNumber(row: unknown, key: string): number {
    const value = readValue(row, key)
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'bigint') {
        return Number(value)
    }
    if (typeof value === 'string') {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : 0
    }
    return 0
}

function readString(row: unknown, key: string): string {
    const value = readValue(row, key)
    return typeof value === 'string' ? value : ''
}

function readValue(row: unknown, key: string): unknown {
    if (!row || typeof row !== 'object') {
        return undefined
    }
    return Reflect.get(row, key)
}

function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
