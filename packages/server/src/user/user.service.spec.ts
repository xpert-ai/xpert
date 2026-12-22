jest.mock('@xpert-ai/plugin-sdk', () => ({
	...jest.requireActual('@xpert-ai/plugin-sdk'),
	RequestContext: {
		currentUserId: jest.fn(),
		currentTenantId: jest.fn(),
		currentRoleId: jest.fn(),
		hasPermission: jest.fn(),
		hasAnyPermission: jest.fn(),
		hasRole: jest.fn()
	}
}))

jest.mock('../core/crud', () => ({
	TenantAwareCrudService: class TenantAwareCrudService<T> {
		protected repository: any

		constructor(repository: any) {
			this.repository = repository
		}

		async softDelete(criteria: any) {
			return this.repository.softDelete?.(criteria)
		}

		async delete(criteria: any) {
			return this.repository.delete?.(criteria)
		}
	}
}))

jest.mock('./user.entity', () => ({
	User: class User {
		constructor(input?: object) {
			Object.assign(this, input)
		}
	}
}))

jest.mock('./email-verification/email-verification.entity', () => ({
	EmailVerification: class EmailVerification {}
}))

jest.mock('../feature/feature-organization.entity', () => ({
	FeatureOrganization: class FeatureOrganization {}
}))

jest.mock('../account-binding/external-identity-binding.entity', () => ({
	ExternalIdentityBinding: class ExternalIdentityBinding {}
}))

jest.mock('./dto', () => ({
	UserPublicDTO: class UserPublicDTO {
		constructor(input?: Record<string, unknown>) {
			Object.assign(this, input)
		}
	}
}))

jest.mock('../user-organization/user-organization.services', () => ({
	UserOrganizationService: class UserOrganizationService {}
}))

jest.mock('./events', () => ({
	EVENT_USER_ORGANIZATION_DELETED: 'user.organization.deleted',
	UserOrganizationDeletedEvent: class UserOrganizationDeletedEvent {
		constructor(
			public readonly tenantId: string,
			public readonly organizationId: string,
			public readonly userId: string
		) {}
	}
}))

const { RequestContext } = require('@xpert-ai/plugin-sdk')
const { BadRequestException } = require('@nestjs/common')
const { RolesEnum, UserType } = require('@xpert-ai/contracts')
const { ExternalIdentityBinding } = require('../account-binding/external-identity-binding.entity')
const { User } = require('./user.entity')
const { UserService } = require('./user.service')

