// Redis supplies boot evidence. Only PostgreSQL can revoke writer authority.
// Never wait on Redis inside a transaction or lock a Thread while revoking a boot.
import { Logger } from '@nestjs/common'
import type { BootObservation, InstanceRegistryService, RuntimeInstance } from '@xpert-ai/server-core'
import { processOwnerSchema } from '../execution-control/control-admission'
import { controlAdmissionUnavailable, requireControlSchema } from '@xpert-ai/server-core'
import { defaultConfiguration, getConfig } from '@xpert-ai/server-config'
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import type { DataSource, EntityManager } from 'typeorm'
import type { RunWriter } from './thread-run-writer'
import { executionLogKey } from './thread-run-writer-registry'
import type { ThreadRunOwner } from './thread-run-owner'

/** One database identity covers every Thread admitted by this process until the session is revoked. */
interface Session extends RuntimeInstance {
    id: string
    /**
     * - `active` allows new claims while the local lease is valid.
     * - `suspect` blocks new claims and lets existing producers persist results.
     * - `revoked` permanently closes this session to producers, including a returning boot.
     */
    state: 'active' | 'suspect' | 'revoked'
    /** PostgreSQL bigint used for optimistic concurrency between observers and re-registration. */
    revision: string
    /** A recent, continuous sequence of misses has reached the grace period. Revocation still needs confirmation. */
    due: boolean
}

// Use monotonic time to discard stale probes and the database clock to compare evidence across replicas.
const sampleLifetimeMs = 2000
const fields = `id, "instanceId", "bootId", state, revision,
    (state = 'suspect' AND "suspectSince" <= clock_timestamp() - $2::int * interval '1 second'
      AND "lastMissAt" >= clock_timestamp() - interval '25 seconds') AS due`

export class ThreadProcessOwner {
    private readonly logger = new Logger(ThreadProcessOwner.name)
    private identity?: { id: string; epoch: number }
    private acquiring?: Promise<string>
    private nextCleanup = 0

    constructor(
        private readonly db: DataSource,
        private readonly registry: InstanceRegistryService
    ) {}

    private local(epoch: number) {
        return this.registry.isLeaseValid() && epoch === this.registry.getLeaseEpoch()
    }

    /** Share one registration per continuous heartbeat epoch. Call before entering a Thread transaction. */
    async acquire(): Promise<string> {
        if (!this.registry.isLeaseValid()) await this.registry.recoverExpiredHeartbeat()
        const epoch = this.registry.getLeaseEpoch()
        if (!this.local(epoch)) throw controlAdmissionUnavailable('worker')
        if (this.identity?.epoch === epoch) return this.identity.id
        if (!this.acquiring) {
            this.acquiring = this.register(epoch).finally(() => {
                this.acquiring = undefined
            })
        }
        const id = await this.acquiring
        if (!this.local(epoch)) throw controlAdmissionUnavailable('worker')
        return id
    }

    private async register(epoch: number) {
        await requireControlSchema(this.db.manager, processOwnerSchema)
        const { instanceId, bootId } = this.registry
        const [live] = await this.registry.observeBoots([{ instanceId, bootId }])
        if (live?.status !== 'matching' || !this.local(epoch)) throw controlAdmissionUnavailable('worker')
        // A returning boot must invalidate observations from its previous continuous lease.
        const rows: { id: string }[] = await this.db.transaction(async (manager) => {
            await manager.query("SET LOCAL lock_timeout='500ms'")
            return manager.query(
                `INSERT INTO chat_run_owner_session(id, "instanceId", "bootId") VALUES ($1,$2,$3)
            ON CONFLICT ("bootId") WHERE state <> 'revoked' DO UPDATE
            SET state='active', "suspectSince"=NULL, "lastMissAt"=NULL, reason=NULL,
                revision=chat_run_owner_session.revision+1
            WHERE chat_run_owner_session."instanceId" = excluded."instanceId"
            RETURNING id`,
                [randomUUID(), instanceId, bootId]
            )
        })
        if (!rows.length || !this.local(epoch)) throw controlAdmissionUnavailable('worker')
        this.identity = { id: rows[0].id, epoch }
        return rows[0].id
    }

    /** A resumed execution gets a fresh claim even when both its process and execution ID are unchanged. */
    writer(ownerId: string, executionId: string, threadId: string): RunWriter {
        const binding: ThreadRunOwner = Object.freeze({ version: 2, ownerId, executionId, claimId: randomUUID() })
        const live = () => this.identity?.id === ownerId && this.local(this.identity.epoch)
        return Object.freeze({
            threadId,
            binding,
            live,
            reconfirm: async () => {
                if (!live() && this.identity?.id === ownerId) await this.acquire()
                if (!live()) throw controlAdmissionUnavailable('worker')
            }
        })
    }

