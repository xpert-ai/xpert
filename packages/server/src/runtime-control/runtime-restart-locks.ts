/** Releases compare ownership tokens so delayed cleanup cannot unlock a successor. */
import { Logger } from '@nestjs/common'
import { REPLICA_RESTART_TIMEOUT_MS } from './runtime-restart-deadlines'
import { ACTIVE_RESTART_KEY } from './runtime-restart-metadata'
import { RELEASE_LOCK_SCRIPT, EXTEND_LOCK_SCRIPT } from './runtime-restart-scripts'
import type { RestartOperationMetadata, RestartTargetState, RuntimeRestartRedisClient } from './runtime-restart.types'

const ACTIVE_RESTART_EXPIRY_GRACE_MS = 30_000

export class RuntimeRestartLocks {
	private readonly logger = new Logger(RuntimeRestartLocks.name)
	constructor(private readonly redis: RuntimeRestartRedisClient) {}

	async release(key: string, value?: string): Promise<boolean> {
		if (!value || !this.redis.eval) return false
		try {
			const result = await this.redis.eval(RELEASE_LOCK_SCRIPT, { keys: [key], arguments: [value] })
			return Number(result) === 1
		} catch (error) {
			this.logger.warn(
				`Failed to release runtime restart lock: ${error instanceof Error ? error.message : String(error)}`
			)
			return false
		}
	}

	async extendActive(metadata: RestartOperationMetadata): Promise<void> {
		if (!metadata.deadlineAt || !this.redis.eval) {
			throw new Error('Redis scripting is required to extend the runtime restart deadline')
		}
		const remainingExecutionMs = Math.max(1, new Date(metadata.deadlineAt).getTime() - Date.now())
		const result = await this.redis.eval(EXTEND_LOCK_SCRIPT, {
			keys: [ACTIVE_RESTART_KEY],
			arguments: [metadata.restartId, `${remainingExecutionMs + ACTIVE_RESTART_EXPIRY_GRACE_MS}`]
		})
		if (Number(result) !== 1) {
			throw new Error(`Runtime restart ${metadata.restartId} lost its active lease before registration completed`)
		}
	}

	async claimSlot(restartId: string, lockToken: string): Promise<number | null> {
		// All replicas compete for one slot, even during an approved outage.
		const slot = 0
		try {
			const claimed = await this.redis.set(this.restartSlotKey(restartId, slot), lockToken, {
				NX: true,
				PX: REPLICA_RESTART_TIMEOUT_MS
			})
			return claimed === 'OK' ? slot : null
		} catch (error) {
			// SET may have executed before its reply was lost.
			await this.releaseSlot(restartId, slot, lockToken)
			throw error
		}
	}

	async releaseTargetSlot(restartId: string, target: RestartTargetState): Promise<boolean> {
		if (typeof target.restartSlot === 'number') {
			return await this.releaseSlot(restartId, target.restartSlot, target.lockToken)
		}
		return await this.release(this.legacyTurnKey(restartId), target.lockToken)
	}

	async releaseSlot(restartId: string, slot: number, lockToken?: string): Promise<boolean> {
		return await this.release(this.restartSlotKey(restartId, slot), lockToken)
	}

	private legacyTurnKey(restartId: string) {
		return `xpert:system:runtime:restart:${restartId}:turn`
	}
	private restartSlotKey(restartId: string, slot: number) {
		return `xpert:system:runtime:restart:${restartId}:slot:${slot}`
	}
}
