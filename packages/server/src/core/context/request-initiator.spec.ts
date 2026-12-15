import { SecretTokenBindingType, UserType, type IApiPrincipal, type IUser } from '@xpert-ai/contracts'
import { RequestContext, runWithRequestContext } from '@xpert-ai/plugin-sdk'
import { createExecutionIdentity, runWithExecutionIdentity } from '../../user/execution-identity/execution-identity'
import {
	bindAuthenticatedInitiator,
	bindQueuedInitiator,
	inheritRequestInitiator,
	isInteractiveRequestInitiator
} from './request-initiator'

const user = { id: 'u', tenantId: 'tenant', type: UserType.USER }
const org = { 'organization-id': 'org', 'x-request-id': 'repeated' }
function session(changes: Partial<IApiPrincipal> = {}): IApiPrincipal {
	return {
		...user,
		principalType: 'client_secret',
		clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
		clientSecretId: 'secret-id',
		clientSecretExpiresAt: new Date(Date.now() + 60000),
		requestedUserId: 'u',
		requestedOrganizationId: 'org',
		resourceScope: { kind: 'assistant', xpertId: 'creator' },
		grantSource: { kind: 'assistant' },
		...changes
	}
}
function within<T>(request: { headers: Record<string, string>; user?: IUser }, check: () => T): T {
	let value: T
	runWithRequestContext(request, {}, () => {
		value = check()
	})
	return value
}

it('has no ambient initiator before admission and binds a read-only projection only once', () => {
	const request: { headers: Record<string, string>; user?: IUser } = {
		headers: { ...org, 'x-principal-user-id': 'forged' }
	}
	within(request, () => {
		bindAuthenticatedInitiator()
		expect(RequestContext.currentInitiator()).toBeNull()
		request.user = user
		bindAuthenticatedInitiator()
		const original = RequestContext.currentInitiator()
		expect(original).toEqual({ tenantId: 'tenant', organizationId: 'org', userId: 'u', authenticationType: 'user' })
		expect(isInteractiveRequestInitiator(original)).toBe(true)
		request.user = { ...user, id: 'executor', type: UserType.COMMUNICATION }
		request.headers['organization-id'] = 'another'
		bindAuthenticatedInitiator()
		expect(RequestContext.currentInitiator()).toBe(original)
		expect(RequestContext.currentInitiatorId()).toBe('u')
		expect(RequestContext.currentUserId()).toBe('executor')
		expect(RequestContext.getOrganizationId()).toBe('another')
		expect(isInteractiveRequestInitiator(original)).toBe(false)
		expect(Object.isFrozen(original)).toBe(true)
		expect(Reflect.set(RequestContext.currentRequestContext(), 'initiator', user)).toBe(false)
		expect(Object.keys(RequestContext.currentRequestContext())).not.toContain('initiator')
	})
	expect(RequestContext.currentInitiatorId()).toBeNull()
})
it('keeps the original credential check private and read-only on the authenticated context', () => {
	within({ headers: org, user: session() }, () => {
		const context = RequestContext.currentRequestContext()
		const previous = new Set(Object.getOwnPropertySymbols(context))
		bindAuthenticatedInitiator()
		const keys = Object.getOwnPropertySymbols(context).filter((key) => !previous.has(key))
		expect(keys).toHaveLength(1)
		const key = keys[0]
		expect(Object.getOwnPropertyDescriptor(context, key)).toMatchObject({
			enumerable: false,
			configurable: false,
			writable: false
		})
		expect(Reflect.has({ ...context }, key)).toBe(false)
		expect(Reflect.set(context, key, () => true)).toBe(false)
		expect(Reflect.deleteProperty(context, key)).toBe(false)
		expect(JSON.stringify(RequestContext.currentInitiator())).not.toContain('secret-id')
	})
})

it('does not transfer interactive access to the same user in nested or queued contexts', () => {
	within({ headers: org, user }, () => {
		bindAuthenticatedInitiator()
		const parent = RequestContext.currentRequestContext()
		const origin = RequestContext.currentInitiator()
		within({ headers: org, user }, () => {
			inheritRequestInitiator(parent)
			expect(RequestContext.currentInitiator()).toBe(origin)
			expect(isInteractiveRequestInitiator(origin)).toBe(false)
			const child = RequestContext.currentRequestContext()
			for (const key of Object.getOwnPropertySymbols(parent)) {
				expect(Reflect.has(child, key)).toBe(false)
				Object.defineProperty(child, key, Object.getOwnPropertyDescriptor(parent, key))
			}
			expect(isInteractiveRequestInitiator(origin)).toBe(false)
		})
		within({ headers: org, user }, () => {
			bindQueuedInitiator({ ...origin })
			bindAuthenticatedInitiator()
			expect(RequestContext.currentInitiator()).toEqual(origin)
			expect(isInteractiveRequestInitiator(RequestContext.currentInitiator())).toBe(false)
		})
		expect(isInteractiveRequestInitiator(origin)).toBe(true)
	})
})

it('rechecks the original audience and lifetime even after in-place mutations', () => {
	const principal = session()
	within({ headers: org, user: principal }, () => {
		bindAuthenticatedInitiator()
		const actor = RequestContext.currentInitiator()
		const scope = principal.resourceScope
		if (scope.kind !== 'assistant') throw new Error('Expected assistant scope')
		scope.xpertId = 'other'
		expect(isInteractiveRequestInitiator(actor)).toBe(false)
		scope.xpertId = 'creator'
		const expiry = principal.clientSecretExpiresAt.getTime()
		principal.clientSecretExpiresAt.setTime(expiry + 60000)
		expect(isInteractiveRequestInitiator(actor)).toBe(false)
		principal.clientSecretExpiresAt.setTime(expiry)
		expect(isInteractiveRequestInitiator(actor)).toBe(true)
		const clock = jest.spyOn(Date, 'now').mockReturnValue(expiry)
		try {
			expect(isInteractiveRequestInitiator(actor)).toBe(false)
		} finally {
			clock.mockRestore()
		}
	})
})

