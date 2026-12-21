/**
 * Publication commits the request. Once committed, asynchronous dispatch failures must
 * leave the caller with a receipt that follows this generation across retries and batches.
 */
import type {
	IPluginRuntimeConvergenceStatus,
	IRuntimePluginRequirement,
	IRuntimeRestartStatus
} from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import type { PluginRuntimeGenerationStore } from './plugin-runtime-generation.store'
import { stalePluginRestart } from './plugin-restart-conflict'
import { noRestartParticipants } from './plugin-convergence-capacity'
import type { RestartRegistry } from './runtime-plugin-admission'
import { ACTIVE_RESTART_KEY } from './runtime-restart-metadata'
import type { RestartOperationMetadata, RuntimeRestartRedisClient } from './runtime-restart.types'

export type RestartRequest = Pick<
	RestartOperationMetadata,
	'allowDowntime' | 'reason' | 'source' | 'actorUserId' | 'tenantId' | 'sourceIp'
> & { runtimeRequirements?: IRuntimePluginRequirement[]; expectedGeneration?: number }

export async function publishPluginRestart(
	input: RestartRequest,
	requirements: IRuntimePluginRequirement[],
	store: PluginRuntimeGenerationStore,
	redis: RuntimeRestartRedisClient,
	registry: RestartRegistry
) {
	const allowDowntime = input.source === 'interactive' && input.allowDowntime === true
	if (allowDowntime && !(await redis.get(ACTIVE_RESTART_KEY))) {
		// Reject before writing consent. The publication script repeats the version check atomically.
		if (input.expectedGeneration !== undefined && input.expectedGeneration !== (await store.current()))
			throw stalePluginRestart()
		if (!(await registry.getRestartableInstances()).length) throw noRestartParticipants()
	}
	const requestedAt = new Date().toISOString()
	const approvalId = randomUUID()
	const generation = await store
		.publish(
			{
				generation: 0,
				requirements,
				source: 'interactive',
				allowDowntime,
				approvalId,
				requestedAt,
				reason: input.reason,
				actorUserId: input.actorUserId,
				tenantId: input.tenantId,
				sourceIp: input.sourceIp
			},
			input.expectedGeneration
		)
		.catch(async (error: unknown) => {
			// A lost Redis reply is ambiguous. Look up the unique committed request without republishing.
			if (input.expectedGeneration !== undefined) {
				const candidate = input.expectedGeneration + 1
				const change = await store.readChange(candidate).catch(() => null)
				if (change?.approvalId === approvalId) return candidate
			}
			throw error
		})
	return { generation, requestedAt, restartId: `plugin-generation-${generation}` }
}

export async function readPluginRestartReceipt(
	id: string,
	store: PluginRuntimeGenerationStore,
	readConvergence: (generation: number) => Promise<IPluginRuntimeConvergenceStatus | null>
): Promise<IRuntimeRestartStatus | null> {
	const match = /^plugin-generation-([1-9]\d*)$/.exec(id)
	if (!match) return null
	const generation = Number(match[1])
	if (!Number.isSafeInteger(generation)) return null
	const change = await store.readChange(generation)
	if (change?.source !== 'interactive' || !change.requestedAt) return null
	const state = await readConvergence(generation)
	if (!state) return null
	return {
		restartId: id,
		mode: 'rolling-self-signal',
		requestedAt: change.requestedAt,
		pluginGeneration: generation,
		status: state.status,
		targetReplicaCount: state.targetReplicaCount,
		completedReplicaCount: state.completedReplicaCount,
		failedReplicaCount: state.failedReplicaCount,
		...(state.error ? { error: state.error } : {})
	}
}
