import { UserType } from '@xpert-ai/contracts'
import { RequestContext, type ManagedQueueEnqueueInput } from '@xpert-ai/plugin-sdk'
import { captureExecutionDelegation, normalizeIdentityId } from '../secret-token/execution-delegation'
import type { ManagedQueueActorSnapshot, ManagedQueueDelegationSnapshot } from './constants'

export function captureManagedQueueIdentity(input: ManagedQueueEnqueueInput): {
	actor?: ManagedQueueActorSnapshot
	delegation?: ManagedQueueDelegationSnapshot
} {
	const currentUser = RequestContext.currentUser()
	const principal = RequestContext.currentApiPrincipal()
	const actorUserId = normalizeIdentityId(currentUser?.id)
	const declaredUserId = normalizeIdentityId(input.userId)
	if (actorUserId && declaredUserId && actorUserId !== declaredUserId) {
		throw new Error('ManagedQueue actor user does not match the requested job user')
	}

	const currentTenantId =
		normalizeIdentityId(currentUser?.tenantId) ||
		normalizeIdentityId(principal?.tenantId) ||
		normalizeIdentityId(principal?.apiKey?.tenantId)
	const jobTenantId = normalizeIdentityId(input.tenantId)
	if (currentTenantId && jobTenantId && jobTenantId !== currentTenantId) {
		throw new Error('ManagedQueue actor tenant does not match the job tenant')
	}

	const currentOrganizationId =
		normalizeIdentityId(principal?.requestedOrganizationId) ||
		normalizeIdentityId(RequestContext.getOrganizationId()) ||
		normalizeIdentityId(principal?.apiKey?.organizationId)
	const jobOrganizationId = normalizeIdentityId(input.organizationId)
	if (currentOrganizationId && jobOrganizationId && jobOrganizationId !== currentOrganizationId) {
		throw new Error('ManagedQueue actor organization does not match the job organization')
	}
	// Delayed plugin jobs may restore organization only from the signed job
	// scope; propagate it to both actor and delegation snapshots consistently.
	const effectiveOrganizationId = currentOrganizationId || jobOrganizationId

	const actor =
		actorUserId && currentTenantId
			? ({
					userId: actorUserId,
					tenantId: currentTenantId,
					organizationId: effectiveOrganizationId || null,
					type: principal
						? principal.requestedUserId
							? 'delegated_user'
							: 'service'
						: currentUser.type === UserType.COMMUNICATION
							? 'service'
							: 'user'
				} satisfies ManagedQueueActorSnapshot)
			: undefined

	if (!principal || !currentTenantId) {
		return { actor }
	}

	return { actor, delegation: captureExecutionDelegation(principal, currentTenantId, effectiveOrganizationId) }
}
