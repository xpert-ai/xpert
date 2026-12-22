import { executionUserFindOptions, projectExecutionUser } from './execution-identity/execution-user-loader'
import { CACHE_MANAGER } from '@nestjs/cache-manager'
import { t } from 'i18next'
import { createHash } from 'node:crypto'
import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	Logger,
	NotFoundException,
	Inject,
	forwardRef,
	Optional
} from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectRepository } from '@nestjs/typeorm'
import type { Cache } from 'cache-manager'
import {
	Repository,
	InsertResult,
	Like,
	Brackets,
	WhereExpressionBuilder,
	In,
	FindOneOptions,
	DeleteResult,
	IsNull,
	FindManyOptions,
	FindOptionsSelect,
	FindOptionsWhere
} from 'typeorm'
import bcrypt from 'bcryptjs'
import { environment as env } from '@xpert-ai/server-config'
import { nanoid } from 'nanoid'
import { User } from './user.entity'
import { TenantAwareCrudService } from './../core/crud'
import {
	ID,
	IFeatureOrganization,
	IUser,
	LanguagesEnum,
	PermissionsEnum,
	RolesEnum,
	UserType
} from '@xpert-ai/contracts'
import { EmailVerification } from './email-verification/email-verification.entity'
import { UserPublicDTO } from './dto'
import { UserOrganizationService } from '../user-organization/user-organization.services'
import { UserOrganization } from '../user-organization/user-organization.entity'
import { EVENT_USER_ORGANIZATION_DELETED, UserOrganizationDeletedEvent } from './events'
import { FeatureOrganization } from '../feature/feature-organization.entity'
import { ExternalIdentityBinding } from '../account-binding/external-identity-binding.entity'
import { CurrentUserCacheService } from './current-user-cache.service'
import {
	buildCurrentUserFeatureCacheKey,
	CURRENT_USER_FEATURE_CACHE_TTL_MS,
	getCurrentUserFeatureCacheVersion,
	hashCurrentUserRelations
} from './current-user-feature-cache'
import { RequestContext } from '@xpert-ai/plugin-sdk'

const REQUEST_CONTEXT_USER_RELATIONS = ['role', 'role.rolePermissions', 'employee'] as const
const CURRENT_USER_CORE_RELATIONS = ['employee', 'role', 'role.rolePermissions', 'tenant'] as const
const CURRENT_USER_CACHEABLE_CORE_RELATIONS: ReadonlySet<string> = new Set(CURRENT_USER_CORE_RELATIONS)
const CURRENT_USER_BOOTSTRAP_RELATIONS = ['organizations', 'organizations.organization'] as const
const CURRENT_USER_LIMITABLE_ORGANIZATION_RELATIONS: ReadonlySet<string> = new Set(CURRENT_USER_BOOTSTRAP_RELATIONS)
const CURRENT_USER_FEATURE_RELATIONS = [
	'tenant.featureOrganizations',
	'tenant.featureOrganizations.feature',
	'organizations.organization.featureOrganizations',
	'organizations.organization.featureOrganizations.feature'
] as const
const CURRENT_USER_FEATURE_HYDRATION_ALLOWED_RELATIONS: ReadonlySet<string> = new Set([
	...CURRENT_USER_CORE_RELATIONS,
	...CURRENT_USER_BOOTSTRAP_RELATIONS,
	...CURRENT_USER_FEATURE_RELATIONS
])

type CurrentUserFeatureContext = {
	tenantFeatureOrganizations: IFeatureOrganization[]
	organizationFeatureOrganizations: IFeatureOrganization[]
}

export type CurrentUserRelationSelect = FindOptionsSelect<User>
export type CurrentUserFindOptions = {
	select?: CurrentUserRelationSelect
	currentOrganizationId?: string | null
	limitOrganizations?: boolean
}

type CurrentUserOrganizationSelect = FindManyOptions<UserOrganization>['select']
type CurrentUserOrganizationWhere = FindOptionsWhere<UserOrganization>

