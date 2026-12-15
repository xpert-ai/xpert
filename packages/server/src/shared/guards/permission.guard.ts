import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { IUser } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { endpointPermissions } from './request-authorization.service'
import { evaluatePermissions } from './permission-policy'

/** Compatibility adapter for existing routes; shares the post-authentication interceptor's policy. */
@Injectable()
export class PermissionGuard implements CanActivate {
	private readonly logger = new Logger(PermissionGuard.name)
	constructor(private readonly reflector: Reflector) {}

	canActivate(context: ExecutionContext): boolean {
		const request = context.switchToHttp().getRequest<{ user?: IUser } | undefined>()
		const user = request?.user ?? RequestContext.currentUser()
		const decision = evaluatePermissions(user, endpointPermissions(this.reflector, context, user), context)
		if (decision.allowed === false)
			this.logger.debug({
				event: 'authorization_denied',
				reason: decision.reason,
				controller: context.getClass().name,
				handler: context.getHandler().name
			})
		return decision.allowed
	}
}
