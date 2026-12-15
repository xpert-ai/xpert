import {
	IUser,
	IUserOrganization,
	IUserOrganizationEntryGuideKey,
	IUserOrganizationPreferences,
	hasUserOrganizationEntryGuideAutoShown,
	RolesEnum
} from '@xpert-ai/contracts'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { CACHE_MANAGER } from '@nestjs/cache-manager'
import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Cache } from 'cache-manager'
import { DeepPartial, DeleteResult, EntityManager, FindOneOptions, FindOptionsWhere, In, Repository } from 'typeorm'
import { TenantAwareCrudService } from './../core/crud'
import {
	EVENT_USER_ORGANIZATION_CREATED,
	EVENT_USER_ORGANIZATION_DELETED,
	UserOrganizationCreatedEvent,
	UserOrganizationDeletedEvent
} from '../user/events'
import { UserOrganization } from './../core/entities/internal'
import { RequestContext } from '../core/context'
import { touchCurrentUserFeatureUserCacheVersion } from '../user/current-user-feature-cache'

type DeleteMembershipOptions = FindOneOptions<UserOrganization> & {
	allowDeletingLastMembership?: boolean
}

type DeleteOrganizationMembershipsInput = {
	tenantId: string
	organizationId: string
}

@Injectable()
export class UserOrganizationService extends TenantAwareCrudService<UserOrganization> {
	constructor(
		@InjectRepository(UserOrganization)
		private readonly userOrganizationRepository: Repository<UserOrganization>,

		private readonly eventEmitter: EventEmitter2,
		@Optional()
		@Inject(CACHE_MANAGER)
		private readonly cacheManager?: Cache
	) {
		super(userOrganizationRepository)
	}

	private currentTenantId(explicitTenantId?: string) {
		const tenantId = explicitTenantId ?? RequestContext.currentTenantId()
		if (!tenantId) {
			throw new BadRequestException('Tenant context is required.')
		}

		return tenantId
	}

	private async ensureUniqueDefault(
		userId: string,
		tenantId: string,
		membershipId?: string,
		repository: Repository<UserOrganization> = this.repository
	) {
		if (!userId) {
			return
		}

		const where = membershipId
			? {
					userId,
					tenantId
				}
			: {
					userId,
					tenantId
				}

		const memberships = await repository.find({
			where
		})

		for (const membership of memberships) {
			if (membershipId && membership.id === membershipId) {
				continue
			}
			if (membership.isDefault) {
				if (repository === this.repository) {
					await super.update(membership.id, { isDefault: false })
				} else {
					await repository.update(membership.id, { isDefault: false })
				}
			}
		}
	}

	private async ensureActiveMembershipRemains(userId: string, tenantId: string, excludedId?: string) {
		const memberships = await this.repository.find({
			where: {
				userId,
				tenantId
			}
		})

		const activeMemberships = memberships.filter((membership) => {
			if (excludedId && membership.id === excludedId) {
				return false
			}

			return membership.isActive
		})

		if (!activeMemberships.length) {
			throw new BadRequestException('User must have at least one active organization membership.')
		}
	}

	private async resolveMembershipForDelete(
		criteria: string | FindOptionsWhere<UserOrganization>,
		options?: FindOneOptions<UserOrganization>
	) {
		if (typeof criteria === 'string') {
			return this.findOneByIdString(criteria, options)
		}

		const where = options?.where
			? ({
					...(criteria as FindOptionsWhere<UserOrganization>),
					...(options.where as FindOptionsWhere<UserOrganization>)
				} as FindOptionsWhere<UserOrganization>)
			: criteria

		return this.findOneByOptions({
			...(options ?? {}),
			where
		})
	}

	private async resolveRemainingMemberships(
		membership: UserOrganization,
		allowDeletingLastMembership = false
	): Promise<UserOrganization[]> {
		const memberships = await this.repository.find({
			where: {
				userId: membership.userId,
				tenantId: membership.tenantId
			}
		})

		const remainingMemberships = memberships.filter((item) => item.id !== membership.id)

		if (!remainingMemberships.length) {
			if (allowDeletingLastMembership) {
				return []
			}

			throw new BadRequestException(
				'Cannot remove the last organization membership. Delete the user explicitly instead.'
			)
		}

		await this.ensureActiveMembershipRemains(membership.userId, membership.tenantId, membership.id)

		return remainingMemberships
	}

	private pickNextDefaultMembership(memberships: UserOrganization[]) {
		return memberships.find((membership) => membership.isActive) ?? memberships[0] ?? null
	}

	private uniqueUserIds(memberships: UserOrganization[]) {
		return Array.from(new Set(memberships.map((membership) => membership.userId)))
	}

	async findMembershipByUserAndOrganization({
		organizationId,
		tenantId,
		userId
	}: {
		organizationId: string
		tenantId?: string
		userId: string
	}) {
		return this.repository.findOne({
			where: {
				organizationId,
				tenantId: this.currentTenantId(tenantId),
				userId
			}
		})
	}