function resolveCurrentUserRelations(relations?: string[]) {
	return Array.from(new Set([...CURRENT_USER_CORE_RELATIONS, ...(relations ?? [])]))
}

function isCurrentUserOrganizationRelation(relation: string) {
	return relation === 'organizations' || relation.startsWith('organizations.')
}

function shouldLimitCurrentUserOrganizations(relations?: string[], options?: CurrentUserFindOptions) {
	if (!options?.limitOrganizations) {
		return false
	}

	const organizationRelations = (relations ?? []).filter(isCurrentUserOrganizationRelation)
	return (
		organizationRelations.length > 0 &&
		organizationRelations.every((relation) => CURRENT_USER_LIMITABLE_ORGANIZATION_RELATIONS.has(relation))
	)
}

function resolveBaseCurrentUserRelations(relations?: string[]) {
	return (relations ?? []).filter((relation) => !isCurrentUserOrganizationRelation(relation))
}

function splitCurrentUserSelect(select?: CurrentUserRelationSelect) {
	if (!select) {
		return {
			baseSelect: undefined,
			organizationSelect: undefined
		}
	}

	const baseSelect = { ...select }
	const organizationSelect = baseSelect.organizations
	delete baseSelect.organizations

	return {
		baseSelect: Object.keys(baseSelect).length ? baseSelect : undefined,
		organizationSelect:
			organizationSelect && typeof organizationSelect === 'object' && !Array.isArray(organizationSelect)
				? (organizationSelect as CurrentUserOrganizationSelect)
				: undefined
	}
}

function isKnownCurrentUserFeatureHydrationRelations(relations?: string[]) {
	const requestedRelations = new Set(relations ?? [])

	return (
		CURRENT_USER_FEATURE_RELATIONS.every((relation) => requestedRelations.has(relation)) &&
		Array.from(requestedRelations).every((relation) =>
			CURRENT_USER_FEATURE_HYDRATION_ALLOWED_RELATIONS.has(relation)
		)
	)
}

function normalizeEmail(email?: string | null) {
	return email?.trim().toLowerCase() || null
}

function normalizeUsername(username?: string | null) {
	return username?.trim().toLowerCase() || null
}

@Injectable()
export class UserService extends TenantAwareCrudService<User> {
	constructor(
		@InjectRepository(User)
		userRepository: Repository<User>,
		@InjectRepository(EmailVerification)
		public emailVerificationRepository: Repository<EmailVerification>,
		@Inject(forwardRef(() => UserOrganizationService))
		private readonly userOrganizationService: UserOrganizationService,
		private readonly eventEmitter: EventEmitter2,
		@Optional()
		@InjectRepository(FeatureOrganization)
		private readonly featureOrganizationRepository?: Repository<FeatureOrganization>,
		@Optional()
		@Inject(CACHE_MANAGER)
		private readonly cacheManager?: Cache,
		@Optional()
		private readonly currentUserCache?: CurrentUserCacheService
	) {
		super(userRepository)
	}

	async findCurrentUser(id: string, relations?: string[], options?: CurrentUserFindOptions): Promise<User> {
		if (isKnownCurrentUserFeatureHydrationRelations(relations) && this.featureOrganizationRepository) {
			return this.findCurrentUserFeatureContext(id, relations ?? [])
		}

		if (shouldLimitCurrentUserOrganizations(relations, options)) {
			return this.findCurrentUserWithLimitedOrganizations(id, relations, options)
		}

		const query = {
			relations: resolveCurrentUserRelations(relations),
			...(options?.select ? { select: options.select } : {})
		}
		// Only cache known display relations; other callers retain the original query semantics.
		return (relations ?? []).every((relation) => CURRENT_USER_CACHEABLE_CORE_RELATIONS.has(relation))
			? this.readCurrentUserLayer('core', id, query, () => this.findOne(id, query))
			: this.findOne(id, query)
	}

