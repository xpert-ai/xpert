/**
 * An expired validation stops traffic. Only the same continuously leased boot may
 * revalidate its stable serving state against the last completed plugin generation.
 */
import type { IRuntimeAdmissionDiagnostics } from '@xpert-ai/contracts'
import { Logger } from '@nestjs/common'
import { isDeepStrictEqual } from 'node:util'
import type { InstanceRegistryService, RuntimePluginState } from '../managed-connection/instance-registry.service'
import { admitPluginStartup, canRestorePluginStartup, isPluginStartupListening } from '../plugin/plugin-startup-state'
import type { RuntimeLifecycleService } from './runtime-lifecycle.service'
import type { PluginRuntimeGenerationStore } from './plugin-runtime-generation.store'
import {
	canServeWithIsolatedPluginFailures,
	evaluateRuntimeRequirements,
	hasOnlyIsolatedFailures
} from './plugin-runtime-requirements'
import { resolveRolloutAdmission } from './plugin-rollout-admission'
import type { RolloutAdmission } from './runtime-rollout-policy'

const VALIDATION_MS = 5_000
type AdmissionStore = Pick<PluginRuntimeGenerationStore, 'readDesired' | 'readActive' | 'readRequirements'>

export type RestartRegistry = Pick<
	InstanceRegistryService,
	| 'instanceId'
	| 'bootId'
	| 'getPluginState'
	| 'getReadyInstances'
	| 'getRestartableInstances'
	| 'getLeaseEpoch'
	| 'ownsLiveLease'
	| 'isLeaseValid'
	| 'setReady'
> &
	Partial<Pick<InstanceRegistryService, 'getLeaseRemainingMs'>>

type ServingSnapshot = Pick<RuntimePluginState, 'plugins' | 'failures'> & {
	generation: number
	bootId: string
	lease: number
	stable: boolean
}

function unchanged(snapshot: ServingSnapshot, state: RuntimePluginState) {
	return isDeepStrictEqual(snapshot.plugins, state.plugins) && isDeepStrictEqual(snapshot.failures, state.failures)
}

export class RuntimePluginAdmission {
	private readonly logger = new Logger(RuntimePluginAdmission.name)
	private lastMismatch?: string
	private admitted = false
	private checkedUntil = 0
	private checkedLease?: number
	private serving?: ServingSnapshot
	private acknowledged?: ServingSnapshot
	private committed = false
	private readySince?: number
	private lastCheckAt?: number
	private checkStartedAt?: number
	private checkDurationMs: number | null = null
	private lastCheckFailed = false
	private eventLoopDelayMaxMs?: number
	private eventLoopDelayP99Ms?: number
	constructor(
		private readonly registry: RestartRegistry,
		private readonly lifecycle: RuntimeLifecycleService
	) {
		lifecycle.setReadinessGuard(() => this.diagnostics().reason === 'ready')
		lifecycle.setAdmissionDiagnostics(() => this.diagnostics())
	}
	recordEventLoopDelay(maxMs: number, p99Ms: number): void {
		this.eventLoopDelayMaxMs = maxMs
		this.eventLoopDelayP99Ms = p99Ms
	}
	diagnostics(): IRuntimeAdmissionDiagnostics {
		const now = Date.now()
		return {
			reason: !isPluginStartupListening()
				? 'startup-not-listening'
				: !this.registry.isLeaseValid() ||
					  (this.checkedLease !== undefined && this.checkedLease !== this.registry.getLeaseEpoch())
					? 'lease-expired'
					: now >= this.checkedUntil
						? 'validation-expired'
						: !this.admitted
							? 'plugin-not-admitted'
							: 'ready',
			validationAgeMs: this.lastCheckAt === undefined ? null : now - this.lastCheckAt,
			validationRemainingMs: Math.max(0, this.checkedUntil - now),
			leaseRemainingMs: this.registry.getLeaseRemainingMs?.(),
			checkDurationMs: this.checkStartedAt === undefined ? this.checkDurationMs : now - this.checkStartedAt,
			checkInFlight: this.checkStartedAt !== undefined,
			lastCheckFailed: this.lastCheckFailed,
			eventLoopDelayMaxMs: this.eventLoopDelayMaxMs,
			eventLoopDelayP99Ms: this.eventLoopDelayP99Ms
		}
	}
	isStable(): boolean {
		return (
			this.lifecycle.readiness().status === 'ready' &&
			this.readySince !== undefined &&
			Date.now() - this.readySince >= 3_000
		)
	}
	/** Capture the exact state checked by the coordinator; publish locally only on a successful target CAS. */
	prepareAcknowledgement(generation: number, state: RuntimePluginState | null) {
		if (!state || !this.isStable()) return undefined
		const snapshot = this.snapshot(generation, state, this.registry.getLeaseEpoch(), true)
		return () => {
			this.acknowledged = snapshot
		}
	}

	private snapshot(
		generation: number,
		state: RuntimePluginState,
		lease: number,
		stable: boolean
	): ServingSnapshot | undefined {
		if (!hasOnlyIsolatedFailures(state)) return undefined
		return {
			generation,
			bootId: this.registry.bootId,
			lease,
			plugins: state.plugins,
			failures: state.failures,
			stable
		}
	}

