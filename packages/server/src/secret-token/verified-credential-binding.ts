import { UnauthorizedException } from '@nestjs/common'
import {
	getPrincipalResourceId,
	type IApiPrincipal,
	type ISecretToken,
	SecretTokenBindingType
} from '@xpert-ai/contracts'

/** Copy allowlisted binding fields only. Never pass the token, ORM relations or request headers to CQRS. */
export function verifiedCredentialBinding(record: ISecretToken) {
	const { id, type, entityId, createdById, tenantId, organizationId, validUntil } = record
	if (
		!type ||
		type === SecretTokenBindingType.API_KEY ||
		!Object.values(SecretTokenBindingType).includes(type) ||
		!id ||
		!entityId ||
		!createdById ||
		!tenantId ||
		record.expired ||
		!(validUntil instanceof Date) ||
		!(validUntil.getTime() > Date.now())
	) {
		throw new UnauthorizedException()
	}
	return Object.freeze({
		id,
		type,
		entityId,
		createdById,
		tenantId,
		organizationId: organizationId ?? null,
		expiresAt: validUntil.getTime(),
		metadata: Object.freeze({ grantSource: record.grantSource, enterpriseH5Scope: record.enterpriseH5Scope })
	})
}

export type VerifiedCredentialBinding = ReturnType<typeof verifiedCredentialBinding>

/** A resolver cannot change the credential's identity, audience id or lifetime. */
export function matchesCredentialBinding(
	binding: VerifiedCredentialBinding,
	principal: IApiPrincipal | null
): principal is IApiPrincipal {
	return (
		!!principal?.resourceScope &&
		principal.principalType === 'client_secret' &&
		principal.clientSecretBindingType === binding.type &&
		principal.clientSecretId === binding.id &&
		principal.id === binding.createdById &&
		principal.tenantId === binding.tenantId &&
		(principal.requestedOrganizationId ?? null) === binding.organizationId &&
		(principal.requestedUserId == null || principal.requestedUserId === binding.createdById) &&
		principal.clientSecretExpiresAt?.getTime() === binding.expiresAt &&
		binding.expiresAt > Date.now() &&
		getPrincipalResourceId(principal.resourceScope) === binding.entityId &&
		principal.isActive !== false
	)
}