	private readCurrentUserLayer(
		layer: 'core' | 'organizations',
		id: string,
		query: object,
		load: () => Promise<User>
	) {
		const tenantId = RequestContext.currentTenantId()
		// API principals can carry per-token restrictions. They must never share a user's display cache.
		return this.currentUserCache &&
			tenantId &&
			id === RequestContext.currentUserId() &&
			!RequestContext.currentApiPrincipal()
			? this.currentUserCache.read(layer, tenantId, id, query, load)
			: load()
	}

	private async findCurrentUserWithLimitedOrganizations(
		id: string,
		relations?: string[],
		options?: CurrentUserFindOptions
	) {
		const { baseSelect, organizationSelect } = splitCurrentUserSelect(options?.select)
		const query = {
			relations: resolveCurrentUserRelations(resolveBaseCurrentUserRelations(relations)),
			...(baseSelect ? { select: baseSelect } : {})
		}
		const load = () => this.findOne(id, query)
		const user = query.relations.every((relation) => CURRENT_USER_CACHEABLE_CORE_RELATIONS.has(relation))
			? await this.readCurrentUserLayer('core', id, query, load)
			: await load()
		const organizationContext = await this.readCurrentUserLayer(
			'organizations',
			id,
			{
				limitOrganizations: true,
				currentOrganizationId: options?.currentOrganizationId,
				select: organizationSelect
			},
			async () =>
				Object.assign(new User(), {
					organizations: await this.findCurrentUserBootstrapOrganizations(
						user,
						id,
						options?.currentOrganizationId,
						organizationSelect
					)
				})
		)
		user.organizations = organizationContext.organizations
		return user
	}

	private async findCurrentUserBootstrapOrganizations(
		user: User,
		userId: string,
		currentOrganizationId?: string | null,
		select?: CurrentUserOrganizationSelect
	) {
		const tenantId = RequestContext.currentTenantId() ?? user.tenantId ?? user.tenant?.id
		const baseWhere = {
			userId,
			...(tenantId ? { tenantId } : {}),
			isActive: true
		}
		const order: FindManyOptions<UserOrganization>['order'] = { id: 'ASC' }
		const organizationQuery = async (where: CurrentUserOrganizationWhere) => {
			const { items } = await this.userOrganizationService.findAll({
				where: {
					...where,
					organization: { isActive: true }
				},
				relations: ['organization'],
				...(select ? { select } : {}),
				order,
				take: 1
			})

			return items[0] ?? null
		}

		const preferredMembership = currentOrganizationId
			? await organizationQuery({
					...baseWhere,
					organizationId: currentOrganizationId
				})
			: null

		const membership =
			preferredMembership ??
			(await organizationQuery({
				...baseWhere,
				isDefault: true
			})) ??
			(await organizationQuery(baseWhere))

		return membership ? [membership] : []
	}

	private async findCurrentUserFeatureContext(id: string, relations: string[]) {
		const coreQuery = { relations: resolveCurrentUserRelations() }
		const user = await this.readCurrentUserLayer('core', id, coreQuery, () => this.findOne(id, coreQuery))
		// Keep both reads scoped through findOne, without multiplying memberships by role permissions.
		const organizationQuery = { relations: [...CURRENT_USER_BOOTSTRAP_RELATIONS] }
		const organizationContext = await this.readCurrentUserLayer(
			'organizations',
			id,
			organizationQuery,
			async () => {
				const context = await this.findOne(id, organizationQuery)
				return Object.assign(new User(), { organizations: context.organizations })
			}
		)
		user.organizations = organizationContext.organizations

		const tenantId = RequestContext.currentTenantId() ?? user.tenantId ?? user.tenant?.id
		if (!tenantId || !this.featureOrganizationRepository) {
			return user
		}

		const cacheKey = await this.buildFeatureContextCacheKey(id, tenantId, relations, user.organizations)
		const cachedContext = cacheKey
			? await Promise.resolve(this.cacheManager?.get<CurrentUserFeatureContext>(cacheKey)).catch(() => null)
			: null

		if (cachedContext) {
			this.attachFeatureOrganizationsToCurrentUser(
				user,
				cachedContext.tenantFeatureOrganizations,
				cachedContext.organizationFeatureOrganizations
			)
			return user
		}

		const featureContext = await this.loadCurrentUserFeatureContext(user)

		if (featureContext && cacheKey) {
			await Promise.resolve(
				this.cacheManager?.set(cacheKey, featureContext, CURRENT_USER_FEATURE_CACHE_TTL_MS)
			).catch(() => {
				Logger.warn('Current-user feature cache write failed', 'UserService')
			})
		}

		return user
	}