	async refresh(
		generations: AdmissionStore,
		rollout?: RolloutAdmission | (() => Promise<RolloutAdmission | undefined>)
	): Promise<{ manifest?: RolloutAdmission; desiredGeneration: number }> {
		this.checkStartedAt = Date.now()
		try {
			const result = await this.validate(generations, typeof rollout === 'function' ? await rollout() : rollout)
			this.lastCheckFailed = false
			return result
		} catch (error) {
			this.lastCheckFailed = true
			throw error
		} finally {
			this.checkDurationMs = Date.now() - this.checkStartedAt
			this.checkStartedAt = undefined
			this.lifecycle.readiness()
		}
	}
	private async validate(
		generations: AdmissionStore,
		rollout?: RolloutAdmission
	): Promise<{ manifest?: RolloutAdmission; desiredGeneration: number }> {
		const desired = await generations.readDesired()
		const state = this.registry.getPluginState()
		const admission = await resolveRolloutAdmission(generations, desired, rollout, state)
		const lease = this.registry.getLeaseEpoch()
		if (!this.registry.isLeaseValid() || this.serving?.lease !== lease) this.serving = undefined
		if (!this.registry.isLeaseValid() || this.acknowledged?.lease !== lease) this.acknowledged = undefined
		const continuous =
			this.admitted &&
			Date.now() < this.checkedUntil &&
			this.registry.isLeaseValid() &&
			this.checkedLease === lease
		const evaluation = desired ? evaluateRuntimeRequirements(desired.requirements, state) : undefined
		const matches = !!state && (!desired || evaluation?.status === 'satisfied')
		const isolated = !matches && !!desired && canServeWithIsolatedPluginFailures(desired.requirements, state)
		// Report only changed metadata mismatches, never plugin configuration or credentials.
		// A generic readiness 503 alone cannot tell an operator which installation needs repair.
		const mismatch = evaluation?.status === 'failed' ? evaluation.error : undefined
		if (mismatch && mismatch !== this.lastMismatch) this.logger.warn(mismatch)
		this.lastMismatch = mismatch
		// Only the active operation's replacement may join against a verified rollout manifest.
		// Other new/returning boots still have to satisfy the latest desired generation.
		const matchesRollout =
			!!state &&
			!!admission &&
			desired?.status === 'in_progress' &&
			desired.generation >= admission.generation &&
			evaluateRuntimeRequirements(admission.requirements, state).status === 'satisfied'
		// Expiry always fences traffic. A new check may revalidate only this boot's stable, unchanged serving state.
		const recovered =
			!continuous &&
			!matches &&
			!isolated &&
			!matchesRollout &&
			!!desired &&
			desired.status !== 'completed' &&
			(await this.revalidateServing(generations, desired.generation))
		this.checkedLease = lease
		this.admitted =
			matches ||
			isolated ||
			matchesRollout ||
			(!!desired &&
				desired.status !== 'completed' &&
				(continuous || recovered || (desired.status === 'failed' && canRestorePluginStartup(state))))
		this.lastCheckAt = Date.now()
		this.checkedUntil = this.lastCheckAt + VALIDATION_MS
		const ready =
			isPluginStartupListening() &&
			this.admitted &&
			this.registry.isLeaseValid() &&
			this.lifecycle.readiness().status === 'ready'
		this.readySince = ready ? (continuous ? (this.readySince ?? Date.now()) : Date.now()) : undefined
		const blocked =
			!!state && !this.lifecycle.isLeavingService() && this.diagnostics().reason === 'plugin-not-admitted'
		await this.registry.setReady(ready, this.checkedUntil, blocked)
		const stable = this.isStable()
		if (ready && state && (matches || isolated) && (!desired || desired.status === 'completed')) {
			this.serving = this.snapshot(desired?.generation ?? 0, state, lease, stable)
			this.acknowledged = undefined
		} else if (stable && this.serving && !this.serving.stable && state && unchanged(this.serving, state)) {
			// Publication can arrive before the original boot has finished its stability window.
			this.serving.stable = true
		}
		if (stable && !this.committed) {
			this.committed = admitPluginStartup(state)
		}
		return { manifest: admission, desiredGeneration: desired?.generation ?? 0 }
	}

	private async revalidateServing(
		generations: Pick<PluginRuntimeGenerationStore, 'readActive'>,
		desiredGeneration: number
	) {
		const startedAt = this.checkStartedAt
		if (
			startedAt === undefined ||
			(this.admitted && startedAt < this.checkedUntil) ||
			this.lifecycle.isLeavingService()
		)
			return false

		// A later publication may hide the completed outcome between two monitor ticks.
		// A failed acknowledgement must not displace the last committed serving snapshot.
		for (const serving of [this.acknowledged, this.serving]) {
			if (!serving?.stable || serving.generation >= desiredGeneration || serving.bootId !== this.registry.bootId)
				continue
			if (!(await this.registry.ownsLiveLease(serving.lease))) return false
			const active = await generations.readActive(serving.generation)
			if (!active || active.generation !== serving.generation) continue
			const state = this.registry.getPluginState()
			if (
				!state ||
				this.registry.getLeaseEpoch() !== serving.lease ||
				Date.now() - startedAt >= VALIDATION_MS ||
				this.lifecycle.isLeavingService()
			)
				return false
			if (
				unchanged(serving, state) &&
				(evaluateRuntimeRequirements(active.requirements, state).status === 'satisfied' ||
					canServeWithIsolatedPluginFailures(active.requirements, state))
			) {
				this.serving = serving
				if (serving === this.acknowledged) this.acknowledged = undefined
				return true
			}
		}
		return false
	}
}
