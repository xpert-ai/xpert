// Credential restrictions belong to the platform, never to individual View providers.
// These grants narrow host/resource authorization; they cannot replace it.
import { ForbiddenException } from '@nestjs/common'
import {
	AGENT_WORKBENCH_SLOT,
	AIPermissionsEnum,
	PermissionsEnum,
	UserType,
	type XpertExtensionViewManifest,
	type XpertViewHostContext
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { isPublicVisitorSession } from '../shared/guards/public-visitor-access.policy'
import type { ViewHostResolutionOptions } from './host-definition.interface'

type ViewActorAccess = {
	publishedOnly: boolean
	allowDrafts: boolean
	allowProjects: boolean
	conversationOwnerId?: string
	allowedSlots?: readonly string[]
}

function publicViewPrincipal() {
	const principal = RequestContext.currentApiPrincipal()
	if (!isPublicVisitorSession(principal)) return null
	if (
		principal.type !== UserType.COMMUNICATION ||
		principal.isActive === false ||
		!principal.id ||
		!principal.clientSecretId ||
		!principal.tenantId ||
		principal.id !== RequestContext.currentUserId() ||
		principal.tenantId !== RequestContext.currentTenantId() ||
		(principal.requestedOrganizationId ?? null) !== (RequestContext.getOrganizationId() ?? null) ||
		principal.resourceScope?.kind !== 'assistant' ||
		!principal.resourceScope.xpertId
	)
		throw new ForbiddenException()
	return principal
}

export function currentViewActorAccess(): ViewActorAccess {
	const principal = publicViewPrincipal()
	return principal
		? {
				publishedOnly: true,
				allowDrafts: false,
				allowProjects: false,
				conversationOwnerId: principal.id,
				allowedSlots: [AGENT_WORKBENCH_SLOT]
			}
		: { publishedOnly: false, allowDrafts: true, allowProjects: true }
}

export function authorizeViewHost(hostType: string, hostId: string, options?: ViewHostResolutionOptions) {
	const principal = publicViewPrincipal()
	if (
		principal &&
		(hostType !== 'agent' ||
			principal.resourceScope?.kind !== 'assistant' ||
			principal.resourceScope.xpertId !== hostId ||
			options?.isDraft ||
			options?.runtimeScope?.projectId)
	)
		throw new ForbiddenException()
	return currentViewActorAccess()
}

export function assistantViewPermissions(canAuthor: boolean): string[] {
	if (publicViewPrincipal()) return [AIPermissionsEnum.CHAT_VIEW]
	const current = RequestContext.currentUser()
	return (current?.role?.rolePermissions ?? [])
		.filter(({ enabled }) => enabled)
		.map(({ permission }) => permission)
		.filter((permission) => permission && (permission !== AIPermissionsEnum.XPERT_EDIT || canAuthor))
		.filter(
			(permission) =>
				current?.type === UserType.USER ||
				![PermissionsEnum.ALL_ORG_EDIT, PermissionsEnum.SUPER_ADMIN_EDIT].some((value) => value === permission)
		)
}

export function viewAccessAllowed(access: XpertExtensionViewManifest['access']): boolean {
	return access?.publicVisitor !== 'deny' || !publicViewPrincipal()
}

export function viewPermissionsAllowed(permissions?: string[], context?: XpertViewHostContext): boolean {
	const principal = publicViewPrincipal()
	if (principal) {
		return (
			!!context &&
			context.hostType === 'agent' &&
			principal.resourceScope?.kind === 'assistant' &&
			context.hostId === principal.resourceScope.xpertId &&
			context.userId === principal.id &&
			context.tenantId === principal.tenantId &&
			(context.organizationId ?? null) === (principal.requestedOrganizationId ?? null) &&
			(permissions ?? []).every((permission) => permission === AIPermissionsEnum.CHAT_VIEW) &&
			(!context.permissions ||
				(permissions ?? []).every((permission) => context.permissions.includes(permission)))
		)
	}
	return (
		!permissions?.length ||
		(RequestContext.hasPermissions(permissions, false) &&
			(!context?.permissions || permissions.every((permission) => context.permissions.includes(permission))))
	)
}
