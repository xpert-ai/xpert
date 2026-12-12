import { ExecutionContext, ForbiddenException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import {
	AIPermissionsEnum,
	type IApiPrincipal,
	type IUser,
	SecretTokenBindingType,
	UserType
} from '@xpert-ai/contracts'
import { PERMISSIONS_METADATA } from '@xpert-ai/server-common'

const verifiedPublicVisitor = Symbol('verifiedPublicVisitor')
type PublicVisitor = IApiPrincipal & {
	principalType: 'client_secret'
	clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT
}
type ChatRequest = { user?: IUser; [verifiedPublicVisitor]?: PublicVisitor }

export function isPublicVisitorSession(user?: IUser | null): user is PublicVisitor {
	return (
		!!user &&
		'principalType' in user &&
		user.principalType === 'client_secret' &&
		'clientSecretBindingType' in user &&
		user.clientSecretBindingType === SecretTokenBindingType.PUBLIC_XPERT
	)
}

/** Called after authentication and route binding; resource authorization remains with domain services. */
export function authorizePublicVisitorRequest(context: ExecutionContext, reflector: Reflector): void {
	const request = context.switchToHttp().getRequest<ChatRequest>()
	delete request[verifiedPublicVisitor]
	const visitor = request.user
	if (!isPublicVisitorSession(visitor)) return

	const permissions = reflector.getAllAndOverride<string[]>(PERMISSIONS_METADATA, [
		context.getHandler(),
		context.getClass()
	])
	if (
		permissions?.length !== 1 ||
		permissions[0] !== AIPermissionsEnum.CHAT_VIEW ||
		visitor.type !== UserType.COMMUNICATION ||
		visitor.isActive === false ||
		!visitor.id ||
		!visitor.tenantId ||
		!visitor.clientSecretId ||
		visitor.resourceScope?.kind !== 'assistant' ||
		!visitor.resourceScope.xpertId?.trim()
	)
		throw new ForbiddenException()
	request[verifiedPublicVisitor] = visitor
}

export function getVerifiedPublicVisitor(request?: ChatRequest): PublicVisitor | undefined {
	return request?.[verifiedPublicVisitor]
}
