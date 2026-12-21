// Invariants: the locked row is authoritative. Registration only follows a committed transition.
// A slow worker can retain one renewal slot but never the entire next tick.
// Expired leases are left to orphan recovery. Renewal cannot authorize replay.
import { Logger } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { DataSource } from 'typeorm'
import { ChatConversationThread } from './conversation-thread.entity'
import { clearRunLease, readRunLease, RUN_LEASE_KEY, RUN_LEASE_MS } from './thread-run-lease'

export const THREAD_MAINTENANCE_MS = 15_000
const warnAfter = 30_000

interface Registration {
    executionId: string
    expiresAt: number
    inFlight: boolean
}
interface Slot {
    committed: number
    pending: number
    current?: Registration
}
export interface LeaseTransition {
    claim(thread: ChatConversationThread, executionId: string): void
    release(thread: ChatConversationThread): void
}

function setLease(thread: ChatConversationThread, owner: string, executionId: string) {
    const expiresAt = Date.now() + RUN_LEASE_MS
    thread.metadata = {
        ...thread.metadata,
        [RUN_LEASE_KEY]: { owner, executionId, expiresAt: new Date(expiresAt).toISOString() }
    }
    return expiresAt
}

// Do not include thread ids, request payloads, database errors or credentials in maintenance diagnostics.
export function leaseExecutionKey(executionId: string) {
    return createHash('sha256').update(executionId).digest('hex').slice(0, 16)
}

export class ThreadLeaseMaintenance {
    private readonly slots = new Map<string, Slot>()
    private readonly logger = new Logger(ThreadLeaseMaintenance.name)
    private readonly workers = new Set<Promise<void>>()
    private generation = 0
    private stopping = false
    private nextClockCheck = 0

    constructor(
        private readonly db: DataSource,
        private readonly owner: string
    ) {}

    owns(threadId: string, executionId: string) {
        const entry = this.slots.get(threadId)?.current
        return entry?.executionId === executionId && entry.expiresAt > Date.now()
    }

    /** Stage under the same row lock as the business change. Order by lock acquisition, not Promise completion. */
    async transition<T>(threadId: string, transaction: (lease: LeaseTransition) => Promise<T>): Promise<T> {
        let slot: Slot | undefined
        let generation = 0
        let next: Registration | undefined
        const stage = (entry?: Registration) => {
            if (!slot) {
                slot = this.slots.get(threadId) ?? { committed: 0, pending: 0 }
                slot.pending++
                this.slots.set(threadId, slot)
                generation = ++this.generation
            }
            next = entry
        }
        try {
            const result = await transaction({
                claim: (thread, executionId) => {
                    const expiresAt = setLease(thread, this.owner, executionId)
                    stage({ executionId, expiresAt, inFlight: false })
                },
                release: (thread) => {
                    clearRunLease(thread)
                    stage()
                }
            })
            if (slot && generation > slot.committed) {
                slot.committed = generation
                slot.current = next
            }
            return result
        } finally {
            if (slot) {
                slot.pending--
                this.prune(threadId, slot)
            }
        }
    }

    private prune(threadId: string, slot: Slot) {
        if (!slot.pending && !slot.current && this.slots.get(threadId) === slot) this.slots.delete(threadId)
    }

    async stop() {
        this.stopping = true
        this.slots.clear()
        await Promise.allSettled(this.workers)
    }

    // Sample outside renewal transactions. A slow or unavailable clock probe cannot block another tick.
    private async sampleClock() {
        const sent = Date.now()
        try {
            const result: unknown = await this.db.query('SELECT clock_timestamp() AS sampled_at')
            if (!Array.isArray(result) || !(result[0]?.sampled_at instanceof Date)) return
            const received = Date.now()
            const sample = result[0].sampled_at.getTime()
            const skewMs = sample > received ? sample - received : sample < sent ? sample - sent : 0
            if (Math.abs(skewMs) >= 1000) this.logger.warn({ event: 'thread.lease.clock_skew', skewMs })
        } catch {
            this.logger.debug({ event: 'thread.lease.clock_unavailable' })
        }
    }

