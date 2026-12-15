jest.mock('../core/context', () => ({
	RequestContext: {
		currentTenantId: jest.fn(),
		currentUser: jest.fn(),
		currentUserId: jest.fn(),
		getOrganizationId: jest.fn()
	}
}))

import type { Cache } from 'cache-manager'
import type { EventEmitter2 } from '@nestjs/event-emitter'
import type { Repository } from 'typeorm'
import { RolesEnum, type IUser, type IUserOrganization } from '@xpert-ai/contracts'
import { RequestContext } from '../core/context'
import { EVENT_USER_ORGANIZATION_CREATED, EVENT_USER_ORGANIZATION_DELETED } from '../user/events'
import { UserOrganization } from './user-organization.entity'
import { UserOrganizationService } from './user-organization.services'

describe('UserOrganizationService', () => {
	const userOrganizationRepository = {
		find: jest.fn(),
		findOne: jest.fn(),
		delete: jest.fn(),
		update: jest.fn(),
		create: jest.fn((entity) => entity),
		save: jest.fn()
	}
	const eventEmitter = {
		emit: jest.fn()
	}
	const cacheManager = {
		set: jest.fn()
	}

	let service: UserOrganizationService

	beforeEach(() => {
		jest.clearAllMocks()
		jest.mocked(RequestContext.currentTenantId).mockReturnValue('tenant-1')
		jest.mocked(RequestContext.currentUserId).mockReturnValue('actor-1')
		jest.mocked(RequestContext.getOrganizationId).mockReturnValue('org-1')
		userOrganizationRepository.findOne.mockResolvedValue(null)
		userOrganizationRepository.find.mockResolvedValue([])
		userOrganizationRepository.delete.mockResolvedValue({ affected: 3 })
		userOrganizationRepository.update.mockResolvedValue({ affected: 1 })
		userOrganizationRepository.save.mockImplementation(async (entity) => ({
			...entity,
			id: 'membership-1'
		}))

		service = new UserOrganizationService(
			userOrganizationRepository as unknown as Repository<UserOrganization>,
			eventEmitter as unknown as EventEmitter2,
			cacheManager as unknown as Cache
		)
	})

	it('skips super admin users instead of creating organization memberships', async () => {
		const ensureMembership = jest.spyOn(service, 'ensureMembership')

		const result = await service.addUserToOrganization(
			{
				id: 'super-admin-1',
				tenantId: 'tenant-1',
				role: {
					name: RolesEnum.SUPER_ADMIN
				}
			} as IUser,
			'org-1'
		)

		expect(result).toEqual([])
		expect(ensureMembership).not.toHaveBeenCalled()
		expect(userOrganizationRepository.findOne).not.toHaveBeenCalled()
	})

	it('creates requested memberships for non-super-admin users', async () => {
		const membership = {
			id: 'membership-1',
			tenantId: 'tenant-1',
			organizationId: 'org-1',
			userId: 'admin-1',
			isDefault: true,
			isActive: true
		} as IUserOrganization
		const ensureMembership = jest.spyOn(service, 'ensureMembership').mockResolvedValue(membership)

		const result = await service.addUserToOrganization(
			{
				id: 'admin-1',
				tenantId: 'tenant-1',
				role: {
					name: RolesEnum.ADMIN
				}
			} as IUser,
			'org-1'
		)

		expect(result).toBe(membership)
		expect(ensureMembership).toHaveBeenCalledWith({
			organizationId: 'org-1',
			tenantId: 'tenant-1',
			userId: 'admin-1'
		})
	})

	it('defers transactional membership side effects until the transaction has completed', async () => {
		const manager = {
			getRepository: jest.fn(() => userOrganizationRepository)
		}

		const result = await service.ensureMembershipInTransaction(manager as never, {
			organizationId: 'org-1',
			tenantId: 'tenant-1',
			userId: 'user-1'
		})

		expect(result).toMatchObject({
			created: true,
			membership: {
				id: 'membership-1',
				organizationId: 'org-1',
				tenantId: 'tenant-1',
				userId: 'user-1',
				isDefault: true,
				isActive: true
			}
		})
		expect(cacheManager.set).not.toHaveBeenCalled()
		expect(eventEmitter.emit).not.toHaveBeenCalled()

		await service.completeMembershipCreation({
			organizationId: 'org-1',
			tenantId: 'tenant-1',
			userId: 'user-1'
		})

		expect(cacheManager.set).toHaveBeenCalled()
		expect(eventEmitter.emit).toHaveBeenCalledWith(
			EVENT_USER_ORGANIZATION_CREATED,
			expect.objectContaining({
				tenantId: 'tenant-1',
				organizationId: 'org-1',
				userId: 'user-1'
			})
		)
	})

	it('bulk removes organization memberships and preserves per-user side effects', async () => {
		userOrganizationRepository.find
			.mockResolvedValueOnce([
				{
					id: 'membership-1',
					tenantId: 'tenant-1',
					organizationId: 'org-1',
					userId: 'user-1',
					isDefault: true,
					isActive: true
				},
				{
					id: 'membership-2',
					tenantId: 'tenant-1',
					organizationId: 'org-1',
					userId: 'user-2',
					isDefault: false,
					isActive: true
				},
				{
					id: 'membership-3',
					tenantId: 'tenant-1',
					organizationId: 'org-1',
					userId: 'user-3',
					isDefault: true,
					isActive: true
				}
			])
			.mockResolvedValueOnce([
				{
					id: 'membership-4',
					tenantId: 'tenant-1',
					organizationId: 'org-2',
					userId: 'user-1',
					isDefault: false,
					isActive: false
				},
				{
					id: 'membership-5',
					tenantId: 'tenant-1',
					organizationId: 'org-3',
					userId: 'user-1',
					isDefault: false,
					isActive: true
				}
			])

		await service.deleteByOrganizationForOrganizationRemoval({
			tenantId: 'tenant-1',
			organizationId: 'org-1'
		})

		expect(userOrganizationRepository.delete).toHaveBeenCalledTimes(1)
		expect(userOrganizationRepository.delete).toHaveBeenCalledWith({
			tenantId: 'tenant-1',
			organizationId: 'org-1'
		})
		expect(userOrganizationRepository.update).toHaveBeenCalledWith(
			'membership-5',
			expect.objectContaining({
				id: 'membership-5',
				isDefault: true,
				updatedById: 'actor-1'
			})
		)
		expect(cacheManager.set).toHaveBeenCalledTimes(3)
		expect(cacheManager.set).toHaveBeenCalledWith(
			'user:me:feature-context:user-version:tenant-1:user-1',
			expect.any(String),
			86_400_000
		)
		expect(cacheManager.set).toHaveBeenCalledWith(
			'user:me:feature-context:user-version:tenant-1:user-2',
			expect.any(String),
			86_400_000
		)
		expect(cacheManager.set).toHaveBeenCalledWith(
			'user:me:feature-context:user-version:tenant-1:user-3',
			expect.any(String),
			86_400_000
		)
		expect(eventEmitter.emit).toHaveBeenCalledTimes(3)
		expect(eventEmitter.emit).toHaveBeenCalledWith(
			EVENT_USER_ORGANIZATION_DELETED,
			expect.objectContaining({
				tenantId: 'tenant-1',
				organizationId: 'org-1',
				userId: 'user-1'
			})
		)
	})

	it('marks the current organization entry guide as auto shown on the membership preferences', async () => {
		const membership = {
			id: 'membership-1',
			tenantId: 'tenant-1',
			organizationId: 'org-1',
			userId: 'actor-1',
			isDefault: true,
			isActive: true,
			preferences: {
				defaultWorkspaceId: 'workspace-1'
			}
		}
		const updatedMembership = {
			...membership,
			preferences: {
				defaultWorkspaceId: 'workspace-1',
				entryGuides: {
					bosi: {
						autoShownAt: '2026-07-02T00:00:00.000Z'
					}
				}
			}
		}
		userOrganizationRepository.findOne
			.mockResolvedValueOnce(membership)
			.mockResolvedValueOnce(membership)
			.mockResolvedValueOnce(updatedMembership)

		const result = await service.markCurrentUserEntryGuideAutoShown('bosi', new Date('2026-07-02T00:00:00.000Z'))

		expect(userOrganizationRepository.findOne).toHaveBeenCalledWith({
			where: {
				organizationId: 'org-1',
				tenantId: 'tenant-1',
				userId: 'actor-1'
			}
		})
		expect(userOrganizationRepository.update).toHaveBeenCalledWith(
			'membership-1',
			expect.objectContaining({
				preferences: {
					defaultWorkspaceId: 'workspace-1',
					entryGuides: {
						bosi: {
							autoShownAt: '2026-07-02T00:00:00.000Z'
						},
						clawxpert: {
							autoShownAt: '2026-07-02T00:00:00.000Z'
						}
					}
				}
			})
		)
		expect(result.preferences?.entryGuides?.bosi?.autoShownAt).toBe('2026-07-02T00:00:00.000Z')
	})

	it('reuses the historical guide timestamp for either client without rewriting membership data', async () => {
		const membership = {
			id: 'membership-1',
			tenantId: 'tenant-1',
			organizationId: 'org-1',
			userId: 'actor-1',
			preferences: {
				defaultWorkspaceId: 'workspace-1',
				entryGuides: { clawxpert: { autoShownAt: '2026-07-01T00:00:00.000Z' } }
			}
		}
		userOrganizationRepository.findOne.mockResolvedValue(membership)
		await expect(service.markCurrentUserEntryGuideAutoShown('bosi')).resolves.toBe(membership)
		await expect(service.markCurrentUserEntryGuideAutoShown('clawxpert')).resolves.toBe(membership)
		expect(userOrganizationRepository.update).not.toHaveBeenCalled()
	})

	it('does not rewrite an entry guide preference that has already been auto shown', async () => {
		const membership = {
			id: 'membership-1',
			tenantId: 'tenant-1',
			organizationId: 'org-1',
			userId: 'actor-1',
			isDefault: true,
			isActive: true,
			preferences: {
				entryGuides: {
					bosi: {
						autoShownAt: '2026-07-01T00:00:00.000Z'
					}
				}
			}
		}
		userOrganizationRepository.findOne.mockResolvedValue(membership)

		const result = await service.markCurrentUserEntryGuideAutoShown('bosi')

		expect(result).toBe(membership)
		expect(userOrganizationRepository.update).not.toHaveBeenCalled()
	})
})
