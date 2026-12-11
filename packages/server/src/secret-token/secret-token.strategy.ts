import { Injectable, UnauthorizedException } from '@nestjs/common'
import { PassportStrategy } from '@nestjs/passport'
import {
	ApiKeyBindingType,
	IApiKey,
	IApiPrincipal,
	ISecretToken,
	SecretTokenBindingType,
	UserType,
	clientSecretGrantSourceSchema
} from '@xpert-ai/contracts'
import { IncomingMessage } from 'http'
import { Strategy } from 'passport'
import { DataSource, EntityNotFoundError } from 'typeorm'
import { ApiKeyService } from '../api-key/api-key.service'
import {
	applyRequestedOrganizationScopeHeaders,
	buildApiKeyPrincipal,
	resolveApiKeyRequestedOrganizationId
} from '../api-key/api-key-principal'
import { UserService } from '../user'
import { SecretTokenService } from './secret-token.service'
import { ClientSecretDiagnostics, clientSecretDiagnostics } from './client-secret-diagnostics'

/**
 * The secretToken belongs to the user, but apiKey belongs to system.
 */
@Injectable()
export class SecretTokenStrategy extends PassportStrategy(Strategy, 'client-secret') {
	constructor(
		private readonly secretTokenService: SecretTokenService,
		private readonly apiKeyService: ApiKeyService,
		private readonly userService: UserService,
		private readonly dataSource: DataSource
	) {
		super()
	}

	validate(...args: any[]): unknown {
		throw new Error('Method not implemented.')
	}

	authenticate(req: IncomingMessage, options: { session: boolean }) {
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

		const requestedOrganizationId = resolveApiKeyRequestedOrganizationId(req)

		this.validateToken(token, diagnostics)
			.then(async ({ apiKey, secretToken }) => {
				diagnostics.stage = 'principal'
				// Resolve the principal from the explicit binding type. createdById is
				// shared provenance metadata and cannot tell API_KEY, USER_XPERT and
				// PUBLIC_XPERT grants apart.
				if (secretToken.type === SecretTokenBindingType.USER_CONVERSATION) {
					const principal = await this.resolveConversationPrincipal(secretToken)
					// Headers cannot widen the persisted tenant, organization or human binding.
					req.headers['tenant-id'] = principal.tenantId
					delete req.headers['x-principal-user-id']
					applyRequestedOrganizationScopeHeaders(req, principal.requestedOrganizationId)
					this.success(principal)
					return
				}
				if (this.isPublicXpertToken(secretToken)) {
					await this.assertPublicXpertScope(secretToken, diagnostics)
					const principal = await this.resolvePublicXpertPrincipal(secretToken)
					applyRequestedOrganizationScopeHeaders(req, principal?.requestedOrganizationId)
					this.success(principal)
					return
				}
				if (this.isUserXpertToken(secretToken)) {
					const principal = await this.resolveUserXpertPrincipal(secretToken)
					applyRequestedOrganizationScopeHeaders(req, principal?.requestedOrganizationId)
					this.success(principal)
					return
				}
				if (this.isEnterpriseXpertToken(secretToken)) {
					const principal = await this.resolveEnterpriseXpertPrincipal(secretToken, diagnostics)
					applyRequestedOrganizationScopeHeaders(req, principal?.requestedOrganizationId)
					this.success(principal)
					return
				}

				if (!secretToken?.createdById) {
					const error = new UnauthorizedException('Invalid token')
					diagnostics.fail(error, 401)
					return this.fail(error)
				}
				if (!apiKey) {
					diagnostics.stage = 'api_key'
					const error = new UnauthorizedException('Invalid token')
					diagnostics.fail(error, 401)
					return this.fail(error)
				}

				const principal = await this.apiKeyService.resolvePrincipal(apiKey, {
					requestedUserId: secretToken.createdById,
					requestedOrganizationId,
					principalType: 'client_secret'
				})
				principal.clientSecretBindingType = secretToken.type ?? SecretTokenBindingType.API_KEY
				principal.clientSecretId = secretToken.id ?? null
				applyRequestedOrganizationScopeHeaders(req, principal?.requestedOrganizationId)
				this.success(principal)
			})
			.catch((err) => {
				diagnostics.fail(err, 401)
				return this.error(new UnauthorizedException('Unauthorized', err.message))
			})
	}

	/** Authentication restores identity/audience only; opted-in domain routes recheck live membership. */
	private async resolveConversationPrincipal(secretToken: ISecretToken): Promise<IApiPrincipal> {
		if (!secretToken.entityId || !secretToken.tenantId || !secretToken.organizationId || !secretToken.createdById) {
			throw new UnauthorizedException()
		}
		const user = await this.userService.findOneByIdWithinTenant(secretToken.createdById, secretToken.tenantId, {
			relations: ['role', 'role.rolePermissions', 'employee']
		})
		if (user.type !== UserType.USER) throw new UnauthorizedException()
		return {
			...user,
			principalType: 'client_secret',
			clientSecretBindingType: SecretTokenBindingType.USER_CONVERSATION,
			clientSecretId: secretToken.id,
			clientSecretExpiresAt: secretToken.validUntil,
			resourceScope: { kind: 'conversation', conversationId: secretToken.entityId },
			requestedUserId: user.id,
			requestedOrganizationId: secretToken.organizationId
		}
	}

