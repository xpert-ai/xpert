jest.mock('../../user/user.service', () => ({ UserService: class UserService {} }))

import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { IUser, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { IsNull, Not } from 'typeorm'
import { ApiKey } from '../api-key.entity'
import { ApiKeyService } from '../api-key.service'
import { UserService } from '../../user/user.service'
import { ExecutionUserLoader } from '../../user/execution-identity/execution-user-loader'
import { hashPersonalApiKey } from './personal-api-key-token'

describe('Personal credentials in ApiKeyService', () => {
	const owner: IUser = { id: 'owner', tenantId: 'tenant', type: UserType.USER }
	const token = `sk-user-${'a'.repeat(43)}`
	const repository = {
		find: jest.fn(),
		findOne: jest.fn(),
		create: jest.fn(),
		save: jest.fn(),
		update: jest.fn(),
		findAndCount: jest.fn(),
		count: jest.fn(),
		delete: jest.fn()
	}
	let service: ApiKeyService
	let key: ApiKey

	beforeEach(async () => {
		jest.restoreAllMocks()
		jest.resetAllMocks()
		jest.spyOn(RequestContext, 'currentUser').mockReturnValue(owner)
		jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(owner.id)
		jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(owner.tenantId)
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('selected-org')
		jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
		key = Object.assign(new ApiKey(), {
			id: 'key',
			resourceScope: null,
			userId: owner.id,
			tenantId: owner.tenantId,
			organizationId: null,
			name: 'CLI',
			prefix: token.slice(0, 16),
			token: hashPersonalApiKey(token),
			createdAt: new Date(),
			validUntil: null,
			lastUsedAt: null,
			revokedAt: null,
			user: { ...owner, employee: { id: 'employee' } }
		})
		repository.create.mockImplementation((input) => input)
		repository.save.mockImplementation(async (input) => ({ ...key, ...input }))
		repository.update.mockResolvedValue({ affected: 1 })
		repository.findAndCount.mockResolvedValue([[], 0])
		repository.count.mockResolvedValue(0)
		const module = await Test.createTestingModule({
			providers: [
				ApiKeyService,
				{ provide: getRepositoryToken(ApiKey), useValue: repository },
				{ provide: UserService, useValue: {} },
				{
					provide: ExecutionUserLoader,
					useValue: {
						load: async (id: string, tenantId: string) => ({
							id,
							tenantId,
							type: id === owner.id ? UserType.USER : UserType.COMMUNICATION
						})
					}
				}
			]
		}).compile()
		service = module.get(ApiKeyService)
	})
	afterEach(() => jest.restoreAllMocks())

	it('creates a user binding in api_key, hashing the token and ignoring the selected organization', async () => {
		const result = await service.createPersonal({ name: 'CLI', lifetime: '90' })
		expect(result.token).toMatch(/^sk-user-[A-Za-z0-9_-]{43}$/)
		expect(repository.save).toHaveBeenCalledWith(
			expect.objectContaining({
				resourceScope: null,
				userId: owner.id,
				tenantId: owner.tenantId,
				createdById: owner.id,
				organizationId: null,
				token: hashPersonalApiKey(result.token)
			})
		)
		expect(JSON.stringify(repository.save.mock.calls)).not.toContain(result.token)
		expect(result.key).not.toHaveProperty('token')
		expect(new Date(result.key.expiresAt).getTime() - Date.now()).toBeGreaterThan(89 * 86400000)
	})

	it('supports independently generated non-expiring credentials', async () => {
		const first = await service.createPersonal({ name: 'A', lifetime: 'never' })
		const second = await service.createPersonal({ name: 'B', lifetime: 'never' })
		expect(first.key.expiresAt).toBeNull()
		expect(first.token).not.toBe(second.token)
	})

	it('lists only current-owner metadata across organization selections', async () => {
		repository.find.mockResolvedValue([key])
		const first = await service.listPersonal()
		jest.mocked(RequestContext.getOrganizationId).mockReturnValue('another-org')
		expect(await service.listPersonal()).toEqual(first)
		expect(repository.find).toHaveBeenLastCalledWith(
			expect.objectContaining({
				where: {
					prefix: Not(IsNull()),
					resourceScope: IsNull(),
					userId: owner.id,
					tenantId: owner.tenantId,
					organizationId: IsNull()
				}
			})
		)
		expect(JSON.stringify(first)).not.toContain(key.token)
		expect(first[0]).not.toHaveProperty('userId')
	})

	it('only revokes the current owner and tenant personal binding', async () => {
		repository.update.mockResolvedValue({ affected: 0 })
		await expect(service.revokePersonal('foreign')).rejects.toBeInstanceOf(NotFoundException)
		expect(repository.update).toHaveBeenCalledWith(
			{
				id: 'foreign',
				prefix: Not(IsNull()),
				resourceScope: IsNull(),
				userId: owner.id,
				tenantId: owner.tenantId,
				organizationId: IsNull(),
				revokedAt: IsNull()
			},
			{ revokedAt: expect.any(Date) }
		)
	})

	it('denies personal-key management to technical or delegated principals', async () => {
		jest.mocked(RequestContext.currentUser).mockReturnValue({ ...owner, type: UserType.COMMUNICATION })
		await expect(service.createPersonal({ name: 'CLI', lifetime: 'never' })).rejects.toBeInstanceOf(
			ForbiddenException
		)
		jest.mocked(RequestContext.currentUser).mockReturnValue(owner)
		jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue({ ...owner, principalType: 'client_secret' })
		await expect(service.listPersonal()).rejects.toBeInstanceOf(ForbiddenException)
		await expect(service.revokePersonal('key')).rejects.toBeInstanceOf(ForbiddenException)
	})

	it('restores the human identity and disallows impersonation or resource-principal conversion', async () => {
		expect(service.resolvePersonalUser(key)).toMatchObject({ ...owner, employeeId: 'employee' })
		expect(service.resolvePersonalUser(key)).not.toHaveProperty('principalType')
		expect(() => service.resolvePersonalUser(key, 'another-user')).toThrow(UnauthorizedException)
		await expect(service.resolvePrincipal(key)).rejects.toBeInstanceOf(UnauthorizedException)
	})

	it.each([
		{ user: null },
		{ user: { ...owner, deletedAt: new Date() } },
		{ user: { ...owner, type: UserType.COMMUNICATION } },
		{ userId: 'other' },
		{ prefix: null },
		{ tenantId: 'other' },
		{ organizationId: 'org' }
	])('rejects an invalid personal owner binding: %j', (change) => {
		expect(() => service.resolvePersonalUser({ ...key, ...change })).toThrow(UnauthorizedException)
	})

	it('checks expiry/revocation including races when recording usage', async () => {
		key.validUntil = new Date()
		await expect(service.recordUse(key)).rejects.toBeInstanceOf(UnauthorizedException)
		expect(repository.update).not.toHaveBeenCalled()
		key.validUntil = null
		key.revokedAt = new Date()
		await expect(service.recordUse(key)).rejects.toBeInstanceOf(UnauthorizedException)
		key.revokedAt = null
		repository.update.mockResolvedValue({ affected: 0 })
		await expect(service.recordUse(key)).rejects.toBeInstanceOf(UnauthorizedException)
		expect(repository.update).toHaveBeenCalledWith(
			expect.arrayContaining([
				expect.objectContaining({
					id: key.id,
					token: key.token,
					userId: key.userId,
					revokedAt: IsNull()
				})
			]),
			{ lastUsedAt: expect.any(Date) }
		)
	})

	it('rejects empty identities, malformed audiences and human service accounts', async () => {
		await expect(service.create({ userId: '', resourceScope: null })).rejects.toThrow(BadRequestException)
		await expect(
			service.create({ userId: 'u', resourceScope: { kind: 'workspace', workspaceId: '' } })
		).rejects.toThrow(BadRequestException)
		await expect(service.create({ userId: owner.id, resourceScope: null })).rejects.toThrow(ForbiddenException)
		expect(repository.save).not.toHaveBeenCalled()
	})

	it('scopes management to the exact owner and organization and never changes the binding', async () => {
		const resourceScope = { kind: 'workspace', workspaceId: 'ws' } as const
		await service.create({ userId: owner.id, resourceScope })
		expect(repository.save).toHaveBeenCalledWith(
			expect.objectContaining({
				userId: owner.id,
				createdById: owner.id,
				resourceScope,
				token: expect.stringMatching(/^sk-x-/)
			})
		)
		await service.revoke({ resourceScope }, 'key')
		expect(repository.update).toHaveBeenCalledWith(
			{
				id: 'key',
				tenantId: owner.tenantId,
				organizationId: 'selected-org',
				prefix: IsNull(),
				resourceScope: expect.objectContaining({
					objectLiteralParameters: { boundScope: JSON.stringify(resourceScope) }
				}),
				revokedAt: IsNull()
			},
			{ revokedAt: expect.any(Date) }
		)
	})

	it('rejects missing, malformed or cross-organization credentials before delegation', async () => {
		const credential = { ...key, token: 'sk-x-' + 'x'.repeat(100), prefix: null, organizationId: 'org' }
		for (const change of [
			{ userId: '' },
			{ resourceScope: undefined },
			{ resourceScope: { kind: 'workspace' as const, workspaceId: '' } }
		]) {
			await expect(
				service.resolvePrincipal({ ...credential, ...change }, { requestedUserId: 'actor' })
			).rejects.toThrow(UnauthorizedException)
		}
		await expect(service.resolvePrincipal(credential, { requestedOrganizationId: 'another' })).rejects.toThrow(
			UnauthorizedException
		)
	})
})
