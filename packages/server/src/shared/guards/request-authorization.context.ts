import type { ExecutionContext } from '@nestjs/common'
import { getPrincipalResourceId, type ApiPrincipalResourceScope, type IApiPrincipal } from '@xpert-ai/contracts'
import type { ActionKey, AuthorizationDecision } from '../../authorization/model'

export type RequestAuthorizationDecision = Readonly<{
	grant: Readonly<Extract<AuthorizationDecision, { allowed: true }> & { permission: string }>
	action: ActionKey
	params: Readonly<Record<string, string | undefined>>
	subject: IApiPrincipal
	resource: ApiPrincipalResourceScope
	handler: ReturnType<ExecutionContext['getHandler']>
	controller: ReturnType<ExecutionContext['getClass']>
	endpointPermission: string
}>

// Only the original request can carry a grant. Keep the writer internal to the HTTP authorization layer.
const decisions = new WeakMap<object, RequestAuthorizationDecision>()

export function clearRequestAuthorization(request: object) {
	decisions.delete(request)
}

export function recordRequestAuthorization(request: object, decision: RequestAuthorizationDecision) {
	decisions.set(request, Object.freeze(decision))
}

export function getRequestAuthorization(request?: object): RequestAuthorizationDecision | undefined {
	if (!request || !('user' in request)) return
	const decision = decisions.get(request)
	if (!decision || decision.subject !== request.user || decision.resource !== decision.subject.resourceScope) return
	return getPrincipalResourceId(decision.resource) === decision.grant.resourceId ? decision : undefined
}

export function getEndpointAuthorization(context: ExecutionContext): RequestAuthorizationDecision | undefined {
	const decision = getRequestAuthorization(context.switchToHttp().getRequest())
	return decision && decision.handler === context.getHandler() && decision.controller === context.getClass()
		? decision
		: undefined
}