	private isPublicXpertToken(secretToken: ISecretToken) {
		return secretToken?.type === SecretTokenBindingType.PUBLIC_XPERT
	}

	private isUserXpertToken(secretToken: ISecretToken) {
		return secretToken?.type === SecretTokenBindingType.USER_XPERT
	}

	private isEnterpriseXpertToken(secretToken: ISecretToken) {
		return secretToken?.type === SecretTokenBindingType.ENTERPRISE_XPERT
	}

	/**
	 * Restore an interactive user delegation without loading a long-lived API
	 * key. The synthetic assistant binding supplies the resource scope expected
	 * by downstream authorization, while actingUser remains the real user for
	 * permissions and audit.
	 */
	private async resolveUserXpertPrincipal(secretToken: ISecretToken): Promise<IApiPrincipal> {
		if (!secretToken?.entityId || !secretToken.tenantId || !secretToken.createdById) {
			throw new UnauthorizedException('Invalid user xpert token')
		}

		const actingUser = await this.userService.findOneByIdWithinTenant(
			secretToken.createdById,
			secretToken.tenantId,
			{
				relations: ['role', 'role.rolePermissions', 'employee']
			}
		)
		// @deprecated Synthetic key retained for credential metadata compatibility only.
		// buildApiKeyPrincipal normalizes the audience; all resource checks use resourceScope.
		const apiKey = {
			id: secretToken.id,
			token: '',
			type: ApiKeyBindingType.ASSISTANT,
			entityId: secretToken.entityId,
			tenantId: secretToken.tenantId,
			organizationId: secretToken.organizationId ?? null,
			createdById: actingUser.id,
			userId: actingUser.id,
			user: actingUser
		} as IApiKey

		const principal = buildApiKeyPrincipal(apiKey, {
			actingUser,
			requestedUserId: actingUser.id,
			requestedOrganizationId: secretToken.organizationId ?? null,
			principalType: 'client_secret'
		})
		principal.grantSource =
			secretToken.grantSource == null ? null : clientSecretGrantSourceSchema.parse(secretToken.grantSource)
		principal.clientSecretBindingType = SecretTokenBindingType.USER_XPERT
		principal.clientSecretId = secretToken.id ?? null
		return principal
	}

	// Recheck on every authenticated request: old snapshots and revoked public
	// access must not remain usable for the rest of a credential's lifetime.
	private async assertPublicXpertScope(secretToken: ISecretToken, diagnostics: ClientSecretDiagnostics) {
		if (!secretToken.entityId || !secretToken.tenantId) throw new UnauthorizedException()
		const xpert = await this.dataSource
			.createQueryBuilder()
			.select('xpert.id', 'id')
			.from('xpert', 'xpert')
			.where('xpert.id = :xpertId', { xpertId: secretToken.entityId })
			.andWhere('xpert."tenantId" = :tenantId', { tenantId: secretToken.tenantId })
			.andWhere('xpert."organizationId" IS NOT DISTINCT FROM :organizationId', {
				organizationId: secretToken.organizationId ?? null
			})
			.andWhere('xpert.latest = true')
			.andWhere('xpert.active IS DISTINCT FROM false')
			.andWhere('xpert."deletedAt" IS NULL')
			.andWhere('xpert."publishAt" IS NOT NULL')
			.andWhere(`COALESCE((xpert.app)::jsonb ->> 'enabled', 'false') = 'true'`)
			.andWhere(`COALESCE((xpert.app)::jsonb ->> 'public', 'false') = 'true'`)
			.getRawOne<{ id: string }>()
		if (!xpert) {
			diagnostics.reason = 'scope_denied'
			throw new UnauthorizedException()
		}
	}

	private async resolvePublicXpertPrincipal(secretToken: ISecretToken): Promise<IApiPrincipal> {
		if (!secretToken?.entityId || !secretToken.tenantId || !secretToken.createdById) {
			throw new UnauthorizedException('Invalid public xpert token')
		}

		const actingUser = await this.userService.findOneByIdWithinTenant(
			secretToken.createdById,
			secretToken.tenantId,
			{
				relations: ['role', 'role.rolePermissions', 'employee']
			}
		)
		// @deprecated Synthetic key retained for credential metadata compatibility only.
		// buildApiKeyPrincipal normalizes the audience; all resource checks use resourceScope.
		const apiKey = {
			id: secretToken.id,
			token: '',
			type: ApiKeyBindingType.ASSISTANT,
			entityId: secretToken.entityId,
			tenantId: secretToken.tenantId,
			organizationId: secretToken.organizationId ?? null,
			createdById: actingUser.id,
			userId: actingUser.id,
			user: actingUser
		} as IApiKey

		const principal = buildApiKeyPrincipal(apiKey, {
			actingUser,
			requestedOrganizationId: secretToken.organizationId ?? null,
			principalType: 'client_secret'
		})
		principal.clientSecretBindingType = SecretTokenBindingType.PUBLIC_XPERT
		principal.clientSecretId = secretToken.id ?? null
		return principal
	}

