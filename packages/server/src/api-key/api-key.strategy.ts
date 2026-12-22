import { Injectable, UnauthorizedException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { PassportStrategy } from '@nestjs/passport'
import { IncomingMessage } from 'http'
import { Strategy } from 'passport'
import {
	applyRequestedOrganizationScopeHeaders,
	resolveApiKeyRequestedOrganizationId,
	resolveApiKeyRequestedUserId
} from './api-key-principal'
import { ApiKeyService } from './api-key.service'
import { UseApiKeyQuery } from './queries'

// Personal credentials authenticate as the human, while credential issuance still requires a login.
const personalRequests = new WeakSet<IncomingMessage>()
export function isPersonalApiKeyRequest(request: IncomingMessage) {
	return personalRequests.has(request)
}

@Injectable()
export class ApiKeyStrategy extends PassportStrategy(Strategy, 'api-key') {
	constructor(
		private readonly queryBus: QueryBus,
		private readonly apiKeyService: ApiKeyService
	) {
		super()
	}

	validate(...args: any[]): unknown {
		throw new Error('Method not implemented.')
	}

	authenticate(req: IncomingMessage, options: { session: boolean }) {
		let token = req.headers['x-api-key']
		if (!token) {
			const authHeader = req.headers['authorization']
			if (!authHeader || !authHeader.startsWith('Bearer ')) {
				return this.fail(new UnauthorizedException('Authorization header not provided or invalid'))
			}

			token = authHeader.split(' ')[1]
		}
		if (typeof token !== 'string' || !token) {
			return this.fail(401)
		}

		const requestedUserId = resolveApiKeyRequestedUserId(req)
		const requestedOrganizationId = resolveApiKeyRequestedOrganizationId(req)

		this.validateToken(token)
			.then(async (apiKey) => {
				if (apiKey.prefix != null) {
					// Keep the requested organization while restoring the fixed human owner.
					const user = this.apiKeyService.resolvePersonalUser(apiKey, requestedUserId)
					personalRequests.add(req)
					return this.success(user)
				}

				const principal = await this.apiKeyService.resolvePrincipal(apiKey, {
					requestedUserId,
					requestedOrganizationId
				})
				applyRequestedOrganizationScopeHeaders(req, principal?.requestedOrganizationId)
				this.success(principal)
			})
			.catch((err) => {
				// console.error(err)
				return this.error(new UnauthorizedException('Unauthorized', err.message))
			})
	}

	async validateToken(token: string) {
		return await this.queryBus.execute(new UseApiKeyQuery(token))
	}
}
