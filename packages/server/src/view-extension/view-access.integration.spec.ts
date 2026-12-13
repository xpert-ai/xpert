import { ForbiddenException } from '@nestjs/common'
import {
	AGENT_WORKBENCH_SLOT,
	AIPermissionsEnum,
	SecretTokenBindingType,
	UserType,
	type IApiPrincipal,
	type XpertExtensionViewManifest,
	type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { RequestContext as LegacyRequestContext } from '../core/context'
import { ViewExtensionService } from './view-extension.service'
import { ViewExtensionPermissionService } from './view-extension.permission.service'
import { ViewExtensionCacheService } from './view-extension.cache.service'

describe('View declaration enforcement with real platform services', () => {
	let principal: IApiPrincipal | null
	let granted: boolean
	const context: XpertResolvedViewHostContext = {
		hostType: 'agent',
		hostId: 'assistant',
		userId: 'visitor',
		tenantId: 'tenant',
		organizationId: 'org',
		slots: [{ key: AGENT_WORKBENCH_SLOT, mode: 'sections' }],
		permissions: [AIPermissionsEnum.CHAT_VIEW]
	}
	const manifest: XpertExtensionViewManifest = {
		key: 'knowledge',
		title: { en_US: 'Knowledge' },
		hostType: 'agent',
		slot: AGENT_WORKBENCH_SLOT,
		source: { provider: 'fixture' },
		view: { type: 'raw_json' },
		dataSource: { mode: 'platform' },
		access: { publicVisitor: 'deny' },
		permissions: [AIPermissionsEnum.CHAT_VIEW],
		fileAccess: { purposes: ['preview'] },
		actions: [
			{
				key: 'manage',
				label: { en_US: 'Manage' },
				actionType: 'invoke',
				permissions: [AIPermissionsEnum.KNOWLEDGEBASE_EDIT]
			}
		]
	}
	beforeEach(() => {
		jest.spyOn(LegacyRequestContext, 'currentUserId').mockReturnValue(context.userId)
		jest.spyOn(LegacyRequestContext, 'currentTenantId').mockReturnValue(context.tenantId)
		jest.spyOn(LegacyRequestContext, 'getOrganizationId').mockReturnValue(context.organizationId)
		principal = null
		granted = true
		jest.spyOn(RequestContext, 'currentApiPrincipal').mockImplementation(() => principal)
		jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(context.userId)
		jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(context.tenantId)
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(context.organizationId)
		jest.spyOn(RequestContext, 'hasPermissions').mockImplementation(
			(permissions) => granted && permissions.every((value) => value === AIPermissionsEnum.CHAT_VIEW)
		)
	})
	afterEach(() => jest.restoreAllMocks())
	function fixture() {
		const cached = new Map<string, unknown>()
		const provider = {
			supports: () => true,
			getViewManifests: jest.fn(() => [manifest]),
			getViewData: jest.fn(async () => ({ item: { title: 'Authorized document' } })),
			resolveViewFile: jest.fn(),
			executeViewAction: jest.fn()
		}
		const host = { slots: context.slots, resolve: async () => ({ context }), canRead: async () => true }
		const service = new ViewExtensionService(
			{ listEntries: () => [{ providerKey: 'fixture', provider }], get: () => provider } as never,
			{ get: () => host } as never,
			new ViewExtensionPermissionService(),
			new ViewExtensionCacheService(
				{
					get: async (key: string) => cached.get(key),
					set: async (key: string, value: unknown) => {
						cached.set(key, value)
					},
					del: async (key: string) => {
						cached.delete(key)
					}
				} as never,
				{} as never
			)
		)
		return { service, provider }
	}
	function usePublicPrincipal() {
		principal = {
			id: 'visitor',
			tenantId: 'tenant',
			type: UserType.COMMUNICATION,
			principalType: 'client_secret',
			clientSecretId: 'session',
			requestedOrganizationId: 'org',
			clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
			resourceScope: { kind: 'assistant', xpertId: 'assistant' }
		}
	}
	it('permits a normal read-only actor without promoting knowledge management authority', async () => {
		const { service, provider } = fixture()
		const views = await service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)
		expect(views.map(({ key }) => key)).toEqual(['fixture__knowledge'])
		expect(views[0].actions).toEqual([])
		await expect(service.getViewData('agent', 'assistant', 'fixture__knowledge', {})).resolves.toMatchObject({
			item: { title: 'Authorized document' }
		})
		await expect(service.executeAction('agent', 'assistant', 'fixture__knowledge', 'manage', {})).rejects.toThrow(
			ForbiddenException
		)
		expect(provider.executeViewAction).not.toHaveBeenCalled()
	})
	it('rechecks grants and credential restrictions after a catalog cache hit', async () => {
		const { service, provider } = fixture()
		expect(await service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)).toHaveLength(1)
		granted = false
		expect(await service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)).toEqual([])
		granted = true
		usePublicPrincipal()
		expect(await service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)).toEqual([])
		expect(provider.getViewManifests).toHaveBeenCalledTimes(1)
	})
	it('denies file sessions and file resolution before calling a restricted provider', async () => {
		const { service, provider } = fixture()
		usePublicPrincipal()
		await expect(service.resolveViewFileAccessContext('agent', 'assistant', 'fixture__knowledge')).rejects.toThrow(
			ForbiddenException
		)
		await expect(
			service.resolveViewFileResource('agent', 'assistant', 'fixture__knowledge', {
				fileKey: 'existing-private-document',
				purpose: 'preview'
			})
		).rejects.toThrow(ForbiddenException)
		expect(provider.resolveViewFile).not.toHaveBeenCalled()
	})
})