it('keeps requests with identical client-supplied IDs isolated', async () => {
	const values = await Promise.all(
		['alice', 'bob'].map((id) =>
			within({ headers: org, user: { ...user, id } }, async () => {
				bindAuthenticatedInitiator()
				const actor = RequestContext.currentInitiator()
				await new Promise((resolve) => setImmediate(resolve))
				within({ headers: org, user: { ...user, id } }, () => {
					bindAuthenticatedInitiator()
					expect(isInteractiveRequestInitiator(actor)).toBe(false)
				})
				expect(isInteractiveRequestInitiator(actor)).toBe(true)
				return RequestContext.currentInitiatorId()
			})
		)
	)
	expect(values).toEqual(['alice', 'bob'])
})
it('keeps grant details immutable without exposing credentials or permissions', () => {
	const principal = session({ grantSource: { kind: 'project', projectId: 'p' } })
	within({ headers: org, user: principal }, () => {
		bindAuthenticatedInitiator()
		const actor = RequestContext.currentInitiator()
		expect(actor).toEqual({
			tenantId: 'tenant',
			organizationId: 'org',
			userId: 'u',
			authenticationType: 'client_secret',
			grantSource: { kind: 'project', projectId: 'p' }
		})
		expect(Object.isFrozen(actor.grantSource)).toBe(true)
		expect(actor.grantSource).not.toBe(principal.grantSource)
		expect(isInteractiveRequestInitiator(actor)).toBe(true)
		principal.grantSource = { kind: 'project', projectId: 'other' }
		expect(isInteractiveRequestInitiator(actor)).toBe(false)
	})
})
it('does not treat a key owner, technical actor or a suspended user as an interacting member', () => {
	const key: IApiPrincipal = { ...user, principalType: 'api_key', ownerUserId: user.id }
	within({ headers: org, user: key }, () => {
		bindAuthenticatedInitiator()
		expect(RequestContext.currentInitiator()?.authenticationType).toBe('api_key')
		expect(RequestContext.currentInitiatorId()).toBeNull()
		expect(isInteractiveRequestInitiator(RequestContext.currentInitiator())).toBe(false)
	})
	within({ headers: {}, user: { ...user, type: UserType.COMMUNICATION } }, () => {
		bindAuthenticatedInitiator()
		expect(RequestContext.currentInitiator()?.authenticationType).toBe('service')
		expect(isInteractiveRequestInitiator(RequestContext.currentInitiator())).toBe(false)
	})
	within({ headers: org, user: { ...user, isActive: false } }, () => {
		bindAuthenticatedInitiator()
		expect(RequestContext.currentInitiator()).toBeNull()
	})
})
it('rejects substitution, expired sessions and changed scopes without mutating the source', () => {
	const invalid: Partial<IApiPrincipal>[] = [
		{ clientSecretId: 'new' },
		{ clientSecretExpiresAt: new Date(1) },
		{ clientSecretExpiresAt: new Date(Date.now() + 500000) },
		{ requestedUserId: 'other' },
		{ requestedOrganizationId: 'other' },
		{ tenantId: 'other' },
		{ id: 'other' },
		{ isActive: false },
		{ resourceScope: { kind: 'assistant', xpertId: 'other' } },
		{ grantSource: null },
		{ principalType: 'api_key' },
		{ clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT },
		{ clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT }
	]
	for (const change of invalid) {
		const request = { headers: org, user: session() }
		within(request, () => {
			bindAuthenticatedInitiator()
			const origin = RequestContext.currentInitiator()
			expect(isInteractiveRequestInitiator(origin)).toBe(true)
			Object.assign(request.user, change)
			expect(isInteractiveRequestInitiator(origin)).toBe(false)
			expect(RequestContext.currentInitiator()).toBe(origin)
		})
	}
})
it('inherits attribution across a nested identity switch but never the original interactive permission', async () => {
	const service = createExecutionIdentity(
		{ ...user, id: 'worker', type: UserType.COMMUNICATION },
		{ tenantId: 'tenant', userId: 'worker', kind: 'service' }
	)
	await within({ headers: org, user: session() }, async () => {
		bindAuthenticatedInitiator()
		const original = RequestContext.currentInitiator()
		await runWithExecutionIdentity(service, () => {
			expect(RequestContext.currentUserId()).toBe('worker')
			expect(RequestContext.currentApiPrincipal()).toBeNull()
			expect(RequestContext.currentInitiator()).toBe(original)
			expect(isInteractiveRequestInitiator(original)).toBe(false)
		})
		expect(isInteractiveRequestInitiator(original)).toBe(true)
	})
	await runWithExecutionIdentity(service, () => {
		expect(RequestContext.currentInitiatorId()).toBe('worker')
		expect(isInteractiveRequestInitiator(RequestContext.currentInitiator())).toBe(false)
	})
})

it('does not carry a tenant-local origin across tenants', async () => {
	const other = createExecutionIdentity(
		{ ...user, tenantId: 'other' },
		{ tenantId: 'other', userId: user.id, kind: 'user' }
	)
	await within({ headers: org, user }, async () => {
		bindAuthenticatedInitiator()
		await runWithExecutionIdentity(other, () => {
			expect(RequestContext.currentTenantId()).toBe('other')
			expect(RequestContext.currentInitiator()).toBeNull()
		})
		expect(RequestContext.currentInitiatorId()).toBe('u')
	})
})
