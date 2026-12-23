import { Logger, NotFoundException } from '@nestjs/common'
import { t } from 'i18next'
import type { Repository, DataSource } from 'typeorm'
import type { ExecutionControlStore } from '../execution-control/execution-control.store'
import type { ChatConversationThread } from './conversation-thread.entity'
import type { ThreadProcessOwner } from './thread-process-owner'
import { executionLogKey, type ThreadRunWriterRegistry } from './thread-run-writer-registry'
import { ThreadMaintenanceScan } from './thread-maintenance-scan'
import { readRunOwner, type ThreadRunOwner } from './thread-run-owner'
import type { RunWriter } from './thread-run-writer'

const THREAD_MAINTENANCE_MS = 15_000

/** Only the locked Thread lookup may signal permanent deletion. A missing dependency
 * during finalization must not discard an otherwise recoverable completion. */
export class RunThreadNotFoundException extends NotFoundException {
    constructor() {
        super(t('server-ai:Error.ThreadNotFound', { defaultValue: 'Thread not found' }))
    }
}

/** Schedule process observations, revoked claims and producer completion independently.
 * Candidates are observations only. The recovery and drain callbacks recheck ownership
 * under the Thread lock before they can commit a change on any replica. */
export class ThreadRunReconciliation {
    private readonly logger = new Logger(ThreadRunReconciliation.name)
    // A resume may reuse the execution ID. Keep retries local to the original producer claim.
    private readonly pending = new Map<string, () => Promise<unknown>>()

    constructor(
        private readonly threads: Repository<ChatConversationThread>,
        private readonly dataSource: DataSource,
        private readonly controls: ExecutionControlStore,
        private readonly process: ThreadProcessOwner,
        private readonly writers: ThreadRunWriterRegistry,
        private readonly recover: (
            threadId: string,
            forceRunId?: string,
            expected?: ThreadRunOwner | null
        ) => Promise<boolean>,
        private readonly drain: (thread: ChatConversationThread) => Promise<unknown>
    ) {}

    /** Only a known producer exit can enqueue a retry. Retain the original claim across
     * rollbacks and let the locked finalizer decide whether it still owns the Thread. */
    async finish<T>(writer: RunWriter, work: () => Promise<T>): Promise<T> {
        const claim = writer.binding.claimId
        const release = () => {
            this.pending.delete(claim)
            this.writers.producerEnded(writer)
        }
        let result: T
        try {
            result = await work()
        } catch (error) {
            if (error instanceof RunThreadNotFoundException) release()
            else if (!this.stopping) this.pending.set(claim, () => this.finish(writer, work))
            throw error
        }
        release()
        return result
    }

    private async retryCompletions() {
        for (const [claim, work] of Array.from(this.pending).slice(0, 50)) {
            if (this.stopping) break
            // A different completion may have settled or replaced this entry while we waited.
            if (this.pending.get(claim) !== work) continue
            this.pending.delete(claim)
            try {
                await work()
            } catch {
                if (this.pending.has(claim))
                    this.logger.warn({ event: 'thread.owner.finish_deferred', claimKey: executionLogKey(claim) })
            }
        }
    }
    private timer?: ReturnType<typeof setInterval>
    private readonly scans = new Map<string, Promise<void>>()
    private stopping = false
    private readonly stoppingScan = new ThreadMaintenanceScan()
    private readonly revokedScan = new ThreadMaintenanceScan()

    onModuleInit() {
        this.timer = setInterval(() => void this.reconcileRuns(), THREAD_MAINTENANCE_MS)
        this.timer.unref()
    }

    async onModuleDestroy() {
        this.stopping = true
        clearInterval(this.timer)
        this.pending.clear()
        await Promise.allSettled(this.scans.values())
    }

    /** Skip overlapping ticks for this scan only. Other scans may still make progress. */
    private async scan(key: string, work: () => Promise<void>) {
        if (this.stopping) return
        if (this.scans.has(key)) {
            this.logger.debug({ event: 'thread.maintenance.deferred', scan: key, reason: 'previous_scan_active' })
            return
        }
        const active = work()
        this.scans.set(key, active)
        try {
            await active
        } finally {
            this.scans.delete(key)
        }
    }

    /** Revocation can commit after candidate selection. A later scan observes that decision. */
    async reconcileRuns() {
        if (this.stopping) return
        const failed = (scan: string) => (thread?: ChatConversationThread) =>
            this.logger.warn({
                message: t('server-ai:Error.RunReconciliationDeferred', {
                    defaultValue: 'Run reconciliation is deferred; the remaining candidates will still be checked.'
                }),
                scan,
                ...(thread?.runControl?.executionId
                    ? { executionKey: executionLogKey(thread.runControl.executionId) }
                    : {}),
                reason: thread ? 'candidate_failed' : 'scan_failed'
            })
        const tasks = [
            ...(this.pending.size ? [this.scan('finishing', () => this.retryCompletions())] : []),
            this.scan('owners', () => this.process.probe()),
            this.scan('revoked', async () => {
                await this.revokedScan.run(
                    this.threads
                        .createQueryBuilder('thread')
                        .where("thread.metadata->'chatkitRunLease'->>'version'='2'")
                        .andWhere(
                            "thread.metadata->'chatkitRunLease'->>'ownerId' IN (SELECT id::text FROM chat_run_owner_session WHERE state='revoked')"
                        )
                        .andWhere("thread.status IN ('busy','pausing')")
                        .andWhere("thread.runControl ->> 'state' NOT IN ('settling','input_wait')"),
                    (thread) => this.recover(thread.threadId, undefined, readRunOwner(thread.metadata)),
                    failed('revoked'),
                    () => this.stopping
                )
            }),
            this.scan('stopping', async () => {
                await this.stoppingScan.run(
                    this.threads.createQueryBuilder('thread').where("thread.runControl ->> 'state' IN (:...states)", {
                        states: ['terminating', 'pausing', 'settling']
                    }),
                    async (thread) => {
                        const executionId = thread.runControl.executionId
                        const drained = await this.dataSource.transaction((manager) =>
                            this.controls.drainedExecution(manager, executionId)
                        )
                        if (drained) await this.drain(thread)
                    },
                    failed('stopping'),
                    () => this.stopping
                )
            })
        ]
        for (const result of await Promise.allSettled(tasks)) {
            if (result.status === 'rejected')
                this.logger.warn('Run ownership reconciliation failed; will retry without replaying execution')
        }
    }
}