	private async buildFeatureContextCacheKey(
		userId: string,
		tenantId: string,
		relations: string[],
		memberships: User['organizations']
	) {
		const relationsHash = hashCurrentUserRelations(relations)
		// Bind features to the membership snapshot used to load them, even during concurrent membership edits.
		const organizationIds = (memberships ?? [])
			.map((item) => item.organizationId ?? item.organization?.id)
			.filter(Boolean)
		const membershipHash = createHash('sha256')
			.update(JSON.stringify([...new Set(organizationIds)].sort()))
			.digest('hex')
		const version = await getCurrentUserFeatureCacheVersion(this.cacheManager, tenantId, userId).catch(() => null)
		if (version === null) return null
		const dependencyVersion = this.currentUserCache ? await this.currentUserCache.version('features', tenantId) : ''
		if (dependencyVersion === null) return null

		return buildCurrentUserFeatureCacheKey({
			tenantId,
			userId,
			relationsHash,
			version: `${version}:${dependencyVersion}:${membershipHash}`
		})
	}

	private async loadCurrentUserFeatureContext(user: User): Promise<CurrentUserFeatureContext | null> {
		const tenantId = user.tenantId ?? user.tenant?.id ?? RequestContext.currentTenantId()
		if (!tenantId || !this.featureOrganizationRepository) {
			return null
		}

		const organizationIds = (user.organizations ?? [])
			.map((membership) => membership.organizationId ?? membership.organization?.id)
			.filter((organizationId): organizationId is string => !!organizationId)

		const tenantFeatureOrganizations = await this.featureOrganizationRepository.find({
			where: {
				tenantId,
				organizationId: IsNull()
			},
			relations: ['feature']
		})
		const organizationFeatureOrganizations = organizationIds.length
			? await this.featureOrganizationRepository.find({
					where: {
						tenantId,
						organizationId: In(organizationIds)
					},
					relations: ['feature']
				})
			: []

		this.attachFeatureOrganizationsToCurrentUser(user, tenantFeatureOrganizations, organizationFeatureOrganizations)
		return {
			tenantFeatureOrganizations,
			organizationFeatureOrganizations
		}
	}

	private attachFeatureOrganizationsToCurrentUser(
		user: User,
		tenantFeatureOrganizations: IFeatureOrganization[],
		organizationFeatureOrganizations: IFeatureOrganization[]
	) {
		if (user.tenant) {
			user.tenant.featureOrganizations = tenantFeatureOrganizations
		}

		const featureOrganizationsByOrganizationId = new Map<string, IFeatureOrganization[]>()
		for (const featureOrganization of organizationFeatureOrganizations) {
			if (!featureOrganization.organizationId) {
				continue
			}

			const items = featureOrganizationsByOrganizationId.get(featureOrganization.organizationId) ?? []
			items.push(featureOrganization)
			featureOrganizationsByOrganizationId.set(featureOrganization.organizationId, items)
		}

		for (const membership of user.organizations ?? []) {
			const organizationId = membership.organizationId ?? membership.organization?.id
			if (!organizationId || !membership.organization) {
				continue
			}

			membership.organization.featureOrganizations =
				featureOrganizationsByOrganizationId.get(organizationId) ?? []
		}
	}

	async getUserByEmail(email: string): Promise<User> {
		const normalizedEmail = normalizeEmail(email)
		const user = await this.repository
			.createQueryBuilder('user')
			.where('user.email = :email', { email: normalizedEmail })
			.getOne()
		return user
	}

	async getUserIdByEmail(email: string): Promise<string> {
		const user = await this.getUserByEmail(email)
		const userId = user.id
		return userId
	}