	private async resolveEnterpriseXpertPrincipal(
		secretToken: ISecretToken,
		diagnostics: ClientSecretDiagnostics
	): Promise<IApiPrincipal> {
		if (
			!secretToken?.entityId ||
			!secretToken.tenantId ||
			!secretToken.organizationId ||
			!secretToken.createdById ||
			!secretToken.enterpriseH5Scope?.platform ||
			!secretToken.enterpriseH5Scope.integrationId?.trim()
		) {
			throw new UnauthorizedException()
		}
		await this.assertEnterpriseXpertScope(secretToken, diagnostics)

		const actingUser = await this.userService.findOneByIdWithinTenant(
			secretToken.createdById,
			secretToken.tenantId,
			{
				relations: ['role', 'role.rolePermissions', 'employee']
			}
		)
		// @deprecated Synthetic key retained for credential metadata compatibility only.
		// buildApiKeyPrincipal normalizes the audience; all resource checks use resourceScope.
		const apiKey = {
			id: secretToken.id,
			token: '',
			type: ApiKeyBindingType.ASSISTANT,
			entityId: secretToken.entityId,
			tenantId: secretToken.tenantId,
			organizationId: secretToken.organizationId ?? null,
			createdById: actingUser.id,
			userId: actingUser.id,
			user: actingUser
		} as IApiKey

		const principal = buildApiKeyPrincipal(apiKey, {
			actingUser,
			requestedUserId: actingUser.id,
			requestedOrganizationId: secretToken.organizationId ?? null,
			principalType: 'client_secret'
		})
		principal.clientSecretBindingType = SecretTokenBindingType.ENTERPRISE_XPERT
		principal.clientSecretId = secretToken.id ?? null
		principal.enterpriseH5Scope = secretToken.enterpriseH5Scope
		return principal
	}

	private async assertEnterpriseXpertScope(secretToken: ISecretToken, diagnostics: ClientSecretDiagnostics) {
		const platform = secretToken.enterpriseH5Scope!.platform
		const integrationId = secretToken.enterpriseH5Scope!.integrationId.trim()
		const xpert = await this.dataSource
			.createQueryBuilder()
			.select('xpert.id', 'id')
			.from('xpert', 'xpert')
			.where('xpert.id = :xpertId', { xpertId: secretToken.entityId })
			.andWhere('xpert."tenantId" = :tenantId', { tenantId: secretToken.tenantId })
			.andWhere('xpert."organizationId" = :organizationId', { organizationId: secretToken.organizationId })
			.andWhere('xpert."publishAt" IS NOT NULL')
			.andWhere(`COALESCE((xpert.app)::jsonb ->> 'enabled', 'false') = 'true'`)
			.andWhere(
				`COALESCE(jsonb_extract_path_text((xpert.app)::jsonb, 'channels', :platform, 'enabled'), 'false') = 'true'`,
				{ platform }
			)
			.andWhere(
				`jsonb_extract_path_text((xpert.app)::jsonb, 'channels', :platform, 'integrationId') = :integrationId`,
				{ platform, integrationId }
			)
			.getRawOne<{ id: string }>()
		if (!xpert) {
			diagnostics.reason = 'scope_denied'
			throw new UnauthorizedException()
		}
	}

	private async validateToken(token: string, diagnostics: ClientSecretDiagnostics) {
		const secretToken = await this.secretTokenService.findBySecret(token)
		diagnostics.credentialId = secretToken?.id
		diagnostics.stage = 'credential_validation'

		if (!secretToken?.validUntil || secretToken.validUntil <= new Date() || secretToken.expired) {
			diagnostics.reason = !secretToken ? 'not_found' : !secretToken.validUntil ? 'invalid' : 'expired'
			throw new UnauthorizedException('Token expired')
		}

		// These bindings point directly at a Xpert; entityId is not an ApiKey id.
		if (
			this.isPublicXpertToken(secretToken) ||
			this.isUserXpertToken(secretToken) ||
			this.isEnterpriseXpertToken(secretToken) ||
			secretToken.type === SecretTokenBindingType.USER_CONVERSATION
		) {
			return { apiKey: null, secretToken }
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

		return { apiKey, secretToken }
	}
}
