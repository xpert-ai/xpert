// Only authenticated adapters bind an incoming request. Execution switches and
// queue deliveries preserve attribution without inheriting interactive authority.
import { isEqual } from 'lodash'
import { z } from 'zod'
import {
	clientSecretGrantSourceSchema,
	type IApiPrincipal,
	type IRequestInitiator,
	UserType
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { ExecutionActorRef } from '../../user/execution-identity/execution-identity'

// The host owns this field on the existing request context. Only the
// credential-free initiator is carried across execution boundaries.
const authentication = Symbol('RequestContext.authentication')

type RequestAuthentication = (current: RequestContext, principal: IApiPrincipal | null) => boolean
type HostRequestContext = RequestContext & { readonly [authentication]?: RequestAuthentication }

function bind(origin: IRequestInitiator, context = RequestContext.currentRequestContext()) {
	if (!context || context.initiator) return
	Object.defineProperty(context, 'initiator', { value: Object.freeze(origin) })
}

// Capture only the original credential constraints. Never retain the principal
// as the snapshot: the request's current user and scope can change in place.
function requestAuthentication(context: RequestContext, principal: IApiPrincipal | null): RequestAuthentication {
	if (!principal) return (current, candidate) => current === context && !candidate
	const credentialId = principal.clientSecretId
	const binding = principal.clientSecretBindingType
	const audience = principal.resourceScope && { ...principal.resourceScope }
	const expiresAt =
		principal.clientSecretExpiresAt instanceof Date ? principal.clientSecretExpiresAt.getTime() : undefined
	return (current, candidate) =>
		current === context &&
		!!candidate &&
		!!credentialId &&
		credentialId === candidate.clientSecretId &&
		binding === candidate.clientSecretBindingType &&
		isEqual(audience, candidate.resourceScope) &&
		!!expiresAt &&
		expiresAt > Date.now() &&
		candidate.clientSecretExpiresAt instanceof Date &&
		expiresAt === candidate.clientSecretExpiresAt.getTime()
}

/** Called by authenticated HTTP and socket adapters only. */
export function bindAuthenticatedInitiator() {
	const context = RequestContext.currentRequestContext()
	const user = RequestContext.currentUser()
	if (!context || context.initiator || !user?.tenantId || !user.id || user.isActive === false) return
	const principal = RequestContext.currentApiPrincipal()
	const authenticationType = principal ? principal.principalType : user.type === UserType.USER ? 'user' : 'service'
	if (!authenticationType) return
	const grant = principal?.grantSource && clientSecretGrantSourceSchema.safeParse(principal.grantSource)
	// An API principal can fall back to the key owner. That alone does not identify the caller.
	const attributable = !principal || principal.requestedUserId === user.id || principal.apiKeyUserId === user.id
	const origin: IRequestInitiator = {
		tenantId: user.tenantId,
		organizationId: principal?.requestedOrganizationId ?? RequestContext.getOrganizationId(),
		...(attributable ? { userId: user.id } : {}),
		authenticationType,
		...(grant?.success ? { grantSource: Object.freeze(grant.data) } : {})
	}
	bind(origin, context)
	Object.defineProperty(context, authentication, { value: requestAuthentication(context, principal) })
}

/** A restored actor alone cannot establish a live session or extend its lifetime. */
export function isInteractiveRequestInitiator(origin: IRequestInitiator): boolean {
	const context: HostRequestContext = RequestContext.currentRequestContext()
	if (!context || !origin || context.initiator !== origin) return false
	const user = RequestContext.currentUser()
	if (
		!user ||
		user.isActive === false ||
		user.id !== origin.userId ||
		user.tenantId !== origin.tenantId ||
		RequestContext.getOrganizationId() !== origin.organizationId
	)
		return false
	const principal = RequestContext.currentApiPrincipal()
	if (!context[authentication]?.(context, principal)) return false
	if (!principal) return origin.authenticationType === 'user' && user.type === UserType.USER
	if (principal.principalType !== origin.authenticationType) return false
	return (
		user.type === UserType.USER &&
		principal.principalType === 'client_secret' &&
		principal.requestedUserId === origin.userId &&
		principal.requestedOrganizationId === origin.organizationId &&
		isEqual(origin.grantSource, principal.grantSource)
	)
}

/** Carry only the host-bound origin into a same-tenant, nested context. */
export function inheritRequestInitiator(parent: RequestContext | undefined) {
	const origin = parent?.initiator
	if (origin && origin.tenantId === RequestContext.currentTenantId()) bind(origin)
}

/** Execution identities have already been resolved against a trusted actor reference. */
export function bindExecutionInitiator(origin: IRequestInitiator | null, scope: ExecutionActorRef) {
	if (origin && origin.tenantId !== scope.tenantId) return
	bind(
		origin ?? {
			userId: scope.userId,
			tenantId: scope.tenantId,
			organizationId: scope.organizationId ?? null,
			authenticationType: scope.kind
		}
	)
}

/** Only credential-free attribution can cross a queue boundary. */
export const queuedInitiatorSchema = z
	.object({
		userId: z.string().min(1),
		tenantId: z.string().min(1),
		organizationId: z.string().min(1).nullable(),
		authenticationType: z.enum(['user', 'service', 'api_key', 'client_secret']),
		grantSource: clientSecretGrantSourceSchema.optional()
	})
	.strict()
	.transform(
		({ userId, tenantId, organizationId, authenticationType, grantSource }): IRequestInitiator => ({
			userId,
			tenantId,
			organizationId,
			authenticationType,
			...(grantSource ? { grantSource } : {})
		})
	)

export function bindQueuedInitiator(origin: IRequestInitiator) {
	if (origin.grantSource) Object.freeze(origin.grantSource)
	bind(origin)
}
