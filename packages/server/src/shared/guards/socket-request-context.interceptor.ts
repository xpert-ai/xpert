// WebSocket messages bypass HTTP middleware. Only attach this interceptor to
// guarded gateways whose Passport strategy authenticates the handshake per message.
import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common'
import type { IUser } from '@xpert-ai/contracts'
import { defer, Observable } from 'rxjs'
import { runWithAuthenticatedRequestContext } from '../../core/context/platform-request-context'

interface AuthenticatedSocket {
	handshake: {
		user?: IUser
		headers: { 'organization-id'?: string | string[] }
		auth?: { organizationId?: unknown }
	}
}

@Injectable()
export class SocketRequestContextInterceptor implements NestInterceptor {
	intercept(context: ExecutionContext, next: CallHandler) {
		const { user, headers, auth } = context.switchToWs().getClient<AuthenticatedSocket>().handshake
		const organizationId = headers?.['organization-id'] ?? auth?.organizationId
		const request = {
			user,
			headers: {
				...(user?.tenantId ? { 'tenant-id': user.tenantId } : {}),
				...(typeof organizationId === 'string' ? { 'organization-id': organizationId } : {})
			}
		}
		return new Observable((subscriber) =>
			runWithAuthenticatedRequestContext(request, () => defer(() => next.handle()).subscribe(subscriber))
		)
	}
}
