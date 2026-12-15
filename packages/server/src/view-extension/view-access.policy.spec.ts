import { ForbiddenException } from '@nestjs/common'
import {
	AIPermissionsEnum,
	SecretTokenBindingType,
	UserType,
	type IApiPrincipal,
	type XpertViewHostContext
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { currentViewAuthorization, viewAccessAllowed, viewPermissionsAllowed } from './view-access.policy'
import { authorizeFixtureView } from './view-authorization.test-fixture'

describe('platform View actor authorization', () => {
	let principal: IApiPrincipal
	const context: XpertViewHostContext = {
		hostType: 'agent',
		hostId: 'assistant',
		userId: 'visitor',
		tenantId: 'tenant',
		organizationId: 'org',
		permissions: [AIPermissionsEnum.CHAT_VIEW]
	}
	beforeEach(async () => {
		principal = {
			id: 'visitor',
			tenantId: 'tenant',
			type: UserType.COMMUNICATION,
			isActive: true,
			principalType: 'client_secret',
			clientSecretId: 'session',
			clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
			resourceScope: { kind: 'assistant', xpertId: 'assistant' },
			requestedOrganizationId: 'org'
		}
		jest.spyOn(RequestContext, 'currentApiPrincipal').mockImplementation(() => principal)
		jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('visitor')
		jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
		principal = (await authorizeFixtureView(principal)).user
	})
	afterEach(() => jest.restoreAllMocks())

	it('narrows public grants even when the backing account has incidental role permissions', () => {
		jest.spyOn(RequestContext, 'hasPermissions').mockReturnValue(true)
		expect(viewPermissionsAllowed([AIPermissionsEnum.CHAT_VIEW], context)).toBe(true)
		for (const permission of [AIPermissionsEnum.XPERT_EDIT, AIPermissionsEnum.KNOWLEDGEBASE_EDIT])
			expect(viewPermissionsAllowed([permission], context)).toBe(false)
		expect(viewPermissionsAllowed([AIPermissionsEnum.CHAT_VIEW], { ...context, permissions: [] })).toBe(false)
	})
	it('treats the audience declaration as a restriction independent of grants', () => {
		expect(viewAccessAllowed({ publicVisitor: 'deny' })).toBe(false)
		expect(viewAccessAllowed(undefined)).toBe(true)
		jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(null)
		jest.spyOn(RequestContext, 'hasPermissions').mockReturnValue(false)
		expect(viewAccessAllowed({ publicVisitor: 'deny' })).toBe(true)
		expect(viewPermissionsAllowed([AIPermissionsEnum.KNOWLEDGEBASE_EDIT], context)).toBe(false)
	})
	it.each(['hostId', 'hostType', 'userId', 'tenantId', 'organizationId'] as const)(
		'rejects a mismatched resolved %s, even without required permissions',
		(field) => {
			expect(viewPermissionsAllowed([], { ...context, [field]: 'other' })).toBe(false)
		}
	)
	it('requires the original request decision and the same principal', () => {
		principal = { ...principal }
		expect(() => currentViewAuthorization()).toThrow(ForbiddenException)
	})
})
