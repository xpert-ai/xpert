// Passport owns credential validation and checks the returned identity against the persisted binding.
// Domain resolvers run before a request principal exists and cannot select the caller's tenant or user.
import { Injectable, UnauthorizedException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { PassportStrategy } from '@nestjs/passport'
import {
	API_PRINCIPAL_USER_ID_HEADER,
	ApiKeyBindingType,
	IApiPrincipal,
	ISecretToken,
	SecretTokenBindingType
} from '@xpert-ai/contracts'
import { IncomingMessage } from 'http'
import { Strategy } from 'passport'
import { EntityNotFoundError } from 'typeorm'
import { ApiKeyService } from '../api-key/api-key.service'
import {
	applyRequestedOrganizationScopeHeaders,
	resolveApiKeyRequestedOrganizationId
} from '../api-key/api-key-principal'
import { SecretTokenService } from './secret-token.service'
import { ClientSecretDiagnostics, clientSecretDiagnostics } from './client-secret-diagnostics'
import { matchesCredentialBinding, verifiedCredentialBinding } from './verified-credential-binding'
import { ResolveClientSecretPrincipalQuery } from './queries/index'

@Injectable()
export class SecretTokenStrategy extends PassportStrategy(Strategy, 'client-secret') {
	constructor(
		private readonly secretTokenService: SecretTokenService,
		private readonly apiKeyService: ApiKeyService,
		private readonly queries: QueryBus
	) {
		super()
	}

	validate(): unknown {
		throw new Error('Method not implemented.')
	}

	authenticate(req: IncomingMessage, _options: { session: boolean }) {
		const diagnostics = clientSecretDiagnostics(req)
		let token = req.headers['x-client-secret'] as string
		if (!token) {
			const authHeader = req.headers['authorization']
			if (!authHeader || !authHeader.startsWith('Bearer ')) {
				const error = new UnauthorizedException('Authorization header not provided or invalid')
				diagnostics.fail(error, 401)
				return this.fail(error)
			}

			token = authHeader.split(' ')[1]
		}

		this.resolvePrincipal(token, resolveApiKeyRequestedOrganizationId(req), diagnostics)
			.then((principal) => {
				if (principal.clientSecretBindingType !== SecretTokenBindingType.API_KEY) {
					req.headers['tenant-id'] = principal.tenantId
					delete req.headers[API_PRINCIPAL_USER_ID_HEADER]
				}
				applyRequestedOrganizationScopeHeaders(req, principal.requestedOrganizationId)
				this.success(principal)
			})
			.catch((error) => {
				diagnostics.fail(error, 401)
				this.error(new UnauthorizedException())
			})
	}

	private async resolvePrincipal(
		token: string,
		requestedOrganizationId: string | null,
		diagnostics: ClientSecretDiagnostics
	): Promise<IApiPrincipal> {
		const secretToken = await this.secretTokenService.findBySecret(token)
		diagnostics.credentialId = secretToken?.id
		diagnostics.stage = 'credential_validation'

		if (!secretToken?.validUntil || secretToken.validUntil <= new Date() || secretToken.expired) {
			diagnostics.reason = !secretToken ? 'not_found' : !secretToken.validUntil ? 'invalid' : 'expired'
			throw new UnauthorizedException('Token expired')
		}

		// Only legacy untyped credentials and explicit API_KEY bindings reference an API key.
		if (secretToken.type != null && secretToken.type !== SecretTokenBindingType.API_KEY) {
			diagnostics.stage = 'principal'
			return this.resolveBoundPrincipal(secretToken, diagnostics)
		}
		diagnostics.stage = 'api_key'
		const { record: apiKey, error: lookupError } = await this.apiKeyService.findOneOrFailByIdString(
			secretToken.entityId,
			{
				relations: ['createdBy', 'user']
			}
		)
		if (apiKey) {
			if (apiKey.type === ApiKeyBindingType.USER) {
				diagnostics.reason = 'scope_denied'
				throw new UnauthorizedException()
			}
			if (apiKey.validUntil && apiKey.validUntil <= new Date()) {
				diagnostics.reason = 'expired'
				throw new UnauthorizedException('ApiKey expired')
			}
			await this.apiKeyService.recordUse(apiKey)
		} else {
			diagnostics.reason = lookupError instanceof EntityNotFoundError ? 'not_found' : 'internal_error'
		}

		if (!apiKey || !secretToken.createdById) throw new UnauthorizedException()
		diagnostics.stage = 'principal'
		const principal = await this.apiKeyService.resolvePrincipal(apiKey, {
			requestedUserId: secretToken.createdById,
			requestedOrganizationId,
			principalType: 'client_secret'
		})
		principal.clientSecretBindingType = SecretTokenBindingType.API_KEY
		principal.clientSecretId = secretToken.id ?? null
		return principal
	}

	private async resolveBoundPrincipal(
		secretToken: ISecretToken,
		diagnostics: ClientSecretDiagnostics
	): Promise<IApiPrincipal> {
		const binding = verifiedCredentialBinding(secretToken)
		const principal = await this.queries.execute(new ResolveClientSecretPrincipalQuery(binding))
		if (!matchesCredentialBinding(binding, principal)) {
			diagnostics.reason = 'scope_denied'
			throw new UnauthorizedException()
		}
		return principal
	}
}
