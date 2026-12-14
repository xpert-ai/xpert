import { getConfig } from '@xpert-ai/server-config'
import type { TaskControlRef } from '@xpert-ai/plugin-sdk'
import type { ManagedQueueExecutionPool } from '@xpert-ai/plugin-sdk'
import type {
	ApiKeyBindingType,
	ApiPrincipalType,
	ApiPrincipalResourceScope,
	SecretTokenBindingType,
	TClientSecretGrantSource,
	TEnterpriseH5TokenScope
} from '@xpert-ai/contracts'

export const MANAGED_QUEUE_PHYSICAL_QUEUE_NAME = 'plugin-jobs'
export const MANAGED_QUEUE_SANDBOX_BROWSER_QUEUE_NAME = 'plugin-jobs-sandbox-browser'
export const MANAGED_QUEUE_CONTROLLED_NAME = 'plugin-jobs-control-v2'
export const MANAGED_QUEUE_CONTROLLED_BROWSER_NAME = 'plugin-jobs-browser-control-v2'
// Older control-v2 workers cannot enforce handler contracts. Keep their queues for draining only.
export const MANAGED_QUEUE_ADMITTED_NAME = 'plugin-jobs-control-v3'
export const MANAGED_QUEUE_ADMITTED_BROWSER_NAME = 'plugin-jobs-browser-control-v3'
/**
 * BullMQ keys must be isolated when independent Xpert environments share Redis.
 * Replicas of one environment should use the same explicit prefix; local clones
 * can use different prefixes so a worker without that clone's plugin handlers
 * cannot consume its jobs.
 */
export const MANAGED_QUEUE_PHYSICAL_QUEUE_PREFIX = managedQueuePhysicalQueuePrefix()

export const MANAGED_QUEUE_NAMES: Record<ManagedQueueExecutionPool, string> = {
	default: MANAGED_QUEUE_PHYSICAL_QUEUE_NAME,
	'sandbox-browser': MANAGED_QUEUE_SANDBOX_BROWSER_QUEUE_NAME
}

export function managedQueuePhysicalQueuePrefix(options = getConfig().managedQueueOptions) {
	return options?.prefix ?? 'xpert:managed-queue'
}

/** Server-derived business actor captured when a plugin job is enqueued. */
export type ManagedQueueActorSnapshot = {
	userId: string
	tenantId: string
	organizationId?: string | null
	type: 'user' | 'delegated_user' | 'service'
}

/**
 * Server-derived, non-secret technical delegation captured separately from
 * the business actor. API key tokens are never persisted in BullMQ.
 */
export type ManagedQueueDelegationSnapshot = {
	tenantId: string
	organizationId?: string | null
	principalType: ApiPrincipalType
	ownerUserId?: string | null
	apiKeyUserId?: string | null
	requestedUserId?: string | null
	requestedOrganizationId?: string | null
	clientSecretBindingType?: SecretTokenBindingType | null
	clientSecretId?: string | null
	enterpriseH5Scope?: TEnterpriseH5TokenScope | null
	/** Canonical audience; restored independently of credential metadata. */
	resourceScope?: ApiPrincipalResourceScope
	/** ISO expiry retained for conversation credentials and stream authorization. */
	clientSecretExpiresAt?: string
	/** Host-captured grant source requiring live authorization on every delivery. */
	executionGrant?: TClientSecretGrantSource
	/** @deprecated Using type/entityId for resource checks; old queued jobs are normalized on restoration. */
	apiKey?: {
		type?: ApiKeyBindingType
		entityId?: string | null
		tenantId: string
		organizationId?: string | null
		userId?: string | null
	}
}

/** @deprecated Compatibility shape for jobs enqueued before actor/delegation separation. */
export type ManagedQueuePrincipalSnapshot = ManagedQueueDelegationSnapshot & {
	id?: string | null
}

export type ManagedQueueEnvelope<TPayload = unknown> = {
	control?: TaskControlRef
	controlContract?: string
	controlProtocol?: 3
	pluginName: string
	queueName: string
	jobName: string
	payload: TPayload
	tenantId?: string | null
	organizationId?: string | null
	scopeKey?: string | null
	userId?: string | null
	actor?: ManagedQueueActorSnapshot
	delegation?: ManagedQueueDelegationSnapshot
	/** @deprecated Read-only compatibility for already queued jobs. */
	principal?: ManagedQueuePrincipalSnapshot
	executionPool?: ManagedQueueExecutionPool
	enqueuedAt: string
}
