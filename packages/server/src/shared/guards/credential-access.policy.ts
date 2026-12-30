import { ForbiddenException } from '@nestjs/common'
import {
	type ApiPrincipalResourceScope,
	type IApiPrincipal,
	type IUser,
	SecretTokenBindingType,
	UserType
} from '@xpert-ai/contracts'

export type PublicVisitor = IApiPrincipal & {
	principalType: 'client_secret'
	clientSecretBindingType:
		| SecretTokenBindingType.PUBLIC
		| SecretTokenBindingType.PUBLIC_XPERT
		| SecretTokenBindingType.PUBLIC_WORKBENCH
}

function hasPublicBinding(user?: IUser | null): boolean {
	return (
		!!user &&
		'clientSecretBindingType' in user &&
		(user.clientSecretBindingType === SecretTokenBindingType.PUBLIC ||
			user.clientSecretBindingType === SecretTokenBindingType.PUBLIC_WORKBENCH ||
			user.clientSecretBindingType === SecretTokenBindingType.PUBLIC_XPERT)
	)
}

export function isPublicVisitorSession(user?: IUser | null): user is PublicVisitor {
	return !!user && 'principalType' in user && user.principalType === 'client_secret' && hasPublicBinding(user)
}

export function hasPublicResourceScope(
	user: IUser | null | undefined,
	kind: ApiPrincipalResourceScope['kind']
): boolean {
	return isPublicVisitorSession(user) && user.resourceScope?.kind === kind
}

// Decide from the binding before validating the principal. A malformed restricted credential
// must never fall through to role grants. An ordinary credential can also have a resource scope.
export function requiresResourceAuthorization(user?: IUser | null): boolean {
	return hasPublicBinding(user)
}

/** A bound host is an additional constraint on the actor's own permissions. */
export function requiresHostScopeAuthorization(user?: IUser | null): boolean {
	return (
		!!user &&
		'clientSecretBindingType' in user &&
		user.clientSecretBindingType === SecretTokenBindingType.ENTERPRISE_XPERT
	)
}

export function isEnterpriseSession(user?: IUser | null): user is IApiPrincipal & {
	principalType: 'client_secret'
	clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT
} {
	return (
		!!user &&
		'principalType' in user &&
		user.principalType === 'client_secret' &&
		requiresHostScopeAuthorization(user)
	)
}

/** Only called after Passport and explicit route admission have verified the stored binding. */
export function resolveResourcePrincipal(request: { user?: IUser }): IApiPrincipal | undefined {
	const identity = request.user
	if (!requiresResourceAuthorization(identity)) return
	if (
		!isPublicVisitorSession(identity) ||
		identity.type !== UserType.COMMUNICATION ||
		identity.isActive === false ||
		!identity.id ||
		!identity.tenantId ||
		!identity.clientSecretId ||
		(identity.clientSecretExpiresAt && !(new Date(identity.clientSecretExpiresAt).getTime() > Date.now()))
	)
		throw new ForbiddenException()

	if (identity.clientSecretBindingType === SecretTokenBindingType.PUBLIC_XPERT) {
		const subject: PublicVisitor = { ...identity, clientSecretBindingType: SecretTokenBindingType.PUBLIC }
		request.user = subject
		return subject
	}
	return identity
}
