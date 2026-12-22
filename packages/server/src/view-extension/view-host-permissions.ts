import { isDeepStrictEqual } from 'node:util'
import { ForbiddenException } from '@nestjs/common'
import type { XpertViewHostContext, XpertViewRuntimeScopeInput } from '@xpert-ai/contracts'
import type {
	RestrictedViewAccess,
	RestrictedViewPresentation,
	ViewAuthorization,
	ViewHostPermissions,
	ViewHostResolutionOptions
} from './host-definition.interface'

// Only the platform binds these decisions. Providers receive a serializable context, never the policy.
const permissions = new WeakMap<XpertViewHostContext, ViewHostPermissions>()

export function bindHostPermissions<T extends XpertViewHostContext>(context: T, access: ViewHostPermissions) {
	permissions.set(context, access)
	return context
}

export function hostPermissions(context?: XpertViewHostContext) {
	return context && permissions.get(context)
}

// A missing optional selector may also arrive as null. Never discard an extra non-null selector.
function selectors(scope: Readonly<XpertViewRuntimeScopeInput>) {
	const entries = Object.entries(scope).filter(([, value]) => value != null)
	if (!entries.length || entries.some(([, value]) => typeof value !== 'string' || !value.trim()))
		throw new ForbiddenException()
	return Object.fromEntries(entries)
}

export function assertRestrictedViewAccess(
	access: RestrictedViewAccess,
	grant?: ViewAuthorization,
	options?: ViewHostResolutionOptions
) {
	if (options?.isDraft || !access.views.length) throw new ForbiddenException()
	const requested = options?.runtimeScope
	const approved = access.authorizedScope
	if (!requested && !approved) return
	if (
		!grant ||
		!requested ||
		!approved ||
		access.views.some((view) => !view.plugin) ||
		!isDeepStrictEqual(selectors(requested), selectors(approved))
	)
		throw new ForbiddenException()
}

/** Expose only display fields. The grant, selectors and dispatch callback stay on the server. */
export function restrictedViewContext(presentation?: RestrictedViewPresentation) {
	const features = presentation?.capabilities?.features
	return {
		hostState: { ...presentation?.hostState, restricted: true },
		...(features && { capabilities: { features: [...features] } })
	}
}
