import { SecretTokenStrategy } from './secret-token.strategy'
import { ApiKeyBindingType, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { UnauthorizedException } from '@nestjs/common'
import type { QueryBus } from '@nestjs/cqrs'
import { IncomingHttpHeaders, IncomingMessage } from 'http'
import { ResolveClientSecretPrincipalQuery } from './queries/index'
import type { ApiKeyService } from '../api-key/api-key.service'
import type { SecretTokenService } from './secret-token.service'

jest.mock('../api-key/api-key.service', () => ({
	ApiKeyService: class ApiKeyService {}
}))

jest.mock('./secret-token.service', () => ({
	SecretTokenService: class SecretTokenService {}
}))

describe('SecretTokenStrategy', () => {
	const ORGANIZATION_SCOPE = 'organization'
	const TENANT_SCOPE = 'tenant'

	function createStrategy(requestedOrganizationId: string | null) {
		const secretTokenService = {
			findBySecret: jest.fn().mockResolvedValue({
				entityId: 'api-key-1',
				createdById: 'end-user-1',
				validUntil: new Date(Date.now() + 60_000),
				expired: false
			})
		}
		const apiKeyService = {
			findOneOrFailByIdString: jest.fn().mockResolvedValue({
				record: {
					id: 'api-key-1',
					tenantId: 'tenant-1',
					createdById: 'owner-user-1'
				}
			}),
			recordUse: jest.fn().mockResolvedValue(undefined),
			resolvePrincipal: jest.fn().mockResolvedValue({
				id: 'end-user-1',
				tenantId: 'tenant-1',
				requestedOrganizationId,
				principalType: 'client_secret'
			})
		}

		const queries = { execute: jest.fn() }
		return {
			strategy: new SecretTokenStrategy(
				secretTokenService as unknown as SecretTokenService,
				apiKeyService as unknown as ApiKeyService,
				queries as unknown as QueryBus
			),
			secretTokenService,
			apiKeyService,
			queries
		}
	}
	async function authenticate(strategy: SecretTokenStrategy, req: { headers: IncomingHttpHeaders }) {
		return new Promise<unknown>((resolve, reject) => {
			Object.assign(strategy, { success: resolve, fail: reject, error: reject })
			strategy.authenticate(req as IncomingMessage, { session: false })
		})
	}

	it('restores organization scope headers after resolving the business principal', async () => {
		const { strategy, apiKeyService } = createStrategy('org-1')
		const req = {
			headers: {
				'x-client-secret': 'cs-x-1',
				'organization-id': ' org-1 '
			}
		}

		const principal = await authenticate(strategy, req)

		expect(apiKeyService.resolvePrincipal).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'api-key-1' }),
			expect.objectContaining({
				requestedUserId: 'end-user-1',
				requestedOrganizationId: 'org-1',
				principalType: 'client_secret'
			})
		)
		expect(principal).toMatchObject({
			requestedOrganizationId: 'org-1',
			principalType: 'client_secret'
		})
		expect(req.headers).toMatchObject({
			'organization-id': 'org-1',
			'x-scope-level': ORGANIZATION_SCOPE
		})
	})

	it('falls back to tenant scope when the resolved principal has no organization context', async () => {
		const { strategy } = createStrategy(null)
		const req = {
			headers: {
				'x-client-secret': 'cs-x-1',
				'organization-id': 'org-1'
			}
		}

		await authenticate(strategy, req)

		expect(req.headers['organization-id']).toBeUndefined()
		expect(req.headers['x-scope-level']).toBe(TENANT_SCOPE)
	})

	it('rejects a personal key row used as an API_KEY client-secret binding', async () => {
		const { strategy, apiKeyService } = createStrategy(null)
		apiKeyService.findOneOrFailByIdString.mockResolvedValue({
			record: {
				id: 'personal',
				tenantId: 'tenant-1',
				createdById: 'owner-user-1',
				type: ApiKeyBindingType.USER
			}
		})
		await expect(authenticate(strategy, { headers: { 'x-client-secret': 'cs-x-test' } })).rejects.toBeInstanceOf(
			UnauthorizedException
		)
		expect(apiKeyService.resolvePrincipal).not.toHaveBeenCalled()
		expect(apiKeyService.recordUse).not.toHaveBeenCalled()
	})

	const bound = {
		id: 'secret',
		type: SecretTokenBindingType.PUBLIC,
		tenantId: 'tenant',
		organizationId: 'org',
		createdById: 'visitor',
		entityId: 'revision',
		token: 'stored-secret',
		validUntil: new Date(Date.now() + 60_000)
	}
	const visitor = {
		id: bound.createdById,
		type: UserType.COMMUNICATION,
		tenantId: bound.tenantId,
		principalType: 'client_secret',
		clientSecretBindingType: bound.type,
		clientSecretId: bound.id,
		clientSecretExpiresAt: bound.validUntil,
		requestedOrganizationId: bound.organizationId,
		resourceScope: { kind: 'project', projectId: bound.entityId }
	}

	it('only passes stored binding metadata to the domain and pins visitor headers', async () => {
		const { strategy, secretTokenService, queries, apiKeyService } = createStrategy(null)
		secretTokenService.findBySecret.mockResolvedValue(bound)
		queries.execute.mockResolvedValue(visitor)
		const req = {
			headers: {
				'x-client-secret': 'raw-secret',
				'tenant-id': 'other',
				'organization-id': 'other',
				'x-principal-user-id': 'owner'
			}
		}
		await expect(authenticate(strategy, req)).resolves.toBe(visitor)
		const [[query]] = queries.execute.mock.calls
		expect(query).toBeInstanceOf(ResolveClientSecretPrincipalQuery)
		expect(query.credential).toMatchObject({
			id: 'secret',
			createdById: 'visitor',
			tenantId: 'tenant',
			organizationId: 'org',
			entityId: 'revision'
		})
		expect(Object.keys(query)).toEqual(['credential'])
		expect(Object.isFrozen(query.credential)).toBe(true)
		expect(query.credential.expiresAt).toBe(bound.validUntil.getTime())
		expect(JSON.stringify(query)).not.toMatch(/stored-secret|raw-secret/)
		expect(req.headers).toMatchObject({ 'tenant-id': 'tenant', 'organization-id': 'org' })
		expect(req.headers).not.toHaveProperty('x-principal-user-id')
		expect(apiKeyService.findOneOrFailByIdString).not.toHaveBeenCalled()
	})

	it.each([
		{ id: 'other' },
		{ tenantId: 'other' },
		{ requestedOrganizationId: 'other' },
		{ requestedUserId: 'other' },
		{ isActive: false },
		{ clientSecretExpiresAt: undefined },
		{ clientSecretExpiresAt: new Date(0) },
		{ clientSecretId: 'other' },
		{ principalType: 'api_key' },
		{ clientSecretBindingType: SecretTokenBindingType.USER_XPERT },
		{ resourceScope: { kind: 'project', projectId: 'wrong' } },
		{ resourceScope: { kind: 'project', xpertId: bound.entityId } },
		{ resourceScope: { kind: 'unknown', projectId: bound.entityId } },
		{ resourceScope: undefined }
	])('rejects a resolver result inconsistent with the credential: %j', async (change) => {
		const { strategy, secretTokenService, queries, apiKeyService } = createStrategy(null)
		secretTokenService.findBySecret.mockResolvedValue(bound)
		queries.execute.mockResolvedValue({ ...visitor, ...change })
		await expect(authenticate(strategy, { headers: { 'x-client-secret': 'cs-x-test' } })).rejects.toBeInstanceOf(
			UnauthorizedException
		)
		expect(apiKeyService.findOneOrFailByIdString).not.toHaveBeenCalled()
	})

	it.each([SecretTokenBindingType.USER_XPERT, SecretTokenBindingType.ENTERPRISE_XPERT])(
		'pins the identity headers and expiry of every resource-bound credential including %s',
		async (type) => {
			const { strategy, secretTokenService, queries } = createStrategy(null)
			secretTokenService.findBySecret.mockResolvedValue({ ...bound, type })
			const principal = {
				...visitor,
				type: UserType.USER,
				clientSecretBindingType: type,
				resourceScope: { kind: 'assistant', xpertId: bound.entityId }
			}
			const req = {
				headers: { 'x-client-secret': 'cs-x-test', 'tenant-id': 'other', 'x-principal-user-id': 'other' }
			}
			queries.execute
				.mockResolvedValueOnce(principal)
				.mockResolvedValueOnce({ ...principal, clientSecretExpiresAt: undefined })
			await expect(authenticate(strategy, req)).resolves.toBe(principal)
			expect(req.headers['tenant-id']).toBe(bound.tenantId)
			expect(req.headers).not.toHaveProperty('x-principal-user-id')
			await expect(authenticate(strategy, req)).rejects.toThrow(UnauthorizedException)
		}
	)

	it('rejects invalid records before dispatching a query', async () => {
		const { strategy, secretTokenService, queries } = createStrategy(null)
		for (const change of [
			{ validUntil: new Date(NaN) },
			{ type: 'unsupported' },
			{ id: '' },
			{ entityId: '' },
			{ createdById: '' },
			{ tenantId: '' }
		]) {
			secretTokenService.findBySecret.mockResolvedValueOnce({ ...bound, ...change })
			await expect(authenticate(strategy, { headers: { 'x-client-secret': 'cs-x-test' } })).rejects.toThrow(
				UnauthorizedException
			)
		}
		expect(queries.execute).not.toHaveBeenCalled()
	})

	it('never falls back to a parent key on unknown bindings or missing handlers', async () => {
		const { strategy, secretTokenService, queries, apiKeyService } = createStrategy(null)
		secretTokenService.findBySecret
			.mockResolvedValueOnce({ ...bound, type: 'unsupported' })
			.mockResolvedValueOnce(bound)
		queries.execute.mockRejectedValueOnce(new Error('resolver unavailable'))
		for (let i = 0; i < 2; i++) {
			await expect(
				authenticate(strategy, { headers: { 'x-client-secret': 'cs-x-test' } })
			).rejects.toBeInstanceOf(UnauthorizedException)
		}
		expect(apiKeyService.findOneOrFailByIdString).not.toHaveBeenCalled()
	})

	it('returns 401 for an expired conversation credential', async () => {
		const { strategy, secretTokenService } = createStrategy('org-1')
		secretTokenService.findBySecret.mockResolvedValue({
			type: SecretTokenBindingType.USER_CONVERSATION,
			validUntil: new Date(0)
		} as never)
		await expect(
			authenticate(strategy, { headers: { authorization: 'Bearer cs-x-expired' } })
		).rejects.toBeInstanceOf(UnauthorizedException)
	})
	it.each(['revoked', 'deleted'] as const)(
		'rejects a %s conversation credential before restoring its user',
		async (state) => {
			const { strategy, secretTokenService, queries } = createStrategy('org-1')
			if (state === 'deleted') secretTokenService.findBySecret.mockRejectedValue(new UnauthorizedException())
			else
				secretTokenService.findBySecret.mockResolvedValue({
					type: SecretTokenBindingType.USER_CONVERSATION,
					validUntil: new Date(Date.now() + 60_000),
					expired: true
				} as never)
			await expect(
				authenticate(strategy, { headers: { authorization: 'Bearer cs-x-revoked' } })
			).rejects.toBeInstanceOf(UnauthorizedException)
			expect(queries.execute).not.toHaveBeenCalled()
		}
	)
})
