import {
	apiPrincipalResourceScopeSchema,
	ApiPrincipalResourceScope,
	ApiPrincipalType,
	IApiKey,
	IApiPrincipal,
	IUser,
	PersonalApiKeyCreated,
	PersonalApiKeySummary,
	UserType
} from '@xpert-ai/contracts'
import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
	UnauthorizedException
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { nanoid } from 'nanoid'
import { Raw, FindOptionsWhere, IsNull, MoreThan, Not, Repository } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { randomBytes } from 'node:crypto'
import { t } from 'i18next'
import { ExecutionUserLoader, projectExecutionUser } from '../user/execution-identity/execution-user-loader'
import { buildApiKeyPrincipal } from './api-key-principal'
import { ApiKey } from './api-key.entity'
import { PersonalApiKeyCreate } from './personal-api-key/personal-api-key.schema'
import { hashPersonalApiKey, PERSONAL_API_KEY_PREFIX } from './personal-api-key/personal-api-key-token'

export const SERVICE_API_KEY_PATTERN = /^sk-x-[A-Za-z0-9_-]{100}$/

export interface CreateApiKeyInput {
	userId: string
	resourceScope: ApiPrincipalResourceScope | null
	name?: string
	validUntil?: Date
}

type KeyOwner = { resourceScope: ApiPrincipalResourceScope } | { resourceScope: null; userId: string }

@Injectable()
export class ApiKeyService {
	constructor(
		@InjectRepository(ApiKey) private readonly repository: Repository<ApiKey>,
		private readonly executionUsers: ExecutionUserLoader
	) {}

	private managementContext() {
		const tenantId = RequestContext.currentTenantId()
		const createdById = RequestContext.currentUserId()
		if (!tenantId || !createdById || RequestContext.currentApiPrincipal()) throw new ForbiddenException()
		return { tenantId, createdById, organizationId: RequestContext.getOrganizationId() ?? null }
	}

	async create(input: CreateApiKeyInput): Promise<ApiKey> {
		const context = this.managementContext()
		const scope = apiPrincipalResourceScopeSchema.nullable().safeParse(input.resourceScope)
		if (!scope.success || !input.userId) throw new BadRequestException()
		const user = await this.findPrincipalUser(input.userId, context.tenantId)
		if (!user || (!scope.data && user.type !== UserType.COMMUNICATION)) throw new ForbiddenException()
		return this.repository.save(
			this.repository.create({
				...context,
				name: input.name,
				validUntil: input.validUntil,
				userId: input.userId,
				resourceScope: scope.data,
				token: 'sk-x-' + nanoid(100),
				prefix: null
			})
		)
	}

	private managedWhere(owner: KeyOwner): FindOptionsWhere<ApiKey> {
		const { tenantId, organizationId } = this.managementContext()
		if ('userId' in owner && !owner.userId) throw new ForbiddenException()
		return {
			tenantId,
			organizationId: organizationId ?? IsNull(),
			prefix: IsNull(),
			revokedAt: IsNull(),
			...('userId' in owner
				? { userId: owner.userId, resourceScope: IsNull() }
				: {
						resourceScope: Raw((column) => column + ' = :boundScope', {
							boundScope: JSON.stringify(apiPrincipalResourceScopeSchema.parse(owner.resourceScope))
						})
					})
		}
	}

	async list(owner: KeyOwner) {
		return this.repository.find({ where: this.managedWhere(owner), order: { createdAt: 'DESC' } })
	}

	async revoke(owner: KeyOwner, id: string) {
		const result = await this.repository.update({ ...this.managedWhere(owner), id }, { revokedAt: new Date() })
		if (!result.affected) throw new NotFoundException()
	}

	async revokeServiceKeys(userId: string) {
		await this.repository.update(this.managedWhere({ resourceScope: null, userId }), { revokedAt: new Date() })
	}

	async findForSession(id: string) {
		if (!id) throw new UnauthorizedException()
		return this.repository.findOneBy({ id, prefix: IsNull(), revokedAt: IsNull() })
	}

	async listPersonal(): Promise<PersonalApiKeySummary[]> {
		const owner = this.personalOwner()
		const keys = await this.repository.find({
			where: {
				prefix: Not(IsNull()),
				resourceScope: IsNull(),
				userId: owner.id,
				tenantId: owner.tenantId,
				organizationId: IsNull()
			},
			select: {
				id: true,
				name: true,
				prefix: true,
				createdAt: true,
				validUntil: true,
				lastUsedAt: true,
				revokedAt: true
			},
			order: { createdAt: 'DESC' }
		})
		return keys.map((key) => this.personalSummary(key))
	}

	async createPersonal(input: PersonalApiKeyCreate): Promise<PersonalApiKeyCreated> {
		const owner = this.personalOwner()
		const token = PERSONAL_API_KEY_PREFIX + randomBytes(32).toString('base64url')
		const key = await this.repository.save(
			this.repository.create({
				resourceScope: null,
				userId: owner.id,
				tenantId: owner.tenantId,
				organizationId: null,
				createdById: owner.id,
				name: input.name,
				token: hashPersonalApiKey(token),
				prefix: token.slice(0, 16),
				validUntil:
					input.lifetime === 'never' ? null : new Date(Date.now() + Number(input.lifetime) * 86400000),
				lastUsedAt: null,
				revokedAt: null
			})
		)
		return { key: this.personalSummary(key), token }
	}