describe('UserService', () => {
	let service: InstanceType<typeof UserService>

	const userRepository = {
		findOne: jest.fn(),
		createQueryBuilder: jest.fn(),
		softDelete: jest.fn(),
		manager: {
			transaction: jest.fn()
		}
	}
	const transactionalUserRepository = {
		findOne: jest.fn(),
		save: jest.fn(),
		softDelete: jest.fn()
	}
	const externalIdentityBindingRepository = {
		delete: jest.fn()
	}
	const transactionManager = {
		connection: { options: { type: 'postgres' } },
		query: jest.fn(),
		getRepository: jest.fn()
	}
	const emailVerificationRepository = {}
	const userOrganizationService = {
		findAll: jest.fn(),
		delete: jest.fn()
	}
	const eventEmitter = {
		emit: jest.fn()
	}
	const featureOrganizationRepository = {
		find: jest.fn()
	}
	const cacheManager = {
		get: jest.fn(),
		set: jest.fn()
	}
	const featureHydrationRelations = [
		'tenant.featureOrganizations',
		'tenant.featureOrganizations.feature',
		'organizations.organization.featureOrganizations',
		'organizations.organization.featureOrganizations.feature'
	]

	beforeEach(() => {
		jest.clearAllMocks()
		transactionManager.getRepository.mockImplementation((entity) => {
			if (entity === User) {
				return transactionalUserRepository
			}
			if (entity === ExternalIdentityBinding) {
				return externalIdentityBindingRepository
			}
			throw new Error(`Unexpected transaction repository: ${entity?.name}`)
		})
		userRepository.manager.transaction.mockImplementation(async (callback) => callback(transactionManager))
		RequestContext.currentUserId.mockReturnValue('requester-1')
		RequestContext.currentTenantId.mockReturnValue('tenant-1')
		RequestContext.currentRoleId.mockReturnValue('role-1')
		RequestContext.hasPermission.mockReturnValue(true)
		RequestContext.hasAnyPermission.mockReturnValue(true)
		RequestContext.hasRole.mockReturnValue(false)

		service = new UserService(
			userRepository as any,
			emailVerificationRepository as any,
			userOrganizationService as any,
			eventEmitter as any,
			featureOrganizationRepository,
			cacheManager
		)
	})

	it('reuses the technical account created by a concurrent issuer while waiting for the lock', async () => {
		const scope = { tenantId: 'tenant-1', thirdPartyId: 'service-1' }
		const user = { ...scope, id: 'technical', type: UserType.COMMUNICATION }
		userRepository.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(user)
		transactionalUserRepository.findOne.mockResolvedValueOnce({ id: user.id })

		await expect(service.ensureCommunicationUser(scope)).resolves.toEqual(user)
		expect(transactionManager.query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), [
			'communication-user:tenant-1:service-1'
		])
		expect(transactionManager.query.mock.invocationCallOrder[0]).toBeLessThan(
			transactionalUserRepository.findOne.mock.invocationCallOrder[0]
		)
		expect(transactionalUserRepository.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: scope }))
		expect(transactionalUserRepository.save).not.toHaveBeenCalled()
	})

	it('loads authenticated users through the complete credential-free projection', async () => {
		const user = {
			id: 'user-1',
			tenantId: 'tenant-1',
			hash: 'never-copy',
			role: { name: 'TEST', rolePermissions: [] }
		}
		service.findOne = jest.fn().mockResolvedValue(user)
		const result = await service.getIfExists('user-1')
		expect(service.findOne).toHaveBeenCalledWith(
			'user-1',
			expect.objectContaining({
				relations: ['role', 'role.rolePermissions', 'employee'],
				select: expect.objectContaining({
					role: expect.objectContaining({ rolePermissions: expect.any(Object) })
				})
			})
		)
		expect(result).toMatchObject({ id: 'user-1', tenantId: 'tenant-1', role: { rolePermissions: [] } })
		expect(result.hash).toBeUndefined()
		service.findOne = jest.fn().mockResolvedValue({ ...user, role: { name: 'TEST' } })
		await expect(service.getIfExists('user-1')).rejects.toMatchObject({
			response: { code: 'execution_identity_incomplete' }
		})
	})

	it('loads third-party authentication with the same current database projection', async () => {
		const user = {
			id: 'user-1',
			tenantId: 'tenant-1',
			hash: 'never-copy',
			role: { name: 'TEST', rolePermissions: [] }
		}
		userRepository.findOne.mockResolvedValue(user)
		const result = await service.getIfExistsThirdParty('sso-user')
		expect(result).toMatchObject({ id: 'user-1', role: { rolePermissions: [] } })
		expect(result.hash).toBeUndefined()
		expect(userRepository.findOne).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { thirdPartyId: 'sso-user' },
				relations: ['role', 'role.rolePermissions', 'employee']
			})
		)
	})

	it('loads current user with core relations by default', async () => {
		const user = { id: 'user-1' }

		service.findOne = jest.fn().mockResolvedValue(user)

		const result = await service.findCurrentUser('user-1')

		expect(service.findOne).toHaveBeenCalledWith('user-1', {
			relations: ['employee', 'role', 'role.rolePermissions', 'tenant']
		})
		expect(result).toBe(user)
	})

	it('loads current user with requested relations merged into the core relations', async () => {
		const user = { id: 'user-1' }

		service.findOne = jest.fn().mockResolvedValue(user)

		const result = await service.findCurrentUser('user-1', ['organizations', 'organizations.organization'])

		expect(service.findOne).toHaveBeenCalledWith('user-1', {
			relations: [
				'employee',
				'role',
				'role.rolePermissions',
				'tenant',
				'organizations',
				'organizations.organization'
			]
		})
		expect(result).toBe(user)
	})

	it('passes requested select fields to the original current-user query', async () => {
		const user = { id: 'user-1' }
		const select = {
			id: true,
			email: true,
			organizations: {
				id: true,
				organizationId: true,
				organization: {
					id: true,
					name: true
				}
			}
		}

		service.findOne = jest.fn().mockResolvedValue(user)

		const result = await service.findCurrentUser('user-1', ['organizations', 'organizations.organization'], {
			select
		})

		expect(service.findOne).toHaveBeenCalledWith('user-1', {
			relations: [
				'employee',
				'role',
				'role.rolePermissions',
				'tenant',
				'organizations',
				'organizations.organization'
			],
			select
		})
		expect(result).toBe(user)
	})

	it('limits current user organizations for the bootstrap query when explicitly requested', async () => {
		const user = { id: 'user-1', tenantId: 'tenant-1' }
		const select = {
			id: true,
			email: true,
			organizations: {
				id: true,
				userId: true,
				tenantId: true,
				organizationId: true,
				isDefault: true,
				isActive: true,
				organization: {
					id: true,
					name: true,
					isDefault: true,
					isActive: true
				}
			}
		}
		const membership = {
			id: 'membership-1',
			userId: 'user-1',
			tenantId: 'tenant-1',
			organizationId: 'org-1',
			isDefault: true,
			isActive: true,
			organization: { id: 'org-1', name: 'Org', isActive: true }
		}

		service.findOne = jest.fn().mockResolvedValue(user)
		userOrganizationService.findAll.mockResolvedValue({ items: [membership], total: 1 })

		const result = await service.findCurrentUser('user-1', ['organizations', 'organizations.organization'], {
			select,
			currentOrganizationId: 'org-1',
			limitOrganizations: true
		})

		expect(service.findOne).toHaveBeenCalledWith('user-1', {
			relations: ['employee', 'role', 'role.rolePermissions', 'tenant'],
			select: {
				id: true,
				email: true
			}
		})
		expect(userOrganizationService.findAll).toHaveBeenCalledWith({
			where: {
				userId: 'user-1',
				tenantId: 'tenant-1',
				isActive: true,
				organization: { isActive: true },
				organizationId: 'org-1'
			},
			relations: ['organization'],
			select: select.organizations,
			order: { id: 'ASC' },
			take: 1
		})
		expect(result.organizations).toEqual([membership])
	})

	it('filters limited bootstrap organization queries to active organizations with deterministic ordering', async () => {
		const user = { id: 'user-1', tenantId: 'tenant-1' }

		service.findOne = jest.fn().mockResolvedValue(user)
		userOrganizationService.findAll
			.mockResolvedValueOnce({ items: [], total: 0 })
			.mockResolvedValueOnce({ items: [], total: 0 })
			.mockResolvedValueOnce({ items: [], total: 0 })

		await service.findCurrentUser('user-1', ['organizations', 'organizations.organization'], {
			currentOrganizationId: 'missing-org',
			limitOrganizations: true
		})

		expect(userOrganizationService.findAll).toHaveBeenNthCalledWith(1, {
			where: {
				userId: 'user-1',
				tenantId: 'tenant-1',
				isActive: true,
				organization: { isActive: true },
				organizationId: 'missing-org'
			},
			relations: ['organization'],
			order: { id: 'ASC' },
			take: 1
		})
		expect(userOrganizationService.findAll).toHaveBeenNthCalledWith(2, {
			where: {
				userId: 'user-1',
				tenantId: 'tenant-1',
				isActive: true,
				organization: { isActive: true },
				isDefault: true
			},
			relations: ['organization'],
			order: { id: 'ASC' },
			take: 1
		})
		expect(userOrganizationService.findAll).toHaveBeenNthCalledWith(3, {
			where: {
				userId: 'user-1',
				tenantId: 'tenant-1',
				isActive: true,
				organization: { isActive: true }
			},
			relations: ['organization'],
			order: { id: 'ASC' },
			take: 1
		})
	})

	it('keeps the original current-user query when organization limiting is not explicit', async () => {
		const user = { id: 'user-1' }

		service.findOne = jest.fn().mockResolvedValue(user)

		const result = await service.findCurrentUser('user-1', ['organizations', 'organizations.organization'], {
			limitOrganizations: false
		})

		expect(service.findOne).toHaveBeenCalledWith('user-1', {
			relations: [
				'employee',
				'role',
				'role.rolePermissions',
				'tenant',
				'organizations',
				'organizations.organization'
			]
		})
		expect(userOrganizationService.findAll).not.toHaveBeenCalled()
		expect(result).toBe(user)
	})

	it('keeps unknown current-user relations on the original findOne path', async () => {
		const user = { id: 'user-1' }

		service.findOne = jest.fn().mockResolvedValue(user)

		const result = await service.findCurrentUser('user-1', [...featureHydrationRelations, 'profile'])

		expect(service.findOne).toHaveBeenCalledWith('user-1', {
			relations: ['employee', 'role', 'role.rolePermissions', 'tenant', ...featureHydrationRelations, 'profile']
		})
		expect(featureOrganizationRepository.find).not.toHaveBeenCalled()
		expect(result).toBe(user)
	})

	it('loads known feature hydration relations with split feature queries and preserves response shape', async () => {
		const tenantFeature = {
			id: 'tenant-feature',
			tenantId: 'tenant-1',
			organizationId: null,
			featureId: 'feature-tenant',
			feature: { id: 'feature-tenant', code: 'tenant-feature' },
			isEnabled: true
		}
		const organizationFeature = {
			id: 'organization-feature',
			tenantId: 'tenant-1',
			organizationId: 'org-1',
			featureId: 'feature-org',
			feature: { id: 'feature-org', code: 'org-feature' },
			isEnabled: true
		}
		const coreUser = {
			id: 'user-1',
			tenantId: 'tenant-1',
			tenant: { id: 'tenant-1' },
			organizations: [
				{
					id: 'membership-1',
					organizationId: 'org-1',
					organization: { id: 'org-1', name: 'Org' }
				}
			]
		}

		cacheManager.get.mockResolvedValue(undefined)
		service.findOne = jest
			.fn()
			.mockResolvedValueOnce({ ...coreUser, organizations: undefined })
			.mockResolvedValueOnce({ id: coreUser.id, organizations: coreUser.organizations })
		featureOrganizationRepository.find
			.mockResolvedValueOnce([tenantFeature])
			.mockResolvedValueOnce([organizationFeature])

		const result = await service.findCurrentUser('user-1', featureHydrationRelations)

		expect(service.findOne).toHaveBeenNthCalledWith(1, 'user-1', {
			relations: ['employee', 'role', 'role.rolePermissions', 'tenant']
		})
		expect(service.findOne).toHaveBeenNthCalledWith(2, 'user-1', {
			relations: ['organizations', 'organizations.organization']
		})
		expect(result.tenant.featureOrganizations).toEqual([tenantFeature])
		expect(result.organizations[0].organization.featureOrganizations).toEqual([organizationFeature])
		expect(cacheManager.set).toHaveBeenCalledWith(
			expect.stringContaining('user:me:feature-context:v1:tenant-1:user-1:'),
			{
				tenantFeatureOrganizations: [tenantFeature],
				organizationFeatureOrganizations: [organizationFeature]
			},
			180000
		)
	})

	it('uses cached feature context while still loading a fresh current user shape', async () => {
		const cachedTenantFeature = {
			id: 'tenant-feature',
			tenantId: 'tenant-1',
			organizationId: null,
			featureId: 'feature-tenant',
			feature: { id: 'feature-tenant', code: 'tenant-feature' },
			isEnabled: true
		}
		const cachedOrganizationFeature = {
			id: 'organization-feature',
			tenantId: 'tenant-1',
			organizationId: 'org-1',
			featureId: 'feature-org',
			feature: { id: 'feature-org', code: 'org-feature' },
			isEnabled: true
		}
		const freshUser = {
			id: 'user-1',
			tenantId: 'tenant-1',
			tenant: { id: 'tenant-1', name: 'Updated tenant' },
			role: { rolePermissions: [{ permission: 'updated' }] },
			employee: { id: 'employee-1', name: 'Updated employee' },
			organizations: [
				{
					id: 'membership-1',
					organizationId: 'org-1',
					organization: { id: 'org-1', name: 'Updated org' }
				}
			]
		}

		cacheManager.get.mockImplementation(async (key: string) => {
			if (key.includes(':tenant-version:') || key.includes(':user-version:')) {
				return 'cached-version'
			}
			return {
				tenantFeatureOrganizations: [cachedTenantFeature],
				organizationFeatureOrganizations: [cachedOrganizationFeature]
			}
		})
		service.findOne = jest
			.fn()
			.mockResolvedValueOnce({ ...freshUser, organizations: undefined })
			.mockResolvedValueOnce({ id: freshUser.id, organizations: freshUser.organizations })

		const result = await service.findCurrentUser('user-1', featureHydrationRelations)

		expect(service.findOne).toHaveBeenNthCalledWith(1, 'user-1', {
			relations: ['employee', 'role', 'role.rolePermissions', 'tenant']
		})
		expect(service.findOne).toHaveBeenNthCalledWith(2, 'user-1', {
			relations: ['organizations', 'organizations.organization']
		})
		expect(result.tenant.name).toBe('Updated tenant')
		expect(result.role.rolePermissions).toEqual([{ permission: 'updated' }])
		expect(result.employee.name).toBe('Updated employee')
		expect(result.organizations[0].organization.name).toBe('Updated org')
		expect(result.tenant.featureOrganizations).toEqual([cachedTenantFeature])
		expect(result.organizations[0].organization.featureOrganizations).toEqual([cachedOrganizationFeature])
		expect(featureOrganizationRepository.find).not.toHaveBeenCalled()
	})

	it('includes tenant and user cache versions in the feature hydration cache key', async () => {
		const coreUser = {
			id: 'user-1',
			tenantId: 'tenant-1',
			tenant: { id: 'tenant-1' },
			organizations: []
		}

		cacheManager.get.mockImplementation(async (key: string) => {
			if (key.includes(':tenant-version:')) {
				return 'tenant-version-2'
			}
			if (key.includes(':user-version:')) {
				return 'user-version-7'
			}
			return undefined
		})
		service.findOne = jest.fn().mockResolvedValue(coreUser)
		featureOrganizationRepository.find.mockResolvedValue([])

		await service.findCurrentUser('user-1', featureHydrationRelations)

		expect(cacheManager.set.mock.calls[0][0]).toContain(':tenant-version-2.user-version-7')
	})

	it('treats super admins as having tenant-wide organization access without requiring membership', async () => {
		const queryBuilder = {
			leftJoin: jest.fn().mockReturnThis(),
			where: jest.fn().mockReturnThis(),
			andWhere: jest.fn().mockReturnThis(),
			getCount: jest.fn().mockResolvedValue(1)
		}
		userRepository.createQueryBuilder.mockReturnValue(queryBuilder)

		const result = await service.isActiveMemberOfOrganization('super-admin-1', 'org-1')

		expect(result).toBe(true)
		expect(queryBuilder.leftJoin).toHaveBeenNthCalledWith(1, 'user.role', 'role')
		expect(queryBuilder.leftJoin).toHaveBeenNthCalledWith(
			2,
			'user.organizations',
			'userOrganization',
			'userOrganization.organizationId = :organizationId AND userOrganization.isActive = :isActive',
			{
				organizationId: 'org-1',
				isActive: true
			}
		)
		expect(queryBuilder.andWhere).toHaveBeenCalledWith(expect.anything(), {
			superAdminRole: RolesEnum.SUPER_ADMIN
		})
	})

	it('removes memberships and external identity bindings before soft deleting the user', async () => {
		userRepository.findOne.mockResolvedValue({
			id: 'user-1',
			tenantId: 'tenant-1',
			role: {
				name: RolesEnum.ADMIN
			}
		})

		const queryBuilder = {
			innerJoin: jest.fn().mockReturnThis(),
			where: jest.fn().mockReturnThis(),
			andWhere: jest.fn().mockReturnThis(),
			getCount: jest.fn().mockResolvedValue(1)
		}
		userRepository.createQueryBuilder.mockReturnValue(queryBuilder)
		transactionalUserRepository.softDelete.mockResolvedValue({ affected: 1 })
		externalIdentityBindingRepository.delete.mockResolvedValue({ affected: 1 })

		userOrganizationService.findAll.mockResolvedValue({
			items: [
				{
					id: 'membership-1',
					tenantId: 'tenant-1',
					organizationId: 'org-1',
					userId: 'user-1'
				},
				{
					id: 'membership-2',
					tenantId: 'tenant-1',
					organizationId: 'org-2',
					userId: 'user-1'
				}
			],
			total: 2
		})
		userOrganizationService.delete.mockResolvedValue({ affected: 1 })

		await service.deleteWithGuards('user-1')

		expect(userOrganizationService.findAll).toHaveBeenCalledWith({
			where: {
				userId: 'user-1',
				tenantId: 'tenant-1'
			}
		})
		expect(userOrganizationService.delete).toHaveBeenNthCalledWith(1, 'membership-1', {
			allowDeletingLastMembership: true
		})
		expect(userOrganizationService.delete).toHaveBeenNthCalledWith(2, 'membership-2', {
			allowDeletingLastMembership: true
		})
		expect(eventEmitter.emit).toHaveBeenNthCalledWith(
			1,
			'user.organization.deleted',
			expect.objectContaining({
				tenantId: 'tenant-1',
				organizationId: 'org-1',
				userId: 'user-1'
			})
		)
		expect(eventEmitter.emit).toHaveBeenNthCalledWith(
			2,
			'user.organization.deleted',
			expect.objectContaining({
				tenantId: 'tenant-1',
				organizationId: 'org-2',
				userId: 'user-1'
			})
		)
		expect(userRepository.manager.transaction).toHaveBeenCalledTimes(1)
		expect(externalIdentityBindingRepository.delete).toHaveBeenCalledWith({
			tenantId: 'tenant-1',
			userId: 'user-1'
		})
		expect(transactionalUserRepository.softDelete).toHaveBeenCalledWith({
			id: 'user-1',
			tenantId: 'tenant-1'
		})
	})

	it('rejects profile updates for technical users', async () => {
		service.findOneByIdString = jest.fn().mockResolvedValue({
			id: 'technical-user-1',
			type: UserType.COMMUNICATION,
			role: {
				name: RolesEnum.ADMIN
			}
		})

		await expect(
			service.updateProfile('technical-user-1', {
				id: 'technical-user-1',
				username: 'updated-technical-user'
			} as any)
		).rejects.toBeInstanceOf(BadRequestException)
	})
	it('requires user-management permission for activation changes, including self updates', async () => {
		RequestContext.hasAnyPermission.mockReturnValue(false)
		await expect(service.updateProfile('requester-1', { isActive: true } as never)).rejects.toMatchObject({
			status: 403
		})
	})
	it('rejects non-boolean activation input before persisting a profile', async () => {
		await expect(service.updateProfile('user-1', { isActive: 'false' } as never)).rejects.toMatchObject({
			status: 400
		})
	})

	it('rejects password resets for technical users', async () => {
		service.findOne = jest.fn().mockResolvedValue({
			id: 'technical-user-1',
			type: UserType.COMMUNICATION,
			role: {
				name: RolesEnum.ADMIN
			}
		})

		await expect(service.resetPassword('technical-user-1', undefined, 'new-password')).rejects.toBeInstanceOf(
			BadRequestException
		)
	})

	it('rejects user deletion for technical users', async () => {
		service.findOneByIdWithinTenant = jest.fn().mockResolvedValue({
			id: 'technical-user-1',
			tenantId: 'tenant-1',
			type: UserType.COMMUNICATION,
			role: {
				name: RolesEnum.ADMIN
			}
		})

		await expect(service.deleteWithGuards('technical-user-1')).rejects.toBeInstanceOf(BadRequestException)
		expect(userOrganizationService.findAll).not.toHaveBeenCalled()
		expect(userRepository.softDelete).not.toHaveBeenCalled()
	})

	it('excludes super admins from organization non-member search results', async () => {
		const queryBuilder = {
			leftJoin: jest.fn().mockReturnThis(),
			where: jest.fn().mockReturnThis(),
			andWhere: jest.fn().mockReturnThis(),
			take: jest.fn().mockReturnThis(),
			getManyAndCount: jest.fn().mockResolvedValue([[], 0])
		}
		userRepository.createQueryBuilder.mockReturnValue(queryBuilder)

		const result = await service.search('ada', 'org-1', 'non-members')

		expect(result).toEqual({ items: [], total: 0 })
		expect(queryBuilder.leftJoin).toHaveBeenCalledWith('user.role', 'role')
		expect(queryBuilder.andWhere).toHaveBeenCalledWith('user.type = :userType', { userType: UserType.USER })
		expect(queryBuilder.andWhere).toHaveBeenCalledWith('(role.name IS NULL OR role.name != :superAdminRole)', {
			superAdminRole: RolesEnum.SUPER_ADMIN
		})
	})
})