	async findCurrentUserMembership() {
		const userId = RequestContext.currentUserId()
		const organizationId = RequestContext.getOrganizationId()

		if (!userId || !organizationId) {
			return null
		}

		return this.findMembershipByUserAndOrganization({
			organizationId,
			userId
		})
	}

	async getCurrentUserDefaultWorkspaceId() {
		const membership = await this.findCurrentUserMembership()
		return membership?.preferences?.defaultWorkspaceId ?? null
	}

	async setCurrentUserDefaultWorkspaceId(defaultWorkspaceId: string | null) {
		const membership = await this.findCurrentUserMembership()

		if (!membership) {
			throw new NotFoundException('Current organization membership was not found.')
		}

		if (membership.preferences?.defaultWorkspaceId === defaultWorkspaceId) {
			return membership
		}

		return this.update(membership.id, {
			preferences: updateUserOrganizationPreferences(membership.preferences, defaultWorkspaceId)
		})
	}

	async markCurrentUserEntryGuideAutoShown(
		guideKey: IUserOrganizationEntryGuideKey,
		autoShownAt = new Date()
	): Promise<IUserOrganization> {
		const membership = await this.findCurrentUserMembership()

		if (!membership) {
			throw new NotFoundException('Current organization membership was not found.')
		}

		if (hasUserOrganizationEntryGuideAutoShown(membership.preferences)) {
			return membership
		}

		await this.update(membership.id, {
			preferences: updateUserOrganizationEntryGuideAutoShownPreference(
				membership.preferences,
				guideKey,
				autoShownAt.toISOString()
			)
		})

		return this.findOne(membership.id)
	}

	private async prepareCreateEntity(
		entity: DeepPartial<UserOrganization>,
		explicitTenantId?: string,
		repository: Repository<UserOrganization> = this.repository
	) {
		if (!entity.userId || !entity.organizationId) {
			throw new BadRequestException('User and organization are required.')
		}

		const tenantId = this.currentTenantId(explicitTenantId ?? entity.tenantId)

		const existing = await repository.findOne({
			where: {
				userId: entity.userId,
				organizationId: entity.organizationId,
				tenantId
			}
		})

		if (existing) {
			throw new BadRequestException('User is already a member of this organization.')
		}

		const memberships = await repository.find({
			where: {
				userId: entity.userId,
				tenantId
			}
		})

		const isFirstMembership = memberships.length === 0
		const isDefault = entity.isDefault ?? isFirstMembership
		const isActive = entity.isActive ?? true

		if (!isActive && isFirstMembership) {
			throw new BadRequestException('The first organization membership must be active.')
		}

		if (isDefault) {
			await this.ensureUniqueDefault(entity.userId, tenantId, undefined, repository)
		}

		return {
			...entity,
			tenant: entity.tenant ?? { id: tenantId },
			tenantId,
			isDefault,
			isActive
		}
	}

	async addUserToOrganization(user: IUser, organizationId: string): Promise<IUserOrganization | IUserOrganization[]> {
		if (user.role?.name === RolesEnum.SUPER_ADMIN) {
			return []
		}

		return await this.ensureMembership({
			organizationId,
			tenantId: user.tenantId,
			userId: user.id
		})
	}

	async ensureMembership({
		organizationId,
		tenantId,
		userId
	}: {
		organizationId: string
		tenantId: string
		userId: string
	}): Promise<IUserOrganization> {
		const existing = await this.userOrganizationRepository.findOne({
			where: {
				organizationId,
				tenantId,
				userId
			}
		})

		if (existing) {
			return existing
		}

		const entity: IUserOrganization = new UserOrganization()
		entity.organizationId = organizationId
		entity.tenantId = tenantId
		entity.userId = userId
		const membership = await this.create(entity)

		this.eventEmitter.emit(
			EVENT_USER_ORGANIZATION_CREATED,
			new UserOrganizationCreatedEvent(tenantId, organizationId, userId)
		)

		return membership
	}

	async ensureMembershipInTransaction(
		manager: EntityManager,
		{
			organizationId,
			tenantId,
			userId
		}: {
			organizationId: string
			tenantId: string
			userId: string
		}
	): Promise<{ membership: IUserOrganization; created: boolean }> {
		const repository = manager.getRepository(UserOrganization)
		const existing = await repository.findOne({
			where: {
				organizationId,
				tenantId,
				userId
			}
		})

		if (existing) {
			return {
				membership: existing,
				created: false
			}
		}

		const entity = new UserOrganization({
			organizationId,
			tenantId,
			userId
		})
		const payload = await this.prepareCreateEntity(entity, tenantId, repository)
		const membership = await repository.save(repository.create(payload))

		return {
			membership,
			created: true
		}
	}

	async completeMembershipCreation({
		organizationId,
		tenantId,
		userId
	}: {
		organizationId: string
		tenantId: string
		userId: string
	}) {
		await touchCurrentUserFeatureUserCacheVersion(this.cacheManager, tenantId, userId)
		this.eventEmitter.emit(
			EVENT_USER_ORGANIZATION_CREATED,
			new UserOrganizationCreatedEvent(tenantId, organizationId, userId)
		)
	}

