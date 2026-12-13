import { ExecutionContext, ForbiddenException, SetMetadata } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { getPrincipalResourceId, type IUser } from '@xpert-ai/contracts'
import { PERMISSIONS_METADATA } from '@xpert-ai/server-common'
import type { AuthorizationService } from '../../authorization/authorization.service'
import { RESOURCE_ACTION_METADATA, type ActionKey } from '../../authorization/model'
import { requiresResourceAuthorization, resolveResourcePrincipal } from './credential-access.policy'
import { clearRequestAuthorization, recordRequestAuthorization } from './request-authorization.context'

const RESOURCE_ENDPOINT_PERMISSION = Symbol('resourceEndpointPermission')

/** Scoped endpoint permission for routes where members are checked by a resource ACL. */
export const ResourceEndpointPermission = (permission: string): MethodDecorator =>
	SetMetadata(RESOURCE_ENDPOINT_PERMISSION, permission)

export function endpointPermissions(reflector: Reflector, context: ExecutionContext, user?: IUser | null) {
	const handler = context.getHandler()
	const permissions = reflector.getAllAndOverride<string[]>(PERMISSIONS_METADATA, [handler, context.getClass()])
	if (!requiresResourceAuthorization(user)) return permissions
	const scoped = reflector.get<string>(RESOURCE_ENDPOINT_PERMISSION, handler)
	// Missing or conflicting permission declarations cannot authorize a resource-bound request.
	if (scoped === undefined) return permissions ?? []
	return permissions === undefined ? [scoped] : []
}

type ResourceRequest = {
	user?: IUser
	method: string
	params?: Record<string, string>
	headers?: object
	query?: object
}

export async function authorizeResourceRequest(
	context: ExecutionContext,
	reflector: Reflector,
	authorization?: AuthorizationService
): Promise<void> {
	const request = context.switchToHttp().getRequest<ResourceRequest>()
	clearRequestAuthorization(request)
	const subject = resolveResourcePrincipal(request)
	if (!subject) return

	const handler = context.getHandler()
	const controller = context.getClass()
	const permissions = endpointPermissions(reflector, context, subject)
	const action = reflector.get<ActionKey>(RESOURCE_ACTION_METADATA, handler)
	const resource = subject.resourceScope
	if (
		!authorization ||
		!resource ||
		typeof action !== 'string' ||
		!action ||
		!request.method ||
		permissions?.length !== 1 ||
		!permissions[0]
	)
		throw new ForbiddenException()

	const endpointPermission = permissions[0]
	const params = Object.freeze({ ...request.params })
	const grant = await authorization.authorize({
		subject,
		resource,
		action,
		context: {
			organizationId: subject.requestedOrganizationId ?? null,
			http: {
				method: request.method,
				endpointPermission,
				params,
				queryKeys: Object.keys(request.query ?? {}),
				headerNames: Object.keys(request.headers ?? {})
			}
		}
	})
	if (
		!grant.allowed ||
		!grant.permission ||
		request.user !== subject ||
		subject.resourceScope !== resource ||
		grant.resourceId !== getPrincipalResourceId(resource)
	)
		throw new ForbiddenException()

	recordRequestAuthorization(request, {
		grant: Object.freeze({ ...grant, permission: grant.permission }),
		action,
		params,
		subject,
		resource,
		controller,
		handler,
		endpointPermission
	})
}
