import { ForbiddenException } from '@nestjs/common'
import {
	SecretTokenBindingType,
	UserType,
	type XpertExtensionViewManifest,
	type XpertViewHostContext
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ViewHostTarget, ViewOperations } from './view-operations'
import type { AuthorizationService } from '../authorization/authorization.service'
import {
	isPublicVisitorSession,
	requiresHostScopeAuthorization,
	requiresResourceAuthorization
} from '../shared/guards/credential-access.policy'
import { getRequestAuthorization } from '../shared/guards/request-authorization.context'

export function currentViewVisitor() {
	const principal = RequestContext.currentApiPrincipal()
	if (!requiresResourceAuthorization(principal)) return null
	if (
		!isPublicVisitorSession(principal) ||
		principal.type !== UserType.COMMUNICATION ||
		principal.isActive === false ||
		!principal.id ||
		!principal.clientSecretId ||
		!principal.tenantId ||
		principal.id !== RequestContext.currentUserId() ||
		principal.tenantId !== RequestContext.currentTenantId() ||
		(principal.requestedOrganizationId ?? null) !== (RequestContext.getOrganizationId() ?? null) ||
		!principal.resourceScope
	)
		throw new ForbiddenException()
	return principal
}

/** Only the guard's decision for this request and actor can authorize a scoped View. */
export function currentViewAuthorization() {
	const visitor = currentViewVisitor()
	if (!visitor) return undefined
	const decision = getRequestAuthorization(RequestContext.currentRequest())
	if (!decision || decision.subject !== visitor) throw new ForbiddenException()
	return decision
}

export type ViewRequest =
	| { action: typeof ViewOperations.ListSlot; slot: string }
	| {
			action:
				| typeof ViewOperations.ReadPreview
				| typeof ViewOperations.ReadData
				| typeof ViewOperations.ReadEntry
				| typeof ViewOperations.ReadManifest
				| typeof ViewOperations.ReadLocalDraftBinding
			viewKey: string
	  }
	| { action: typeof ViewOperations.ReadParameterOptions; viewKey: string; parameterKey: string }
	| {
			action: typeof ViewOperations.ExecuteAction | typeof ViewOperations.ExecuteFileAction
			viewKey: string
			actionKey: string
	  }

/** Check the original route before slot aliases or provider-specific keys are resolved. */
export async function authorizeViewRequest(
	hostType: string,
	hostId: string,
	request?: ViewRequest,
	authorization?: AuthorizationService
) {
	const principal = RequestContext.currentApiPrincipal()
	if (requiresHostScopeAuthorization(principal)) {
		if (
			!authorization ||
			principal?.principalType !== 'client_secret' ||
			!principal.resourceScope ||
			principal.id !== RequestContext.currentUserId() ||
			principal.tenantId !== RequestContext.currentTenantId()
		)
			throw new ForbiddenException()
		const decision = await authorization.assertAllowed({
			subject: principal,
			resource: principal.resourceScope,
			action: ViewOperations.ReadHost,
			context: {
				organizationId: RequestContext.getOrganizationId() ?? null,
				access: new ViewHostTarget(hostType, hostId)
			}
		})
		if (decision.resourceId !== hostId) throw new ForbiddenException()
		// The binding only narrows the target. Continue through the ordinary host ACL and role checks.
		return undefined
	}
	const decision = currentViewAuthorization()
	if (!decision) return undefined
	const { grant, params, action } = decision
	// File routes carry the View key in the owner-checked session, not the URL.
	// Exact project and provider binding are checked by the restricted host.
	if (request?.action === ViewOperations.ReadPreview && action === request.action) {
		if (hostType !== 'agent' || grant.resourceId !== hostId || grant.role !== 'visitor' || !request.viewKey)
			throw new ForbiddenException()
		return grant
	}
	if (
		!request ||
		grant.resourceId !== hostId ||
		params.hostType !== hostType ||
		params.hostId !== hostId ||
		action !== request.action ||
		('slot' in request && request.slot !== params.slot) ||
		('viewKey' in request && request.viewKey !== params.viewKey) ||
		('actionKey' in request && request.actionKey !== params.actionKey) ||
		('parameterKey' in request && request.parameterKey !== params.parameterKey)
	)
		throw new ForbiddenException()
	return grant
}

export function viewAccessAllowed(access: XpertExtensionViewManifest['access']): boolean {
	return access?.publicVisitor !== 'deny' || !currentViewVisitor()
}

export function viewPermissionsAllowed(permissions?: string[], context?: XpertViewHostContext): boolean {
	const decision = currentViewAuthorization()
	if (decision) {
		const {
			subject,
			grant: { resourceId, permission },
			params
		} = decision
		return (
			!!context &&
			context.hostId === resourceId &&
			// File preview routes resolve the assistant from the authorized session, without a host route parameter.
			(decision.action === ViewOperations.ReadPreview
				? params.hostType === undefined &&
					context.hostType === 'agent' &&
					decision.grant.role === 'visitor' &&
					subject.clientSecretBindingType === SecretTokenBindingType.PUBLIC_WORKBENCH &&
					subject.grantSource?.kind === 'project' &&
					!!subject.grantSource.projectId
				: params.hostType === context.hostType) &&
			context.userId === subject.id &&
			context.tenantId === subject.tenantId &&
			(context.organizationId ?? null) === (subject.requestedOrganizationId ?? null) &&
			(permissions ?? []).every((value) => value === permission && context.permissions?.includes(value))
		)
	}
	return (
		!permissions?.length ||
		(RequestContext.hasPermissions(permissions, false) &&
			(!context?.permissions || permissions.every((permission) => context.permissions.includes(permission))))
	)
}