	async getIfExistsUser(user: IUser): Promise<IUser> {
		let _user: IUser = null
		const normalizedEmail = normalizeEmail(user.email)
		const normalizedUsername = normalizeUsername(user.username)

		if (normalizedEmail) {
			const userExists = await this.findOneOrFailByOptions({ where: { email: normalizedEmail } })
			if (userExists.success) {
				_user = userExists.record
			}
		}

		if (!_user && user.mobile) {
			const userExists = await this.findOneOrFailByOptions({ where: { mobile: user.mobile } })
			if (userExists.success) {
				_user = userExists.record
			}
		}
		if (!_user && user.thirdPartyId) {
			const userExists = await this.findOneOrFailByOptions({ where: { thirdPartyId: user.thirdPartyId } })
			if (userExists.success) {
				_user = userExists.record
			}
		}
		if (!_user && normalizedUsername) {
			const userExists = await this.findOneOrFailByOptions({ where: { username: normalizedUsername } })
			if (userExists.success) {
				_user = userExists.record
			}
		}

		return _user
	}

	async checkIfExistsEmail(email: string): Promise<boolean> {
		const normalizedEmail = normalizeEmail(email)
		const count = await this.repository
			.createQueryBuilder('user')
			.where('user.email = :email', { email: normalizedEmail })
			.getCount()
		return count > 0
	}

	async checkIfExists(id: string): Promise<boolean> {
		const count = await this.repository.createQueryBuilder('user').where('user.id = :id', { id }).getCount()
		return count > 0
	}

	async checkIfExistsThirdParty(thirdPartyId: string): Promise<boolean> {
		const count = await this.repository
			.createQueryBuilder('user')
			.where('user.thirdPartyId = :thirdPartyId', { thirdPartyId })
			.getCount()
		return count > 0
	}

	async getIfExists(id: string): Promise<User> {
		const user = await this.findOne(id, executionUserFindOptions())
		return user ? new User(projectExecutionUser(user)) : null
	}

	async findOneByIdWithinTenant(id: string, tenantId: string, options?: Omit<FindOneOptions<User>, 'where'>) {
		const entity = await this.repository.findOne({
			...(options ?? {}),
			where: {
				id,
				tenantId
			}
		})

		if (!entity) {
			throw new NotFoundException(`The user '${id}' was not found in current tenant`)
		}

		return entity
	}

	async findOneByThirdPartyIdWithinTenant(
		thirdPartyId: string,
		tenantId: string,
		options?: Omit<FindOneOptions<User>, 'where'>
	) {
		const entity = await this.repository.findOne({
			...(options ?? {}),
			where: {
				thirdPartyId,
				tenantId
			}
		})

		if (!entity) {
			throw new NotFoundException(`The user '${thirdPartyId}' was not found in current tenant`)
		}

		return entity
	}