    async renew(dueAt = Date.now()) {
        if (this.stopping || !this.slots.size) return
        const start = Date.now()
        const candidates = Array.from(this.slots, ([threadId, slot]) => ({ threadId, slot, entry: slot.current }))
            .filter((row) => !!row.entry)
            .sort((a, b) => a.entry.expiresAt - b.entry.expiresAt)
        if (!candidates.length) return
        const remainingMs = candidates[0].entry.expiresAt - start
        const stats = {
            delayMs: Math.max(0, start - dueAt),
            count: candidates.length,
            busy: this.workers.size,
            renewed: 0,
            skipped: 0,
            failed: 0,
            maxAcquireMs: 0,
            maxTransactionMs: 0,
            maxLockMs: 0
        }
        if (remainingMs <= RUN_LEASE_MS - warnAfter || stats.delayMs >= THREAD_MAINTENANCE_MS) {
            this.logger.warn({
                event: 'thread.lease.delayed',
                urgent: remainingMs <= warnAfter,
                executionKey: leaseExecutionKey(candidates[0].entry.executionId),
                lastIssuedAt: candidates[0].entry.expiresAt - RUN_LEASE_MS,
                remainingMs,
                dueAt,
                startedAt: start,
                ...stats
            })
        }
        let index = 0
        const worker = async () => {
            while (!this.stopping && index < candidates.length) {
                const { threadId, slot, entry } = candidates[index++]
                if (!entry || slot.current !== entry || entry.inFlight || this.slots.get(threadId) !== slot) {
                    stats.skipped++
                    continue
                }
                entry.inFlight = true
                const begin = Date.now()
                let acquired: number | undefined
                let locked: number | undefined
                try {
                    const result = await this.db.transaction(async (manager) => {
                        acquired = Date.now()
                        if (this.stopping || slot.current !== entry) return 'replaced'
                        const thread = await manager.getRepository(ChatConversationThread).findOne({
                            where: { threadId },
                            select: { id: true, metadata: true, runControl: true, status: true },
                            lock: { mode: 'pessimistic_write', onLocked: 'nowait' }
                        })
                        locked = Date.now()
                        if (this.stopping || slot.current !== entry) return 'replaced'
                        const lease = readRunLease(thread?.metadata)
                        if (!thread || !lease) return 'missing'
                        if (lease.owner !== this.owner || lease.executionId !== entry.executionId) return 'replaced'
                        if (
                            thread.runControl?.executionId !== entry.executionId ||
                            !['busy', 'pausing'].includes(thread.status)
                        )
                            return 'inactive'
                        if (Date.parse(lease.expiresAt) <= Date.now()) return 'expired'
                        const deadline = setLease(thread, this.owner, entry.executionId)
                        const saved = await manager.update(ChatConversationThread, thread.id, {
                            metadata: thread.metadata
                        })
                        if (saved.affected !== 1) throw new Error('Lease write unconfirmed')
                        return deadline
                    })
                    if (slot.current !== entry || this.stopping) continue
                    if (typeof result === 'number') {
                        entry.expiresAt = result
                        stats.renewed++
                    } else {
                        stats.skipped++
                        slot.current = undefined
                        this.prune(threadId, slot)
                        this.logger.warn({
                            event: 'thread.lease.unregistered',
                            reason: result,
                            executionKey: leaseExecutionKey(entry.executionId),
                            lastIssuedAt: entry.expiresAt - RUN_LEASE_MS,
                            remainingMs: entry.expiresAt - Date.now()
                        })
                    }
                } catch (error) {
                    stats.failed++
                    const code = error instanceof Error && 'code' in error && error.code === '55P03'
                    this.logger.warn({
                        event: 'thread.lease.deferred',
                        reason: code
                            ? 'lock_busy'
                            : !acquired
                              ? 'acquire_failed'
                              : !locked
                                ? 'lock_failed'
                                : 'write_unconfirmed',
                        executionKey: leaseExecutionKey(entry.executionId),
                        remainingMs: entry.expiresAt - Date.now(),
                        lastIssuedAt: entry.expiresAt - RUN_LEASE_MS,
                        durationMs: Date.now() - begin
                    })
                } finally {
                    if (acquired !== undefined) {
                        stats.maxTransactionMs = Math.max(stats.maxTransactionMs, Date.now() - acquired)
                        stats.maxAcquireMs = Math.max(stats.maxAcquireMs, acquired - begin)
                        stats.maxLockMs = Math.max(stats.maxLockMs, (locked ?? Date.now()) - acquired)
                    }
                    entry.inFlight = false
                }
            }
        }
        const poolSize = this.db.options.poolSize ?? this.db.options.extra?.max
        const capacity = typeof poolSize === 'number' && poolSize < 4 ? 1 : 2
        const free = Math.min(capacity - this.workers.size, candidates.length)
        const launched: Promise<void>[] = []
        for (let i = 0; i < free; i++) {
            const pending = worker().finally(() => this.workers.delete(pending))
            this.workers.add(pending)
            launched.push(pending)
        }
        await Promise.all(launched)
        if (stats.renewed && !this.stopping && this.nextClockCheck <= start) {
            this.nextClockCheck = start + 60_000
            await this.sampleClock()
        }
        this.logger.debug({ event: 'thread.lease.maintenance', ...stats, durationMs: Date.now() - start })
    }
}
