/**
 * Invariants: waiting for capacity is retryable, not a terminal rollout outcome.
 * An unready observer cannot authorize restarting the last serving replica.
 * Only explicit operator approval permits a single-replica outage.
 */
import { ServiceUnavailableException } from '@nestjs/common'
import { t } from 'i18next'
import type { PluginRuntimeGenerationStore } from './plugin-runtime-generation.store'
import type { RestartRegistry } from './runtime-plugin-admission'
import type { PluginGenerationChange, RestartOperationInput } from './runtime-restart.types'
import { evaluateRuntimeRequirements, mergeRuntimeRequirements } from './plugin-runtime-requirements'

/** Approval covers the published cumulative snapshot, never changes queued after it. */
export function hasPluginOutageApproval(changes: PluginGenerationChange[]): boolean {
	const latest = changes.at(-1)
	return latest?.source === 'interactive' && latest.allowDowntime === true
}

export function permitsDowntime(input: RestartOperationInput): boolean {
	return (
		(input.source === 'interactive' && input.allowDowntime === true) || hasPluginOutageApproval(input.pluginChanges)
	)
}

export function noRestartParticipants() {
	return new ServiceUnavailableException({
		statusCode: 503,
		errorCode: 'RUNTIME_RESTART_COORDINATION_UNAVAILABLE',
		message: t('server-ai:Error.RuntimeNotReady', { defaultValue: 'The API instance is not ready' })
	})
}

export async function selectRestartParticipants(input: RestartOperationInput, registry: RestartRegistry) {
	const members = permitsDowntime(input)
		? await registry.getRestartableInstances()
		: await registry.getReadyInstances()
	const participants = new Map(members.map((member) => [member.instanceId, member]))
	if (
		input.source === 'plugin-catch-up' &&
		registry.isLeaseValid() &&
		members.some((peer) => peer.instanceId !== registry.instanceId)
	) {
		participants.set(registry.instanceId, registry)
	}
	if (!participants.size || (input.source === 'plugin-catch-up' && !participants.has(registry.instanceId))) {
		throw noRestartParticipants()
	}
	return participants
}

/** Release the active operation before recording a waiting state for its successor. */
export async function canHandOffRestart(changes: PluginGenerationChange[], registry: RestartRegistry) {
	return hasPluginOutageApproval(changes) || (await registry.getReadyInstances()).length > 1
}

/** Recheck capacity while waiting; only the sole ready replica can prove no restart is needed. */
export async function awaitPluginRestartApproval(
	changes: PluginGenerationChange[],
	registry: RestartRegistry,
	generations: PluginRuntimeGenerationStore
): Promise<boolean> {
	if (hasPluginOutageApproval(changes)) return false
	const ready = await registry.getReadyInstances()
	if (ready.length > 1) return false
	// Let the sole ready replica evaluate its own loaded manifest; observers cannot prove it is current.
	if (ready.length === 0) {
		// Surface the confirmation action without granting business traffic or initiating a restart.
		if (
			!(await registry.getRestartableInstances()).some(
				(member) => member.instanceId === registry.instanceId && member.bootId === registry.bootId
			)
		)
			return true
	} else {
		if (ready[0].instanceId !== registry.instanceId || ready[0].bootId !== registry.bootId) return true
		const requirements =
			(await generations.readRequirements(changes[changes.length - 1].generation)) ??
			mergeRuntimeRequirements(changes.flatMap((change) => change.requirements))
		if (evaluateRuntimeRequirements(requirements, registry.getPluginState()).status === 'satisfied') return false
	}
	for (const change of changes) {
		await generations.writeState({ generation: change.generation, status: 'awaiting_restart' })
	}
	return true
}
