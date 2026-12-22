// Runs after authentication, including route-local API-key and client-secret guards.
// Endpoints without permission metadata retain the global authentication policy.
import { bindAuthenticatedInitiator } from '../../core/context/request-initiator'
import {
	CallHandler,
	ExecutionContext,
	ForbiddenException,
	Injectable,
	Logger,
	NestInterceptor,
	Optional
} from '@nestjs/common'
import type { Response } from 'express'
import { Reflector } from '@nestjs/core'
import { from, switchMap } from 'rxjs'
import { AuthorizationService, RESOURCE_ACTION_METADATA } from '../../authorization/index'
import { type IApiPrincipal, type IUser, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { evaluatePermissions } from './permission-policy'
import { getEndpointAuthorization } from './request-authorization.context'
import { endpointPermissions } from './request-authorization.service'

@Injectable()
export class EndpointPermissionInterceptor implements NestInterceptor {
	private readonly logger = new Logger(EndpointPermissionInterceptor.name)
	constructor(
		private readonly reflector: Reflector,
		@Optional() private readonly authorization?: AuthorizationService
	) {}

	intercept(context: ExecutionContext, next: CallHandler) {
		const request = context.switchToHttp().getRequest<{ user?: IUser }>()
		// Route-local Passport guards have completed, including endpoints without permission metadata.
		if (request.user && request === RequestContext.currentRequest()) bindAuthenticatedInitiator()
		const user = request.user ?? RequestContext.currentUser()
		const permissions = endpointPermissions(this.reflector, context, user)
		if (user && 'principalType' in user) {
			const principal = user as IApiPrincipal
			if (principal.apiKey && principal.resourceScope) {
				// Human grants remain necessary. A technical account needs a domain decision for this exact endpoint.
				if (
					!this.authorization ||
					permissions?.length !== 1 ||
					(principal.type !== UserType.COMMUNICATION &&
						!evaluatePermissions(principal, permissions, context).allowed)
				)
					return this.denied()
				const http = context.switchToHttp().getRequest()
				return from(
					this.authorization.assertAllowed({
						subject: principal,
						resource: principal.resourceScope,
						action: 'credential.access',
						context: {
							organizationId: principal.requestedOrganizationId ?? null,
							access: this.reflector.get(RESOURCE_ACTION_METADATA, context.getHandler()),
							http: {
								method: http.method,
								endpointPermission: permissions[0],
								params: http.params ?? {},
								queryKeys: Object.keys(http.query ?? {}),
								headerNames: Object.keys(http.headers ?? {})
							}
						}
					})
				).pipe(switchMap(() => next.handle()))
			}
		}
		if (permissions === undefined) return next.handle()
		const handler = context.getHandler(),
			controller = context.getClass()
		const isPublic = this.reflector.getAllAndOverride<boolean>('isPublic', [handler, controller])
		if (!user && isPublic) return next.handle()
		const decision = evaluatePermissions(user, permissions, context)
		if (decision.allowed === false) {
			this.logger.debug({
				event: 'authorization_denied',
				reason: decision.reason,
				controller: controller.name,
				handler: handler.name
			})
			this.denied()
		}
		const cacheControl = getEndpointAuthorization(context)?.grant.cacheControl
		if (cacheControl) {
			context.switchToHttp().getResponse<Response>().setHeader('Cache-Control', cacheControl)
		}
		return next.handle()
	}

	private denied(): never {
		throw new ForbiddenException({
			code: 'permission_denied',
			message: t('server-ai:Error.EndpointPermissionDenied', {
				defaultValue: 'You do not have permission to perform this operation.'
			})
		})
	}
}