    /** Recheck both boots before revocation. Only a confirmed replacement can bypass the missing-key grace period. */
    private async change(row: Session, status: BootObservation['status'], started: number, epoch: number) {
        if (status === 'matching' && row.state === 'active') return
        if (status === 'unknown' && row.state === 'active') return
        let action: 'reset' | 'activate' | 'miss' | 'revoke'
        if (status === 'unknown') action = 'reset'
        else if (status === 'matching') action = 'activate'
        else if (status === 'replaced' || row.due) {
            const [check, self] = await this.registry.observeBoots([row, this.registry])
            if (self?.status !== 'matching' || !this.local(epoch)) return
            action = check?.status === status ? 'revoke' : 'reset'
        } else action = 'miss'
        if (performance.now() - started > sampleLifetimeMs) return
        // Reset clears the evidence window. Only a matching heartbeat can reactivate a suspect session.
        const set = {
            reset: '"suspectSince"=NULL, "lastMissAt"=NULL',
            activate: `state='active',"suspectSince"=NULL,"lastMissAt"=NULL,reason=NULL`,
            miss: `state='suspect',reason='missing',"lastMissAt"=clock_timestamp(),
                  "suspectSince"=CASE WHEN "lastMissAt" >= clock_timestamp()-interval '25 seconds'
                  THEN "suspectSince" ELSE clock_timestamp() END`,
            revoke: `state='revoked',"revokedAt"=clock_timestamp(),reason='${status === 'replaced' ? 'replaced' : 'missing'}'`
        }[action]
        const changed = await this.db.transaction(async (manager) => {
            await manager.query("SET LOCAL lock_timeout='300ms'")
            // Waiting for a database connection may outlive the observer's own heartbeat epoch.
            if (!this.local(epoch)) return false
            if (performance.now() - started > sampleLifetimeMs - 300) return false
            // Replicas share one observation window. Space misses by at least 10s and restart after a gap over 25s.
            // A newer revision invalidates this sample, even if the session has returned to the same state.
            const [rows]: [{ id: string }[], number] = await manager.query(
                `UPDATE chat_run_owner_session SET ${set}, revision=revision+1
                 WHERE id=$1 AND revision=$2 AND state <> 'revoked'
                 ${action === 'miss' ? `AND ("lastMissAt" IS NULL OR "lastMissAt" <= clock_timestamp()-interval '10 seconds')` : ''}
                 ${action === 'reset' ? 'AND "lastMissAt" IS NOT NULL' : ''}
                 ${action === 'revoke' && status === 'missing' ? `AND "lastMissAt" BETWEEN clock_timestamp()-interval '25 seconds' AND clock_timestamp()-interval '10 seconds'` : ''}
                 RETURNING id`,
                [row.id, row.revision]
            )
            return rows.length === 1
        })
        if (changed)
            this.logger.warn({ event: 'thread.owner.' + action, ownerKey: executionLogKey(row.id), reason: status })
    }

    /** Sample process heartbeats in bounded batches. Thread output and reader activity do not affect liveness. */
    async probe() {
        const epoch = this.registry.getLeaseEpoch()
        const graceSeconds = Math.max(
            45,
            getConfig().threadOwnerGraceSeconds ?? defaultConfiguration.threadOwnerGraceSeconds
        )
        let cursor: string | undefined
        do {
            const rows: Session[] = await this.db.query(
                `SELECT ${fields} FROM chat_run_owner_session WHERE state <> 'revoked'
             AND ($1::uuid IS NULL OR id > $1) ORDER BY id LIMIT 128`,
                [cursor ?? null, graceSeconds]
            )
            cursor = rows.length === 128 ? rows[127].id : undefined
            for (let offset = 0; offset < rows.length; offset += 12) {
                const batch = rows.slice(offset, offset + 12)
                const started = performance.now()
                const [self, ...observed] = await this.registry.observeBoots([this.registry, ...batch])
                // An unverified observer has no authority to erase misses recorded by healthy peers.
                // Only an inconclusive target read by a valid observer breaks the evidence window.
                if (self?.status !== 'matching' || !this.local(epoch)) {
                    this.logger.warn({ event: 'thread.owner.unconfirmed' })
                    return
                }
                if (observed.some((row) => row.status === 'unknown'))
                    this.logger.warn({ event: 'thread.owner.unconfirmed' })
                await Promise.all(
                    batch.map(async (row, i) => {
                        try {
                            await this.change(row, observed[i]?.status ?? 'unknown', started, epoch)
                        } catch {
                            this.logger.warn({ event: 'thread.owner.retry', ownerKey: executionLogKey(row.id) })
                        }
                    })
                )
            }
        } while (cursor)
        if (this.identity && this.registry.isLeaseValid() && this.identity.epoch !== epoch) await this.acquire()
        if (this.nextCleanup < Date.now()) {
            this.nextCleanup = Date.now() + 3600000
            // A referenced session is still needed to fence late writes and prove that recovery is allowed.
            await this.db.query(`DELETE FROM chat_run_owner_session o WHERE o.state='revoked'
                AND o."revokedAt" < clock_timestamp()-interval '7 days'
                AND NOT EXISTS (SELECT 1 FROM chat_conversation_thread t
                    WHERE t.metadata->'chatkitRunLease'->>'version'='2'
                    AND t.metadata->'chatkitRunLease'->>'ownerId'=o.id::text)`)
        }
    }
}

/** Hold this shared lock through the claim transaction so a competing revocation is ordered against admission. */
export async function requireProcessOwner(manager: EntityManager, writer: RunWriter) {
    const rows: { id: string }[] = await manager.query(
        "SELECT id FROM chat_run_owner_session WHERE id=$1 AND state='active' FOR SHARE",
        [writer.binding.ownerId]
    )
    if (!rows.length || !writer.live()) throw controlAdmissionUnavailable('worker')
}