	async revokePersonal(id: string): Promise<void> {
		const owner = this.personalOwner()
		const result = await this.repository.update(
			{
				id,
				prefix: Not(IsNull()),
				resourceScope: IsNull(),
				userId: owner.id,
				tenantId: owner.tenantId,
				organizationId: IsNull(),
				revokedAt: IsNull()
			},
			{ revokedAt: new Date() }
		)
		if (!result.affected) throw new NotFoundException(t('server-ai:Error.PersonalApiKeyNotFound'))
	}

	resolvePersonalUser(apiKey: IApiKey, requestedUserId?: string | null): IUser {
		const user = apiKey.user
		if (
			!/^sk-user-[A-Za-z0-9_-]{8}$/.test(apiKey.prefix ?? '') ||
			!/^[a-f0-9]{64}$/.test(apiKey.token) ||
			apiKey.resourceScope !== null ||
			apiKey.organizationId ||
			!user?.id ||
			user.type !== UserType.USER ||
			user.isActive === false ||
			user.deletedAt ||
			user.id !== apiKey.userId ||
			user.tenantId !== apiKey.tenantId ||
			(requestedUserId != null && requestedUserId !== user.id)
		)
			throw new UnauthorizedException()
		apiKey.user = projectExecutionUser(user)
		return apiKey.user
	}

	/** Authentication rechecks revocation and expiry atomically when recording use. */
	async recordUse(apiKey: IApiKey): Promise<void> {
		const now = new Date()
		if (apiKey.revokedAt || (apiKey.validUntil && apiKey.validUntil <= now)) throw new UnauthorizedException()
		if (!apiKey.id || !apiKey.userId || !apiKey.tenantId) throw new UnauthorizedException()
		const active = { id: apiKey.id, token: apiKey.token, userId: apiKey.userId, revokedAt: IsNull() }
		const result = await this.repository.update(
			[
				{ ...active, validUntil: IsNull() },
				{ ...active, validUntil: MoreThan(now) }
			],
			{ lastUsedAt: now }
		)
		if (!result.affected) throw new UnauthorizedException()
	}

	private personalOwner(): IUser & { id: string; tenantId: string } {
		const user = RequestContext.currentUser()
		if (
			!user?.id ||
			!user.tenantId ||
			user.type !== UserType.USER ||
			user.deletedAt ||
			RequestContext.currentApiPrincipal()
		) {
			throw new ForbiddenException(t('server-ai:Error.PersonalApiKeyHumanRequired'))
		}
		return { ...user, id: user.id, tenantId: user.tenantId }
	}

	private personalSummary(key: ApiKey): PersonalApiKeySummary {
		return {
			id: key.id,
			name: key.name,
			prefix: key.prefix,
			createdAt: key.createdAt.toISOString(),
			expiresAt: key.validUntil?.toISOString() ?? null,
			lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
			revokedAt: key.revokedAt?.toISOString() ?? null
		}
	}

	async resolvePrincipal(
		apiKey: IApiKey,
		options?: {
			requestedUserId?: string | null
			requestedOrganizationId?: string | null
			principalType?: ApiPrincipalType
		}
	): Promise<IApiPrincipal> {
		if (
			apiKey.prefix != null ||
			!SERVICE_API_KEY_PATTERN.test(apiKey.token) ||
			!apiPrincipalResourceScopeSchema.nullable().safeParse(apiKey.resourceScope).success ||
			(apiKey.organizationId &&
				options?.requestedOrganizationId &&
				apiKey.organizationId !== options.requestedOrganizationId)
		)
			throw new UnauthorizedException()
		const bound = await this.loadPrincipalUser(apiKey.userId, apiKey.tenantId)
		if (!apiKey.resourceScope && bound.type !== UserType.COMMUNICATION) throw new UnauthorizedException()
		let principalUser = bound
		if (options?.requestedUserId && options.requestedUserId !== bound.id) {
			if (bound.type !== UserType.COMMUNICATION) throw new UnauthorizedException()
			principalUser = await this.loadPrincipalUser(options.requestedUserId, apiKey.tenantId)
			if (principalUser.type !== UserType.USER) throw new UnauthorizedException()
		}
		apiKey.user = bound

		return buildApiKeyPrincipal(apiKey, {
			actingUser: principalUser,
			requestedUserId: options?.requestedUserId ?? null,
			requestedOrganizationId: options?.requestedOrganizationId ?? apiKey.organizationId ?? null,
			principalType: options?.principalType
		})
	}

	private async loadPrincipalUser(userId: string, tenantId: string): Promise<IUser> {
		const user = await this.findPrincipalUser(userId, tenantId)
		if (!user) throw new UnauthorizedException()
		return user
	}

	private async findPrincipalUser(userId: string, tenantId: string): Promise<IUser | null> {
		if (!userId || !tenantId) return null
		const user = await this.executionUsers.load(userId, tenantId)
		if (!user || user.id !== userId || user.tenantId !== tenantId || user.isActive === false || user.deletedAt)
			return null
		return user
	}
}