	async ensureCommunicationUser(input: {
		tenantId: string
		thirdPartyId: string
		username?: string | null
		imageUrl?: string | null
		preferredLanguage?: LanguagesEnum
	}) {
		const where = { tenantId: input.tenantId, thirdPartyId: input.thirdPartyId }
		const relations = [...REQUEST_CONTEXT_USER_RELATIONS]
		const existing = await this.repository.findOne({ where, relations })
		if (existing) return existing

		// Concurrent requests for the same external identity must share one account across server instances.
		// Only the creation path needs serialization. Recheck after acquiring the transaction lock.
		const hash = await this.getPasswordHash(nanoid(32))
		const userId = await this.repository.manager.transaction(async (manager) => {
			if (manager.connection.options.type === 'postgres') {
				await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
					`communication-user:${input.tenantId}:${input.thirdPartyId}`
				])
			}
			const users = manager.getRepository(User)
			const current = await users.findOne({ where, select: { id: true } })
			if (current) return current.id
			const created = await users.save(
				users.create({
					...where,
					tenant: { id: input.tenantId },
					username: buildTechnicalUsername(input.username ?? input.thirdPartyId),
					imageUrl: input.imageUrl ?? undefined,
					type: UserType.COMMUNICATION,
					preferredLanguage: input.preferredLanguage ?? LanguagesEnum.English,
					emailVerified: true,
					hash
				})
			)
			return created.id
		})

		return this.findOneByIdWithinTenant(userId, input.tenantId, { relations })
	}

	async getIfExistsThirdParty(thirdPartyId: string): Promise<User> {
		const user = await this.repository.findOne(executionUserFindOptions({ thirdPartyId }))
		return user ? new User(projectExecutionUser(user)) : null
	}

	async createOne(user: User): Promise<InsertResult> {
		return await this.repository.insert(user)
	}

	async changePassword(id: string, hash: string) {
		const user = await this.findOne(id)
		user.hash = hash
		return await this.repository.save(user)
	}

	async resetPassword(id: string, hash: string, password: string) {
		const user = await this.findOne(id, { relations: ['role'] })
		if (!user) {
			throw new NotFoundException(`The user was not found`)
		}

		if (user.type === UserType.COMMUNICATION) {
			throw new BadRequestException('Technical users cannot be updated through user profile management.')
		}

		const isSelf = RequestContext.currentUserId() === id
		const canManageUsers = RequestContext.hasAnyPermission([
			PermissionsEnum.ALL_ORG_EDIT,
			PermissionsEnum.SUPER_ADMIN_EDIT
		])

		if (!isSelf && !canManageUsers) {
			throw new ForbiddenException()
		}

		if (isSelf) {
			if (!hash || (user.hash && !(await bcrypt.compare(hash, user.hash)))) {
				throw new ForbiddenException(`Current password not match`)
			}
		}

		user.hash = await this.getPasswordHash(password)

		return await this.repository.save(user)
	}

	async isActiveMemberOfOrganization(userId: string, organizationId: string) {
		const tenantId = RequestContext.currentTenantId()

		const total = await this.repository
			.createQueryBuilder('user')
			.leftJoin('user.role', 'role')
			.leftJoin(
				'user.organizations',
				'userOrganization',
				'userOrganization.organizationId = :organizationId AND userOrganization.isActive = :isActive',
				{
					organizationId,
					isActive: true
				}
			)
			.where('user.id = :userId', { userId })
			.andWhere('user.tenantId = :tenantId', { tenantId })
			.andWhere(
				new Brackets((qb: WhereExpressionBuilder) => {
					qb.where('role.name = :superAdminRole')
					qb.orWhere('userOrganization.id IS NOT NULL')
				}),
				{ superAdminRole: RolesEnum.SUPER_ADMIN }
			)
			.getCount()

		return total > 0
	}

	/**
	 * Updates the profile of a user.
	 * Ensures the user has the necessary permissions and applies restrictions to role updates.
	 *
	 * @param id - The ID of the user to update.
	 * @param entity - The user entity with updated data.
	 * @returns The updated user entity.
	 * @throws ForbiddenException if the user lacks the required permissions or attempts unauthorized updates.
	 */
	async updateProfile(id: ID | number, entity: User): Promise<IUser> {
		const currentRoleId = RequestContext.currentRoleId()
		const currentUserId = RequestContext.currentUserId()
		const isSelf = currentUserId === id
		const canManageUsers = RequestContext.hasAnyPermission([
			PermissionsEnum.ALL_ORG_EDIT,
			PermissionsEnum.SUPER_ADMIN_EDIT
		])
		if (entity.isActive !== undefined) {
			if (!canManageUsers) throw new ForbiddenException()
			if (typeof entity.isActive !== 'boolean')
				throw new BadRequestException(t('server-ai:Error.ApplicationProfileInvalid'))
		}

		if (!isSelf && !canManageUsers) {
			throw new ForbiddenException()
		}

		let user: IUser | null = null

		if (typeof id == 'string') {
			user = await this.findOneByIdString(id, { relations: { role: true } })
		}

		if (!user) {
			throw new NotFoundException(`The user '${id}' was not found`)
		}

		if (user.type === UserType.COMMUNICATION) {
			throw new BadRequestException('Technical users cannot be updated through user profile management.')
		}

		if (user.role?.name === RolesEnum.SUPER_ADMIN) {
			if (!RequestContext.hasPermission(PermissionsEnum.SUPER_ADMIN_EDIT)) {
				throw new ForbiddenException()
			}
		}

		if (isSelf && entity.role && entity.role.id !== currentRoleId) {
			throw new ForbiddenException()
		}

		if (entity['hash']) {
			entity['hash'] = await this.getPasswordHash(entity['hash'])
		}

		await this.save(entity)

		return await this.findOneByWhereOptions({
			id: id as string,
			tenantId: RequestContext.currentTenantId()
		})
	}

	private async ensureDeleteWithGuards(id: string) {
		const currentUserId = RequestContext.currentUserId()
		if (currentUserId === id) {
			throw new BadRequestException('You cannot delete your own user account.')
		}

		const tenantId = RequestContext.currentTenantId()
		const user = await this.findOneByIdWithinTenant(id, tenantId, {
			relations: ['role']
		})

		if (user.type === UserType.COMMUNICATION) {
			throw new BadRequestException('Technical users cannot be deleted through user management.')
		}

		if (!user.role?.name) {
			throw new BadRequestException('The user role is required before deleting the user.')
		}

		if (
			user.role.name === RolesEnum.SUPER_ADMIN &&
			!RequestContext.hasPermission(PermissionsEnum.SUPER_ADMIN_EDIT)
		) {
			throw new ForbiddenException()
		}

		if ([RolesEnum.SUPER_ADMIN, RolesEnum.ADMIN].includes(user.role.name as RolesEnum)) {
			const remainingAdministrators = await this.repository
				.createQueryBuilder('user')
				.innerJoin('user.role', 'role')
				.where('user.tenantId = :tenantId', { tenantId })
				.andWhere('user.id != :userId', { userId: user.id })
				.andWhere('role.name IN (:...roleNames)', {
					roleNames: [RolesEnum.SUPER_ADMIN, RolesEnum.ADMIN]
				})
				.getCount()

			if (!remainingAdministrators) {
				throw new BadRequestException('Cannot delete the last tenant administrator.')
			}
		}

		return { tenantId, user }
	}

	private async deleteUserOrganizations(userId: string, tenantId: string) {
		const { items: memberships } = await this.userOrganizationService.findAll({
			where: {
				userId,
				tenantId
			}
		})

		for (const membership of memberships) {
			await this.userOrganizationService.delete(membership.id, {
				allowDeletingLastMembership: true
			})

			this.eventEmitter.emit(
				EVENT_USER_ORGANIZATION_DELETED,
				new UserOrganizationDeletedEvent(membership.tenantId, membership.organizationId, membership.userId)
			)
		}
	}

	async deleteWithGuards(id: string) {
		const { tenantId } = await this.ensureDeleteWithGuards(id)
		await this.deleteUserOrganizations(id, tenantId)

		return this.repository.manager.transaction(async (manager) => {
			await manager.getRepository(ExternalIdentityBinding).delete({
				tenantId,
				userId: id
			})

			return manager.getRepository(User).softDelete({
				id,
				tenantId
			})
		})
	}

	async deleteHardWithGuards(id: string): Promise<DeleteResult> {
		await this.ensureDeleteWithGuards(id)

		return this.delete(id)
	}

	async getAdminUsers(tenantId: string): Promise<User[]> {
		return await this.repository.find({
			join: {
				alias: 'user',
				leftJoin: {
					role: 'user.role'
				}
			},
			where: {
				tenantId,
				role: {
					name: In([RolesEnum.SUPER_ADMIN, RolesEnum.ADMIN])
				}
			}
		})
	}

	/*
	 * Update user preferred language
	 */
	async updatePreferredLanguage(id: string | number, preferredLanguage: LanguagesEnum): Promise<IUser> {
		try {
			const user = await this.findOne(id)
			if (!user) {
				throw new NotFoundException(`The user was not found`)
			}
			user.preferredLanguage = preferredLanguage
			return await this.repository.save(user)
		} catch (err) {
			throw new NotFoundException(`The record was not found`, err)
		}
	}

	async verifyEmail(token: string): Promise<void> {
		const emailVerification = await this.emailVerificationRepository.findOne({
			where: { token },
			relations: ['user']
		})

		if (emailVerification !== null && emailVerification.validUntil > new Date()) {
			await this.update(emailVerification.userId, { emailVerified: true })
		} else {
			Logger.log(`Verify email called with invalid email token ${token}`)
			throw new NotFoundException()
		}
	}

	async deleteEmailVarification(id: string) {
		this.emailVerificationRepository.delete(id)
	}

	async search(text: string, organizationId?: string, membership?: string) {
		const tenantId = RequestContext.currentTenantId()
		const userId = RequestContext.currentUserId()
		const sanitizedText = text?.trim().split('%').join('') ?? ''
		const condition = Like(`%${sanitizedText}%`)

		if (RequestContext.hasRole(RolesEnum.TRIAL)) {
			return this.findAll({ where: { id: userId } }).then((result) => ({
				...result,
				items: result.items.map((item) => new UserPublicDTO(item))
			}))
		} else if (organizationId && membership === 'non-members') {
			const query = this.repository
				.createQueryBuilder('user')
				.leftJoin(
					'user.organizations',
					'organizationMembership',
					'organizationMembership.organizationId = :organizationId',
					{
						organizationId
					}
				)
				.leftJoin('user.role', 'role')
				.where(
					new Brackets((qb: WhereExpressionBuilder) => {
						qb.orWhere('user.email LIKE :searchText')
						qb.orWhere('user.username LIKE :searchText')
						qb.orWhere('user.firstName LIKE :searchText')
						qb.orWhere('user.lastName LIKE :searchText')
					}),
					{ searchText: `%${sanitizedText}%` }
				)
				.andWhere('user.tenantId = :tenantId', { tenantId })
				.andWhere('user.type = :userType', { userType: UserType.USER })
				.andWhere('organizationMembership.id IS NULL')
				.andWhere('(role.name IS NULL OR role.name != :superAdminRole)', {
					superAdminRole: RolesEnum.SUPER_ADMIN
				})
				.take(20)

			return query.getManyAndCount().then(([items, total]) => ({
				total,
				items: items.map((item) => new UserPublicDTO(item))
			}))
		} else if (organizationId) {
			const query = this.repository
				.createQueryBuilder('user')
				.leftJoinAndSelect('user.organizations', 'organizations')
				.leftJoinAndSelect('organizations.organization', 'organization')
				.where(
					new Brackets((qb: WhereExpressionBuilder) => {
						qb.orWhere('user.email LIKE :searchText')
						qb.orWhere('user.username LIKE :searchText')
						qb.orWhere('user.firstName LIKE :searchText')
						qb.orWhere('user.lastName LIKE :searchText')
					}),
					{ searchText: `%${text.split('%').join('')}%` }
				)
				.andWhere('user.tenantId = :tenantId', { tenantId })
				.andWhere('organization.id = :organizationId', { organizationId })

			return query.getManyAndCount().then(([items, total]) => ({
				total,
				items: items.map((item) => new UserPublicDTO(item))
			}))
		}

		const where: any[] = [
			{
				email: condition
			},
			{
				username: condition
			},
			{
				firstName: condition
			},
			{
				lastName: condition
			}
		]
		return this.findAll({ where }).then((result) => ({
			...result,
			items: result.items.map((item) => new UserPublicDTO(item))
		}))
	}

	private async getPasswordHash(password: string): Promise<string> {
		return bcrypt.hash(password, env.USER_PASSWORD_BCRYPT_SALT_ROUNDS)
	}
}

function buildTechnicalUsername(value: string) {
	const normalized = value
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, '_')
		.replace(/^_+|_+$/g, '')

	if (normalized.length >= 3) {
		return normalized.slice(0, 20)
	}

	return `svc_${nanoid(8)}`.slice(0, 20)
}
