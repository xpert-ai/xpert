import { ForbiddenException } from '@nestjs/common'
import {
	AIPermissionsEnum,
	SecretTokenBindingType,
	UserType,
	type IApiPrincipal,
	type XpertViewHostContext
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
	assistantViewPermissions,
	authorizeViewHost,
	currentViewActorAccess,
	viewAccessAllowed,
	viewPermissionsAllowed
} from './view-access.policy'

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
	beforeEach(() => {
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
	})
	afterEach(() => jest.restoreAllMocks())

	it('narrows public grants even when the backing account has incidental role permissions', () => {
		jest.spyOn(RequestContext, 'hasPermissions').mockReturnValue(true)
		expect(assistantViewPermissions(true)).toEqual([AIPermissionsEnum.CHAT_VIEW])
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
	it.each<Partial<IApiPrincipal>>([
		{ id: 'other' },
		{ tenantId: 'other' },
		{ requestedOrganizationId: 'other' },
		{ type: UserType.USER },
		{ isActive: false },
		{ clientSecretId: '' },
		{ resourceScope: { kind: 'assistant', xpertId: '' } }
	])('fails closed for invalid or mismatched public identity: %j', (change) => {
		Object.assign(principal, change)
		expect(() => authorizeViewHost('agent', 'assistant')).toThrow(ForbiddenException)
	})
	it('restricts public actors to their published Assistant and own conversation resources', () => {
		expect(authorizeViewHost('agent', 'assistant')).toMatchObject({
			publishedOnly: true,
			allowDrafts: false,
			allowProjects: false,
			conversationOwnerId: 'visitor'
		})
		expect(() => authorizeViewHost('agent', 'other')).toThrow(ForbiddenException)
		expect(() => authorizeViewHost('project', 'assistant')).toThrow(ForbiddenException)
		expect(() => authorizeViewHost('agent', 'assistant', { isDraft: true })).toThrow(ForbiddenException)
		expect(() => authorizeViewHost('agent', 'assistant', { runtimeScope: { projectId: 'project' } })).toThrow(
			ForbiddenException
		)
		jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(null)
		expect(currentViewActorAccess()).toEqual({ publishedOnly: false, allowDrafts: true, allowProjects: true })
	})
})
