import { IncomingMessage } from 'node:http'
import { Socket } from 'node:net'
import { ForbiddenException } from '@nestjs/common'
import {
	AGENT_WORKBENCH_SLOT,
	XPERT_VIEW_CONVERSATION_ID_HEADER,
	XPERT_VIEW_PROJECT_ID_HEADER,
	AIPermissionsEnum,
	SecretTokenBindingType,
	UserType,
	type IApiPrincipal,
	type XpertExtensionViewManifest,
	type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import { BUILTIN_GLOBAL_SCOPE, SYSTEM_GLOBAL_SCOPE, RequestContext, type StrategySource } from '@xpert-ai/plugin-sdk'
import { RequestContext as LegacyRequestContext } from '../core/context'
import { authorizeFixtureView } from './view-authorization.test-fixture'
import type { RestrictedViewAccess, ViewHostDefinitionContract } from './host-definition.interface'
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
	afterEach(() => {
		jest.restoreAllMocks()
	})
	function fixture(source: StrategySource = { kind: 'builtin', scopeKey: BUILTIN_GLOBAL_SCOPE }) {
		const cached = new Map<string, unknown>()
		const provider = {
			supports: () => true,
			getViewManifests: jest.fn((_context: XpertResolvedViewHostContext) => [manifest]),
			getViewData: jest.fn(async () => ({ item: { title: 'Authorized document' } })),
			resolveViewFile: jest.fn(),
			executeViewAction: jest.fn()
		}
		const host: ViewHostDefinitionContract = {
			hostType: 'agent',
			slots: context.slots,
			resolveViewAccess: () => ({ mode: 'standard' }),
			resolve: jest.fn(async () => ({ context: { ...context } })),
			canRead: async () => true
		}
		const service = new ViewExtensionService(
			{
				listEntries: () => [{ providerKey: 'fixture', provider }],
				get: () => provider,
				getSource: () => source
			} as never,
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
		return { service, provider, host }
	}
	async function usePublicPrincipal() {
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
		const request = await authorizeFixtureView(principal)
		principal = request.user
		return request
	}
	it.each([SecretTokenBindingType.USER_XPERT, SecretTokenBindingType.API_KEY])(
		'keeps %s on the normal host ACL path without a scoped host hook',
		async (clientSecretBindingType) => {
			const { service, host } = fixture()
			delete host.resolveViewAccess
			principal = {
				id: 'visitor',
				tenantId: 'tenant',
				principalType: 'client_secret',
				clientSecretBindingType,
				resourceScope: { kind: 'assistant', xpertId: 'assistant' }
			}
			const list = () => service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)
			await expect(list()).resolves.toHaveLength(1)
			host.canRead = () => false
			await expect(list()).rejects.toThrow(ForbiddenException)
		}
	)
	it('rejects a public binding with the wrong principal kind before consulting member roles', async () => {
		const { service, host } = fixture()
		principal = {
			id: 'visitor',
			tenantId: 'tenant',
			principalType: 'api_key',
			clientSecretBindingType: SecretTokenBindingType.PUBLIC
		}
		await expect(service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)).rejects.toThrow(
			ForbiddenException
		)
		expect(host.resolve).not.toHaveBeenCalled()
	})
	it('runs the member permission calculation only after canRead and keeps it out of provider contexts', async () => {
		const { service, host, provider } = fixture()
		const permissions = jest.fn(async () => ({ levels: ['read'] as const, scopeKey: 'internal' }))
		host.resolve = async () => ({ permissions })
		host.canRead = () => false
		const list = () => service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)
		await expect(list()).rejects.toThrow(ForbiddenException)
		expect(permissions).not.toHaveBeenCalled()
		expect(provider.getViewManifests).not.toHaveBeenCalled()
		host.canRead = () => true
		await expect(list()).resolves.toHaveLength(1)
		expect(permissions).toHaveBeenCalledTimes(1)
		expect(permissions).toHaveBeenCalledWith(expect.objectContaining({ hostId: 'assistant', slots: host.slots }))
		const [supplied] = provider.getViewManifests.mock.calls[0]
		expect(supplied).not.toHaveProperty('permissions')
		expect(supplied).not.toHaveProperty('scopeKey')
	})
	it('resolves runtime selectors once, honors explicit scopes and rejects selectors on restricted hosts', async () => {
		const { service, host } = fixture()
		const request = new IncomingMessage(new Socket())
		request.headers[XPERT_VIEW_PROJECT_ID_HEADER] = ' project '
		request.headers[XPERT_VIEW_CONVERSATION_ID_HEADER] = [' conversation ', 'ignored']
		jest.spyOn(RequestContext, 'currentRequest').mockReturnValue(request)
		const target = ['agent', 'assistant', AGENT_WORKBENCH_SLOT] as const
		await service.listSlotViews(...target, { isDraft: true })
		expect(host.resolve).toHaveBeenCalledWith('assistant', {
			isDraft: true,
			runtimeScope: { projectId: 'project', conversationId: 'conversation' }
		})
		const options = { runtimeScope: { projectId: 'trusted' } }
		await service.listSlotViews(...target, options)
		expect(host.resolve).toHaveBeenLastCalledWith('assistant', options)
		host.resolveViewAccess = () => ({
			mode: 'restricted',
			views: [{ slot: AGENT_WORKBENCH_SLOT, viewKey: 'fixture__knowledge', readActions: [] }],
			withRead: (_, invoke) => invoke()
		})
		await expect(service.listSlotViews(...target)).rejects.toThrow(ForbiddenException)
		expect(host.resolve).toHaveBeenCalledTimes(2)
	})
	function scopedFixture() {
		const setup = fixture({ kind: 'plugin', scopeKey: SYSTEM_GLOBAL_SCOPE, pluginName: 'trusted' })
		const access: RestrictedViewAccess = {
			mode: 'restricted',
			authorizedScope: { groupId: 'approved' },
			hostState: { restricted: false, label: 'Group' },
			capabilities: { features: ['reports'] },
			views: [
				{
					slot: AGENT_WORKBENCH_SLOT,
					viewKey: 'fixture__knowledge',
					plugin: { systemPlugin: 'trusted', actions: new Map() },
					readActions: []
				}
			],
			withRead: (_, invoke) => invoke()
		}
		setup.host.resolveViewAccess = () => access
		setup.provider.getViewManifests.mockReturnValue([
			{ ...manifest, access: { publicVisitor: 'allow' }, activation: { requiredFeatures: ['reports'] } }
		])
		const list = (runtimeScope?: RestrictedViewAccess['authorizedScope']) =>
			setup.service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT, { runtimeScope })
		return { ...setup, access, list }
	}
	it('checks host-approved selectors without exposing the scope or granting a member runtime', async () => {
		await usePublicPrincipal()
		const { host, provider, list } = scopedFixture()
		await expect(list({ groupId: 'approved', conversationId: null })).resolves.toHaveLength(1)
		const [supplied] = provider.getViewManifests.mock.calls[0]
		expect(supplied.hostState).toEqual({ restricted: true, label: 'Group' })
		expect(supplied.capabilities).toEqual({ features: ['reports'] })
		for (const key of ['authorizedScope', 'runtimeScope', 'withRead', 'workspaceId'])
			expect(supplied).not.toHaveProperty(key)
		expect(host.resolve).not.toHaveBeenCalled()
	})
	it.each([undefined, {}, { groupId: 'other' }, { groupId: 'approved', conversationId: 'extra' }])(
		'denies mismatched selectors %j before provider discovery',
		async (scope) => {
			await usePublicPrincipal()
			const { list, provider } = scopedFixture()
			await expect(list(scope)).rejects.toThrow(ForbiddenException)
			expect(provider.getViewManifests).not.toHaveBeenCalled()
		}
	)
	it('never promotes display state, missing grants or built-in views into scoped access', async () => {
		const { list, host, provider, access } = scopedFixture()
		const scope = { groupId: 'approved' }
		await expect(list(scope)).rejects.toThrow(ForbiddenException)
		await usePublicPrincipal()
		host.resolveViewAccess = () => ({ ...access, authorizedScope: undefined, hostState: scope })
		await expect(list(scope)).rejects.toThrow(ForbiddenException)
		host.resolveViewAccess = () => ({ ...access, views: [{ ...access.views[0], plugin: undefined }] })
		await expect(list(scope)).rejects.toThrow(ForbiddenException)
		host.resolveViewAccess = () => ({ ...access, authorizedScope: {} })
		await expect(list({})).rejects.toThrow(ForbiddenException)
		expect(provider.getViewManifests).not.toHaveBeenCalled()
	})
	it('enforces the current host grant on discovery, direct reads and actions without upgrading the account', async () => {
		const { service, host, provider } = fixture({
			kind: 'plugin',
			pluginName: 'trusted',
			scopeKey: SYSTEM_GLOBAL_SCOPE
		})
		const key = 'fixture__knowledge'
		provider.getViewManifests.mockReturnValue([
			{ ...manifest, dataSource: { mode: 'platform', querySchema: { supportsParameters: true } } }
		])
		const grant = {
			appName: 'documents',
			roleKey: 'editor',
			landingPage: 'report',
			pages: [
				{ pageKey: 'report', projection: 'summary', actions: [{ actionKey: 'manage', operations: ['edit'] }] }
			]
		}
		const resolveViewGrants = jest.fn().mockResolvedValue(new Map([[key, grant]]))
		host.resolve = () => ({
			context: { ...context },
			permissions: async () => ({ levels: ['read'], resolveViewGrants })
		})
		const list = () => service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)
		const read = () => service.getViewData('agent', 'assistant', key, {})
		expect(await list()).toMatchObject([{ key, actions: [] }])
		expect(resolveViewGrants).toHaveBeenCalledWith('trusted', 'fixture')
		await read()
		expect(provider.getViewData).toHaveBeenCalledWith(
			expect.objectContaining({ appAccess: grant }),
			'knowledge',
			{}
		)
		await expect(
			service.executeAction('agent', 'assistant', key, 'manage', { parameters: { pageKey: 'report' } })
		).rejects.toThrow(ForbiddenException)
		expect(provider.executeViewAction).not.toHaveBeenCalled()
		await expect(
			service.getViewData('agent', 'assistant', key, { parameters: { pageKey: 'other' } })
		).rejects.toThrow(ForbiddenException)
		resolveViewGrants.mockResolvedValue(new Map([[key, null]]))
		expect(await list()).toEqual([])
		await expect(read()).rejects.toThrow(ForbiddenException)
		expect(provider.getViewData).toHaveBeenCalledTimes(1)
	})
	it('skips provider grant resolution for built-ins and allows ordinary plugin hosts without a resolver', async () => {
		const builtin = fixture()
		const resolveViewGrants = jest.fn()
		builtin.host.resolve = () => ({
			context: { ...context },
			permissions: async () => ({ levels: [], resolveViewGrants })
		})
		expect(await builtin.service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)).toHaveLength(1)
		expect(resolveViewGrants).not.toHaveBeenCalled()
		const plain = fixture({ kind: 'plugin', pluginName: 'trusted', scopeKey: SYSTEM_GLOBAL_SCOPE })
		plain.host.resolve = () => ({ context: { ...context, appAccess: { pages: [] } } })
		await plain.service.getViewData('agent', 'assistant', 'fixture__knowledge', {})
		expect(plain.provider.getViewData).toHaveBeenCalledWith(
			expect.objectContaining({ appAccess: undefined }),
			'knowledge',
			{}
		)
	})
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
		await usePublicPrincipal()
		expect(await service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)).toEqual([])
		expect(provider.getViewManifests).toHaveBeenCalledTimes(1)
	})
	it('supports a restricted host for ordinary users without loading its member snapshot', async () => {
		const { service, host, provider } = fixture()
		const reads = jest.fn()
		host.resolveViewAccess = () => ({
			mode: 'restricted',
			views: [{ slot: AGENT_WORKBENCH_SLOT, viewKey: 'fixture__knowledge', readActions: [] }],
			withRead: (key, invoke) => {
				reads(key)
				return invoke()
			}
		})
		const target = ['agent', 'assistant', 'fixture__knowledge'] as const
		expect(await service.getViewData(...target, {})).toEqual({ item: { title: 'Authorized document' } })
		expect(await service.getViewManifest(...target)).toMatchObject({
			actions: [],
			dataSource: { cache: { enabled: false } }
		})
		await expect(service.getViewData('agent', 'assistant', 'fixture__other', {})).rejects.toThrow(
			ForbiddenException
		)
		await expect(
			service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT, { isDraft: true })
		).rejects.toThrow(ForbiddenException)
		await expect(service.getLocalDraftBinding(...target, 'resource')).rejects.toThrow(ForbiddenException)
		await expect(service.executeAction(...target, 'manage', {})).rejects.toThrow(ForbiddenException)
		await expect(
			service.executeFileAction(...target, 'upload', {}, { buffer: Buffer.from('test') })
		).rejects.toThrow(ForbiddenException)
		await expect(service.resolveViewFileAccessContext(...target)).rejects.toThrow(ForbiddenException)
		await expect(service.getViewParameterOptions(...target, 'key', {})).rejects.toThrow(ForbiddenException)
		expect(reads).toHaveBeenCalledWith('fixture__knowledge')
		expect(host.resolve).not.toHaveBeenCalled()
		expect(provider.getViewData).toHaveBeenCalledTimes(1)
		expect(provider.executeViewAction).not.toHaveBeenCalled()
	})
	it('requires both a host grant and an explicit read-only JSON declaration to execute a restricted action', async () => {
		const { service, host, provider } = fixture()
		const target = ['agent', 'assistant', 'fixture__knowledge'] as const
		const reads = jest.fn()
		host.resolveViewAccess = () => ({
			mode: 'restricted',
			views: [
				{ slot: AGENT_WORKBENCH_SLOT, viewKey: target[2], readActions: ['query', 'save', 'file', 'implicit'] }
			],
			withRead: (key, invoke) => {
				reads(key)
				return invoke()
			}
		})
		const query = {
			key: 'query',
			label: { en_US: 'Query' },
			actionType: 'invoke',
			requiredHostAccess: 'read'
		} as const
		provider.getViewManifests.mockReturnValue([
			{
				...manifest,
				actions: [
					query,
					{ ...query, key: 'save', requiredHostAccess: 'edit' },
					{ ...query, key: 'file', transport: 'file' },
					{ ...query, key: 'implicit', requiredHostAccess: undefined },
					{ ...query, key: 'unlisted' }
				]
			}
		])
		provider.executeViewAction.mockResolvedValue({ success: true })
		const visible = await service.getViewManifest(...target)
		expect(visible.actions.map((action) => action.key)).toEqual(['query'])
		for (const key of ['save', 'file', 'implicit', 'unlisted']) {
			await expect(service.executeAction(...target, key, {})).rejects.toThrow(ForbiddenException)
		}
		expect(reads).not.toHaveBeenCalled()
		await expect(service.executeAction(...target, 'query', {})).resolves.toMatchObject({ success: true })
		expect(reads).toHaveBeenCalledWith(target[2])
		expect(provider.executeViewAction).toHaveBeenCalledTimes(1)
	})
	it.each([
		{ kind: 'builtin', scopeKey: BUILTIN_GLOBAL_SCOPE },
		{ kind: 'plugin', scopeKey: SYSTEM_GLOBAL_SCOPE, pluginName: 'impostor' },
		{ kind: 'plugin', scopeKey: 'org', pluginName: 'trusted' }
	] as const)('denies a mismatched system plugin source %j before invoking the provider', async (source) => {
		const { service, host, provider } = fixture(source)
		host.resolveViewAccess = () => ({
			mode: 'restricted',
			views: [
				{
					slot: AGENT_WORKBENCH_SLOT,
					viewKey: 'fixture__knowledge',
					plugin: { systemPlugin: 'trusted', actions: new Map([['query', undefined]]) },
					readActions: ['query']
				}
			],
			withRead: (_, invoke) => invoke()
		})
		const target = ['agent', 'assistant', 'fixture__knowledge'] as const
		expect(await service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)).toEqual([])
		await expect(service.getViewData(...target, {})).rejects.toThrow(ForbiddenException)
		await expect(service.executeAction(...target, 'query', {})).rejects.toThrow(ForbiddenException)
		expect(provider.getViewManifests).not.toHaveBeenCalled()
		expect(provider.executeViewAction).not.toHaveBeenCalled()
	})
	it('binds system plugin access to the registered View and the intersection of declared and granted reads', async () => {
		const { service, host, provider } = fixture({
			kind: 'plugin',
			scopeKey: SYSTEM_GLOBAL_SCOPE,
			pluginName: 'trusted'
		})
		host.resolveViewAccess = () => ({
			mode: 'restricted',
			views: [
				{
					slot: AGENT_WORKBENCH_SLOT,
					viewKey: 'fixture__knowledge',
					plugin: { systemPlugin: 'trusted', actions: new Map([['query', undefined]]) },
					readActions: ['query', 'save', 'unlisted', 'private', 'upload']
				}
			],
			withRead: (_, invoke) => invoke()
		})
		const query = {
			key: 'query',
			access: { publicVisitor: 'allow' },
			label: { en_US: 'Query' },
			actionType: 'invoke',
			requiredHostAccess: 'read'
		} as const
		provider.getViewManifests.mockReturnValue([
			{ ...manifest, key: 'private' },
			{
				...manifest,
				access: { publicVisitor: 'allow' },
				actions: [
					query,
					{ ...query, key: 'history' },
					{ ...query, key: 'save', requiredHostAccess: 'edit' },
					{ ...query, key: 'unlisted', access: undefined },
					{ ...query, key: 'private', access: { publicVisitor: 'deny' } },
					{ ...query, key: 'upload', transport: 'file' }
				]
			}
		])
		const target = ['agent', 'assistant', 'fixture__knowledge'] as const
		const views = await service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)
		expect(views.map((view) => view.key)).toEqual([target[2]])
		expect(views[0].actions?.map((action) => action.key)).toEqual(['query'])
		expect(provider.getViewManifests.mock.calls[0][0].hostState).toMatchObject({ restricted: true })
		provider.executeViewAction.mockResolvedValue({ success: true })
		await expect(service.executeAction(...target, 'query', {})).resolves.toMatchObject({ success: true })
		for (const key of ['history', 'save', 'unlisted', 'private', 'upload'])
			await expect(service.executeAction(...target, key, {})).rejects.toThrow(ForbiddenException)
		expect(provider.executeViewAction).toHaveBeenCalledTimes(1)
		provider.getViewManifests.mockReturnValue([{ ...manifest, access: undefined, actions: [query] }])
		await expect(service.getViewData(...target, {})).rejects.toThrow(ForbiddenException)
		await expect(service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)).resolves.toEqual([])
	})
	it('does not transfer a restricted built-in View grant to a plugin using the same provider key', async () => {
		const { service, host, provider } = fixture({ kind: 'plugin', scopeKey: 'org', pluginName: 'plugin' })
		host.resolveViewAccess = () => ({
			mode: 'restricted',
			views: [{ slot: AGENT_WORKBENCH_SLOT, viewKey: 'fixture__knowledge', readActions: [] }],
			withRead: (_, invoke) => invoke()
		})
		expect(await service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)).toEqual([])
		await expect(service.getViewData('agent', 'assistant', 'fixture__knowledge', {})).rejects.toThrow(
			ForbiddenException
		)
		expect(provider.getViewManifests).not.toHaveBeenCalled()
		expect(provider.getViewData).not.toHaveBeenCalled()
	})
	it('never falls back to the member path for unsupported or denied hosts', async () => {
		const { service, host } = fixture()
		await usePublicPrincipal()
		const list = () => service.listSlotViews('agent', 'assistant', AGENT_WORKBENCH_SLOT)
		delete host.resolveViewAccess
		await expect(list()).rejects.toThrow(ForbiddenException)
		host.resolveViewAccess = () => ({ mode: 'denied' })
		await expect(list()).rejects.toThrow(ForbiddenException)
		expect(host.resolve).not.toHaveBeenCalled()
	})
	it('binds the operation and original target before host resolution', async () => {
		const { service, host } = fixture()
		const request = await usePublicPrincipal()
		request.params.slot = 'other'
		await expect(service.listSlotViews('agent', 'assistant', 'other')).rejects.toThrow(ForbiddenException)
		await expect(service.getViewData('agent', 'assistant', 'fixture__knowledge', {})).rejects.toThrow(
			ForbiddenException
		)
		expect(host.resolve).not.toHaveBeenCalled()
	})
	it('denies file sessions and file resolution before calling a restricted provider', async () => {
		const { service, provider } = fixture()
		await usePublicPrincipal()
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
