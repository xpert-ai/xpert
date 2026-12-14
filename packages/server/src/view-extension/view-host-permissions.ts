import type { XpertViewHostContext } from '@xpert-ai/contracts'
import type { ViewHostPermissions } from './host-definition.interface'

// Only the platform binds these decisions. Providers receive a serializable context, never the policy.
const permissions = new WeakMap<XpertViewHostContext, ViewHostPermissions>()

export function bindHostPermissions<T extends XpertViewHostContext>(context: T, access: ViewHostPermissions) {
	permissions.set(context, access)
	return context
}

export function hostPermissions(context?: XpertViewHostContext) {
	return context && permissions.get(context)
}