	async findUserIdsByOrganization(organizationId: string): Promise<string[]> {
		const memberships = await this.userOrganizationRepository.find({
			select: ['userId'],
			where: { organizationId }
		})

		return memberships.map(({ userId }) => userId)
	}

	override async create(entity: DeepPartial<UserOrganization>, ...options: any[]) {
		const payload = await this.prepareCreateEntity(entity)
		const membership = await super.create(payload, ...options)
		await touchCurrentUserFeatureUserCacheVersion(this.cacheManager, payload.tenantId, payload.userId)
		return membership
	}

	override async update(id: string | number, entity: Partial<IUserOrganization>, ...options: any[]) {
		const membership = await this.findOneByIdString(String(id))

		if (entity.isActive === false && membership.isActive) {
			await this.ensureActiveMembershipRemains(membership.userId, membership.tenantId, membership.id)
		}

		if (entity.isDefault === true) {
			await this.ensureUniqueDefault(membership.userId, membership.tenantId, membership.id)
		}

		const result = await super.update(id, entity as Partial<UserOrganization>, ...options)
		await touchCurrentUserFeatureUserCacheVersion(this.cacheManager, membership.tenantId, membership.userId)
		return result
	}

	override async delete(
		criteria: string | FindOptionsWhere<UserOrganization>,
		options?: DeleteMembershipOptions
	): Promise<DeleteResult> {
		const membership = await this.resolveMembershipForDelete(criteria, options)
		const remainingMemberships = await this.resolveRemainingMemberships(
			membership,
			options?.allowDeletingLastMembership ?? false
		)
		const shouldReassignDefault = membership.isDefault || !remainingMemberships.some((item) => item.isDefault)

		const result = await super.delete(criteria, options)

		if (shouldReassignDefault) {
			const nextDefaultMembership = this.pickNextDefaultMembership(remainingMemberships)
			if (nextDefaultMembership) {
				await this.ensureUniqueDefault(membership.userId, membership.tenantId, nextDefaultMembership.id)
				await super.update(nextDefaultMembership.id, {
					isDefault: true
				} as Partial<UserOrganization>)
			}
		}

		await touchCurrentUserFeatureUserCacheVersion(this.cacheManager, membership.tenantId, membership.userId)
		return result
	}

	async deleteByOrganizationForOrganizationRemoval({
		tenantId,
		organizationId
	}: DeleteOrganizationMembershipsInput): Promise<DeleteResult> {
		const memberships = await this.userOrganizationRepository.find({
			where: {
				tenantId,
				organizationId
			}
		})

		if (!memberships.length) {
			return {
				affected: 0,
				raw: []
			}
		}

		const userIds = this.uniqueUserIds(memberships)
		const defaultUserIds = this.uniqueUserIds(memberships.filter((membership) => membership.isDefault))

		const result = await this.userOrganizationRepository.delete({
			tenantId,
			organizationId
		})

		if (defaultUserIds.length) {
			const remainingMemberships = await this.userOrganizationRepository.find({
				where: {
					tenantId,
					userId: In(defaultUserIds)
				}
			})
			const remainingMembershipsByUserId = new Map<string, UserOrganization[]>()

			for (const membership of remainingMemberships) {
				const items = remainingMembershipsByUserId.get(membership.userId) ?? []
				items.push(membership)
				remainingMembershipsByUserId.set(membership.userId, items)
			}

			for (const userId of defaultUserIds) {
				const remainingUserMemberships = remainingMembershipsByUserId.get(userId) ?? []
				if (remainingUserMemberships.some((membership) => membership.isDefault)) {
					continue
				}

				const nextDefaultMembership = this.pickNextDefaultMembership(remainingUserMemberships)
				if (nextDefaultMembership) {
					await super.update(nextDefaultMembership.id, {
						isDefault: true
					} as Partial<UserOrganization>)
				}
			}
		}

		await Promise.all(
			userIds.map((userId) => touchCurrentUserFeatureUserCacheVersion(this.cacheManager, tenantId, userId))
		)

		for (const membership of memberships) {
			this.eventEmitter.emit(
				EVENT_USER_ORGANIZATION_DELETED,
				new UserOrganizationDeletedEvent(membership.tenantId, membership.organizationId, membership.userId)
			)
		}

		return result
	}
}

function updateUserOrganizationPreferences(
	preferences: IUserOrganizationPreferences | null | undefined,
	defaultWorkspaceId: string | null
): IUserOrganizationPreferences {
	return {
		...(preferences ?? {}),
		defaultWorkspaceId
	}
}

function updateUserOrganizationEntryGuideAutoShownPreference(
	preferences: IUserOrganizationPreferences | null | undefined,
	guideKey: IUserOrganizationEntryGuideKey,
	autoShownAt: string
): IUserOrganizationPreferences {
	const entryGuides = preferences?.entryGuides ?? {}
	const shown = { ...(entryGuides[guideKey] ?? {}), autoShownAt }

	return {
		...(preferences ?? {}),
		entryGuides: {
			...entryGuides,
			bosi: shown,
			clawxpert: shown
		}
	}
}
