import { ForbiddenException } from '@nestjs/common'
import { RequestContext } from '../core/context'
import { pluginCallers } from '../plugin/plugin-caller'
import { RequestContext as SdkRequestContext } from '@xpert-ai/plugin-sdk'
import {
	AGENT_PROFILE_TABS_SLOT,
	AGENT_WORKBENCH_SLOT,
	LEGACY_AGENT_WORKBENCH_SLOTS,
	type XpertViewActionRequest,
	type XpertResolvedViewHostContext,
	SecretTokenBindingType
} from '@xpert-ai/contracts'
import { ViewExtensionService } from './view-extension.service'
import type { ViewExtensionFileActionFile } from './host-definition.interface'
import { getViewRequestMetricRoute } from './view-request-metrics'

describe('ViewExtensionService file actions', () => {
	const manifest = {
		key: 'review',
		title: { en_US: 'Review', zh_Hans: '审核' },
		hostType: 'agent',
		slot: 'main',
		source: {
			provider: 'provider',
			plugin: 'test'
		},
		view: {
			type: 'raw_json'
		},
		dataSource: {
			mode: 'platform'
		},
		fileAccess: {
			purposes: ['preview']
		},
		actions: [
			{
				key: 'preview_material_excel',
				label: { en_US: 'Preview', zh_Hans: '预览' },
				actionType: 'invoke',
				transport: 'file'
			},
			{
				key: 'json_action',
				label: { en_US: 'JSON Action', zh_Hans: 'JSON操作' },
				actionType: 'invoke'
			}
		]
	} as any

	beforeEach(() => {
		jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
		jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
		jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue('en-US' as any)
	})

	afterEach(() => {
		jest.restoreAllMocks()
	})

	function createService() {
		const provider = {
			supports: jest.fn(async () => true),
			getViewManifests: jest.fn(async (_context: XpertResolvedViewHostContext, _slot: string) => [manifest]),
			getViewData: jest.fn(),
			authorizeLocalDraftResource: jest.fn(
				async (_context: XpertResolvedViewHostContext, _view: string, resourceId: string) => resourceId
			),
			executeViewAction: jest.fn(async () => ({ success: true })),
			getViewParameterOptions: jest.fn(async () => ({ items: [] })),
			resolveViewFile: jest.fn(async () => ({
				reference: {
					source: 'platform.workspace.files',
					filePath: '/tenant-1/xperts/assistant-1/video.mp4',
					tenantId: 'tenant-1'
				},
				fileName: 'video.mp4',
				mimeType: 'video/mp4',
				size: 1024
			})),
			executeViewFileAction: jest.fn(async () => ({ success: true, refresh: true })),
			getRemoteComponentEntry: jest.fn(async () => ({
				html: '<!doctype html><html><body><div id="root"></div><script type="module"></script></body></html>'
			}))
		}
		const providerRegistry = {
			getSource: jest.fn(() => ({ kind: 'plugin', pluginName: 'test-view', scopeKey: 'org-1' })),
			get: jest.fn(() => provider),
			listEntries: jest.fn(() => [{ providerKey: 'provider', provider }])
		}
		const hostDefinition = {
			prepareFileAction: jest.fn(
				async (
					_context: XpertResolvedViewHostContext,
					request: XpertViewActionRequest,
					_file: ViewExtensionFileActionFile
				) => request
			),
			slots: [{ key: 'main', order: 1 }],
			resolve: jest.fn(async () => ({
				workspaceId: 'workspace-1',
				hostSnapshot: { id: 'assistant-1' },
				context: {
					capabilities: {}
				}
			}))
		}
		const hostDefinitionRegistry = {
			get: jest.fn(() => hostDefinition)
		}
		const permissionService = {
			assertHostReadable: jest.fn(),
			filterVisibleManifests: jest.fn((manifests) => manifests),
			filterVisibleActions: jest.fn((actions) => actions),
			ensureManifestVisible: jest.fn(),
			ensureActionVisible: jest.fn()
		}
		const cacheService = {
			getOrSetSlotViews: jest.fn(async (_context, _slot, _ttl, loader) => loader()),
			getOrSetViewData: jest.fn(async (_context, _view, _query, _ttl, loader) => loader()),
			invalidateView: jest.fn()
		}
		const service = new ViewExtensionService(
			providerRegistry as any,
			hostDefinitionRegistry as any,
			permissionService as any,
			cacheService as any
		)
		return { service, provider, hostDefinition, permissionService, cacheService }
	}

	it('reauthorizes local recovery and binds the namespace to current actor, organization, resource and host', async () => {
		const { service, provider, permissionService } = createService()
		provider.getViewManifests.mockResolvedValue([
			{ ...manifest, clientCommands: [{ key: 'workbench.content.draft' }] }
		])
		const first = await service.getLocalDraftBinding('agent', 'host', 'provider__review', 'resource')
		expect(first).toEqual({
			resourceId: 'resource',
			scopeKey: expect.stringMatching(/^[a-f0-9]{64}$/),
			maxBytes: 20971520
		})
		expect(await service.getLocalDraftBinding('agent', 'host', 'provider__review', 'resource')).toEqual(first)
		jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-2')
		expect((await service.getLocalDraftBinding('agent', 'host', 'provider__review', 'resource')).scopeKey).not.toBe(
			first.scopeKey
		)
		jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-2')
		expect((await service.getLocalDraftBinding('agent', 'host', 'provider__review', 'resource')).scopeKey).not.toBe(
			first.scopeKey
		)
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
		expect(
			(await service.getLocalDraftBinding('agent', 'other-host', 'provider__review', 'resource')).scopeKey
		).not.toBe(first.scopeKey)
		expect(
			(await service.getLocalDraftBinding('agent', 'host', 'provider__review', 'other-resource')).scopeKey
		).not.toBe(first.scopeKey)
		provider.authorizeLocalDraftResource.mockRejectedValue(new ForbiddenException())
		await expect(service.getLocalDraftBinding('agent', 'host', 'provider__review', 'resource')).rejects.toThrow(
			ForbiddenException
		)
		expect(permissionService.assertHostReadable).toHaveBeenCalledTimes(7)
	})

	it('does not grant local storage to a view without an explicit command declaration', async () => {
		const { service, provider } = createService()
		await expect(service.getLocalDraftBinding('agent', 'host', 'provider__review', 'resource')).rejects.toThrow(
			ForbiddenException
		)
		expect(provider.authorizeLocalDraftResource).not.toHaveBeenCalled()
	})

	it('scopes project reads to the registered provider and releases the scope after a failed view', async () => {
		const { service, provider } = createService()
		const expected = [
			expect.objectContaining({
				userId: 'user-1',
				tenantId: 'tenant-1',
				organizationId: 'org-1',
				pluginName: 'test-view',
				scopeKey: 'org-1'
			})
		]
		provider.supports.mockImplementation(async () => {
			expect(pluginCallers()).toEqual(expected)
			return true
		})
		provider.getViewData.mockImplementation(async () => {
			await Promise.resolve()
			expect(pluginCallers()).toEqual(expected)
			throw new Error('provider stopped')
		})
		await expect(service.getViewData('agent', 'host', 'provider__review', {})).rejects.toThrow('provider stopped')
		expect(pluginCallers()).toEqual([])
	})

	it('preserves the authenticated actor and application across plugin callbacks', async () => {
		const { service, provider } = createService()
		provider.getViewManifests.mockImplementation(async (context) => {
			expect(Reflect.set(context, 'userId', 'foreign')).toBe(false)
			expect(Reflect.set(context, 'application', { pluginName: 'test-view', appName: 'other' })).toBe(false)
			return [manifest]
		})
		provider.getViewData.mockImplementation(async (context) => {
			expect(context.userId).toBe('user-1')
			expect(pluginCallers()[0].userId).toBe('user-1')
			expect(pluginCallers()[0].installation).toBeUndefined()
			return { items: [] }
		})
		await service.getViewData('agent', 'host', 'provider__review', {})
		expect(provider.getViewData).toHaveBeenCalledTimes(1)
	})

	it.each([true, false])('identifies validated views before loading data (cache enabled: %s)', async (cached) => {
		const { service, provider, cacheService } = createService()
		const request = new Request('http://localhost')
		jest.spyOn(RequestContext, 'currentRequest').mockReturnValue(request)
		provider.getViewManifests.mockResolvedValue([
			{ ...manifest, dataSource: { mode: 'platform', cache: { enabled: cached } } }
		])
		provider.getViewData.mockImplementation(async () => {
			expect(getViewRequestMetricRoute(request, '/api/view-hosts/:hostType/:hostId/views/:viewKey/data')).toBe(
				'/api/view-hosts/agent/:hostId/views/provider__review/data'
			)
			throw new Error('provider failure')
		})
		if (cached) cacheService.getOrSetViewData.mockImplementation(async () => ({ items: [] }))
		const result = service.getViewData('agent', 'private-id', 'provider__review', {})
		if (cached) {
			await expect(result).resolves.toEqual({ items: [] })
			expect(provider.getViewData).not.toHaveBeenCalled()
		} else {
			await expect(result).rejects.toThrow('provider failure')
		}
		expect(getViewRequestMetricRoute(request, '/api/view-hosts/:hostType/:hostId/views/:viewKey/data')).toBe(
			'/api/view-hosts/agent/:hostId/views/provider__review/data'
		)
	})

	it.each(['missing', 'forbidden'])('does not identify a %s view from raw request parameters', async (reason) => {
		const { service, permissionService } = createService()
		const request = new Request('http://localhost')
		jest.spyOn(RequestContext, 'currentRequest').mockReturnValue(request)
		if (reason === 'forbidden')
			permissionService.ensureManifestVisible.mockImplementation(() => {
				throw new ForbiddenException()
			})
		await expect(
			service.getViewData(
				'agent',
				'private-id',
				reason === 'missing' ? 'provider__arbitrary' : 'provider__review',
				{}
			)
		).rejects.toThrow()
		const template = '/api/view-hosts/:hostType/:hostId/views/:viewKey/data'
		expect(getViewRequestMetricRoute(request, template)).toBe(template)
	})

	it.each([
		'manifest',
		'remote-component/entry',
		'parameters/:parameterKey/options',
		'actions/:actionKey',
		'actions/:actionKey/file'
	])('identifies an authorized view before serving %s', async (suffix) => {
		const { service, provider } = createService()
		const request = new Request('http://localhost')
		jest.spyOn(RequestContext, 'currentRequest').mockReturnValue(request)
		provider.getViewManifests.mockResolvedValue([
			{
				...manifest,
				view: {
					type: 'remote_component',
					runtime: 'vue',
					protocolVersion: 1,
					component: { isolation: 'iframe', entry: 'review' }
				},
				parameters: [{ key: 'filter', label: { en_US: 'Filter' }, type: 'string' }]
			}
		])
		const template = `/api/ai/groups/:groupId/workbench/:hostType/:hostId/views/:viewKey/${suffix}`
		const expectIdentified = () =>
			expect(getViewRequestMetricRoute(request, template)).toBe(
				`/api/ai/groups/:groupId/workbench/agent/:hostId/views/provider__review/${suffix}`
			)
		provider.getRemoteComponentEntry.mockImplementation(async () => {
			expectIdentified()
			return { html: '<main>Review</main>' }
		})
		provider.getViewParameterOptions.mockImplementation(async () => {
			expectIdentified()
			return { items: [] }
		})
		provider.executeViewAction.mockImplementation(async () => {
			expectIdentified()
			return { success: true }
		})
		provider.executeViewFileAction.mockImplementation(async () => {
			expectIdentified()
			return { success: true, refresh: true }
		})
		switch (suffix) {
			case 'manifest':
				await service.getViewManifest('agent', 'assistant-1', 'provider__review')
				break
			case 'remote-component/entry':
				await service.getRemoteComponentEntry('agent', 'assistant-1', 'provider__review')
				break
			case 'parameters/:parameterKey/options':
				await service.getViewParameterOptions('agent', 'assistant-1', 'provider__review', 'filter', {})
				break
			case 'actions/:actionKey':
				await service.executeAction('agent', 'assistant-1', 'provider__review', 'json_action', {})
				break
			case 'actions/:actionKey/file':
				await service.executeFileAction(
					'agent',
					'assistant-1',
					'provider__review',
					'preview_material_excel',
					{},
					{ buffer: Buffer.from('file') }
				)
				break
		}
		expectIdentified()
	})

	it.each(['json', 'file'])('retains the outer view when a %s action reads another view', async (transport) => {
		const { service, provider } = createService()
		const request = new Request('http://localhost')
		jest.spyOn(RequestContext, 'currentRequest').mockReturnValue(request)
		provider.getViewManifests.mockResolvedValue([manifest, { ...manifest, key: 'nested' }])
		const loadNestedView = async () => {
			await service.getViewData('agent', 'assistant-1', 'provider__nested', {})
			return { success: true, refresh: false }
		}
		provider.executeViewAction.mockImplementation(loadNestedView)
		provider.executeViewFileAction.mockImplementation(loadNestedView)
		if (transport === 'json') {
			await service.executeAction('agent', 'assistant-1', 'provider__review', 'json_action', {})
		} else {
			await service.executeFileAction(
				'agent',
				'assistant-1',
				'provider__review',
				'preview_material_excel',
				{},
				{ buffer: Buffer.from('file') }
			)
		}
		const suffix = transport === 'json' ? 'actions/:actionKey' : 'actions/:actionKey/file'
		expect(
			getViewRequestMetricRoute(
				request,
				`/api/ai/groups/:groupId/workbench/:hostType/:hostId/views/:viewKey/${suffix}`
			)
		).toBe(`/api/ai/groups/:groupId/workbench/agent/:hostId/views/provider__review/${suffix}`)
	})

	describe.each(['json', 'file'])('rejected %s actions', (transport) => {
		it.each(['missing', 'forbidden-view', 'forbidden-action'])(
			'does not identify a rejected action (%s)',
			async (reason) => {
				const { service, permissionService } = createService()
				const request = new Request('http://localhost')
				jest.spyOn(RequestContext, 'currentRequest').mockReturnValue(request)
				if (reason === 'forbidden-view')
					permissionService.ensureManifestVisible.mockImplementation(() => {
						throw new ForbiddenException()
					})
				if (reason === 'forbidden-action')
					permissionService.ensureActionVisible.mockImplementation(() => {
						throw new ForbiddenException()
					})
				const action = transport === 'json' ? 'json_action' : 'preview_material_excel'
				const actionKey = reason === 'missing' ? 'unknown' : action
				await expect(
					transport === 'json'
						? service.executeAction('agent', 'assistant-1', 'provider__review', actionKey, {})
						: service.executeFileAction(
								'agent',
								'assistant-1',
								'provider__review',
								actionKey,
								{},
								{ buffer: Buffer.from('file') }
							)
				).rejects.toThrow()
				const suffix = transport === 'json' ? 'actions/:actionKey' : 'actions/:actionKey/file'
				const template = `/api/ai/groups/:groupId/workbench/:hostType/:hostId/views/:viewKey/${suffix}`
				expect(getViewRequestMetricRoute(request, template)).toBe(template)
			}
		)
	})

	it('previews permission-filtered feature associations without activating views or exposing executable schemas', async () => {
		const { service, provider, hostDefinition, permissionService } = createService()
		hostDefinition.slots.push({ key: 'secondary', order: 2 })
		const bound = { ...manifest, activation: { requiredFeatures: ['audit'] } }
		provider.getViewManifests.mockImplementation(async (_context, slot) =>
			[
				bound,
				{ ...bound, key: 'hidden', workbench: { menu: { enabled: false } } },
				{ ...bound, key: 'denied', permissions: ['manage'] },
				{ ...bound, key: 'unrelated', activation: { requiredFeatures: ['other'] } }
			].map((item) => ({ ...item, slot }))
		)
		permissionService.filterVisibleManifests.mockImplementation((items) =>
			items.filter((item) => !item.permissions?.length)
		)
		const views = await service.listFeatureViewSummaries('agent', 'assistant-1', ['audit'])
		expect(views).toEqual([
			{ key: 'provider__review', title: 'Review', requiredFeatures: ['audit'] },
			{ key: 'provider__hidden', title: 'Review', requiredFeatures: ['audit'] }
		])
		expect(permissionService.assertHostReadable).toHaveBeenCalled()
		expect(provider.getViewData).not.toHaveBeenCalled()
		expect(provider.getViewManifests).toHaveBeenCalledWith(expect.objectContaining({ capabilities: {} }), 'main')
	})

	it('projects authorized slot manifests to the ChatKit discovery shape', async () => {
		const { service } = createService()
		const view = {
			type: 'remote_component' as const,
			runtime: 'react' as const,
			protocolVersion: 1 as const,
			component: { isolation: 'iframe' as const, entry: 'review' },
			dataSource: { mode: 'platform' as const }
		}
		const list = jest.spyOn(service, 'listSlotViews').mockResolvedValue([
			{
				key: 'provider__review',
				view,
				actions: [{ key: 'save' }]
			} as any
		])

		await expect(service.listSlotViewDiscovery('agent', 'assistant-1', 'main', { isDraft: true })).resolves.toEqual(
			[{ key: 'provider__review', view }]
		)
		expect(list).toHaveBeenCalledWith('agent', 'assistant-1', 'main', { isDraft: true })
	})

	it.each([AGENT_WORKBENCH_SLOT, ...LEGACY_AGENT_WORKBENCH_SLOTS])(
		'normalizes %s discovery to the unified slot and keeps direct endpoints working',
		async (slot) => {
			const { service, provider, hostDefinition, permissionService } = createService()
			Object.assign(hostDefinition.slots[0], { key: AGENT_WORKBENCH_SLOT })
			provider.getViewManifests.mockImplementation(async (_context, slot) =>
				slot === 'agent.workbench'
					? [
							{
								...manifest,
								slot,
								activation: { requiredFeatures: ['audit'] },
								workbench: { fixed: true, openMode: 'on-demand', menu: { enabled: false } },
								dataSource: { mode: 'platform', cache: { enabled: false } }
							}
						]
					: []
			)
			hostDefinition.resolve.mockResolvedValue({
				workspaceId: 'workspace-1',
				hostSnapshot: { id: 'assistant-1' },
				context: { capabilities: { features: ['audit'] } }
			})
			const [view] = await service.listSlotViews('agent', 'assistant-1', slot)
			expect(view).toMatchObject({
				key: 'provider__review',
				slot: AGENT_WORKBENCH_SLOT,
				workbench: { fixed: true, openMode: 'on-demand' }
			})
			expect(view.workbench?.fixed).toBe(true)
			expect(await service.listFeatureViewSummaries('agent', 'assistant-1', ['audit'])).toHaveLength(1)
			await service.getViewData('agent', 'assistant-1', 'provider__review', {})
			expect(permissionService.ensureManifestVisible).toHaveBeenCalledWith(
				view,
				expect.objectContaining({ hostId: 'assistant-1' })
			)
			expect(provider.getViewData).toHaveBeenCalledWith(expect.any(Object), 'review', {})
		}
	)

	it('keeps project editors openable but only offers feature-matched entries in the Assistant menu', async () => {
		const { service, provider, hostDefinition, permissionService } = createService()
		Object.assign(hostDefinition.slots[0], {
			key: AGENT_WORKBENCH_SLOT,
			manifestPolicy: { requireFeatureActivation: true }
		})
		const features = ['files']
		hostDefinition.resolve.mockImplementation(async () => ({
			permissions: async () => ({
				levels: ['read'],
				activatesResource: (item: typeof editor) => item.activation?.projectResource === true
			}),
			workspaceId: 'workspace-1',
			hostSnapshot: { id: 'assistant-1' },
			context: { capabilities: { features }, runtimeScope: { projectId: 'project-1' } }
		}))
		const editor = {
			...manifest,
			slot: AGENT_WORKBENCH_SLOT,
			activation: { projectResource: true, requiredFeatures: ['files', 'sites'] },
			workbench: { openMode: 'auto', menu: { enabled: true, order: 40 } }
		}
		provider.getViewManifests.mockResolvedValue([
			editor,
			{ ...editor, key: 'viewer', activation: { projectResource: true }, workbench: undefined },
			{ ...editor, key: 'hidden', workbench: { openMode: 'on-demand', menu: { enabled: false } } },
			{ ...editor, key: 'tasks', activation: { requiredFeatures: ['files'] } }
		])
		const list = () => service.listSlotViews('agent', 'assistant-1', AGENT_WORKBENCH_SLOT)
		const views = await list()
		expect(views).toHaveLength(4)
		expect(views[0].workbench).toEqual({ openMode: 'on-demand', menu: { enabled: false, order: 40 } })
		expect(views[1].workbench).toEqual({ openMode: 'on-demand', menu: { enabled: false } })
		expect(views[3].workbench).toEqual(editor.workbench)
		await service.resolveViewFileResource('agent', 'assistant-1', 'provider__review', {
			fileKey: 'asset-1',
			purpose: 'preview'
		})
		expect(permissionService.ensureManifestVisible).toHaveBeenCalled()
		expect(provider.resolveViewFile).toHaveBeenCalledTimes(1)

		const supplied = provider.getViewManifests.mock.calls[0][0]
		expect(supplied.capabilities?.features).not.toBe(features)
		expect(Object.isFrozen(supplied.capabilities?.features)).toBe(true)
		expect(Object.isFrozen(supplied.runtimeScope)).toBe(true)
		features.push('sites')
		expect(supplied.capabilities?.features).toEqual(['files'])
		const enabled = await list()
		expect(enabled[0].workbench).toEqual({ openMode: 'auto', menu: { enabled: true, order: 40 } })
		expect(enabled[2].workbench?.menu?.enabled).toBe(false)
	})

	it('propagates draft resolution options through host discovery and permission checks', async () => {
		const { service, hostDefinition, permissionService } = createService()

		await service.listSlotViews('agent', 'assistant-1', 'main', { isDraft: true })

		expect(hostDefinition.resolve).toHaveBeenCalledWith('assistant-1', { isDraft: true })
		expect(permissionService.assertHostReadable).toHaveBeenCalledWith(
			hostDefinition,
			expect.objectContaining({ hostType: 'agent', hostId: 'assistant-1' }),
			expect.any(Object),
			{ isDraft: true }
		)
	})

	it.each([AGENT_PROFILE_TABS_SLOT, AGENT_WORKBENCH_SLOT, ...LEGACY_AGENT_WORKBENCH_SLOTS])(
		'rechecks Feature activation for %s data and actions after discovery',
		async (slot) => {
			const { service, provider, hostDefinition } = createService()
			Object.assign(hostDefinition.slots[0], {
				key: slot === AGENT_PROFILE_TABS_SLOT ? slot : AGENT_WORKBENCH_SLOT,
				manifestPolicy: { requireFeatureActivation: true }
			})
			provider.getViewManifests.mockImplementation(async (_context, requested) =>
				requested === slot
					? [
							{
								...manifest,
								slot,
								activation: { requiredFeatures: ['case-profile'] },
								dataSource: { mode: 'platform', cache: { enabled: false } }
							}
						]
					: []
			)
			let features = ['case-profile']
			hostDefinition.resolve.mockImplementation(async () => ({
				workspaceId: 'workspace-1',
				hostSnapshot: { id: 'assistant-1' },
				context: { capabilities: { features } }
			}))
			provider.getViewData.mockResolvedValue({ items: [] })
			expect(await service.listSlotViews('agent', 'assistant-1', slot)).toHaveLength(1)
			await expect(service.getViewData('agent', 'assistant-1', 'provider__review', {})).resolves.toEqual({
				items: []
			})
			await expect(
				service.executeAction('agent', 'assistant-1', 'provider__review', 'undeclared', {})
			).rejects.toThrow("Action 'undeclared' was not found")
			features = []
			expect(await service.listSlotViews('agent', 'assistant-1', slot)).toHaveLength(0)
			await expect(service.getViewData('agent', 'assistant-1', 'provider__review', {})).rejects.toThrow(
				'was not found'
			)
			await expect(
				service.executeAction('agent', 'assistant-1', 'provider__review', 'json_action', {})
			).rejects.toThrow('was not found')
			expect(provider.getViewData).toHaveBeenCalledTimes(1)
		}
	)

	it('returns only Project experts that provide every feature required by a view', async () => {
		const { service, provider, hostDefinition } = createService()
		provider.getViewManifests.mockResolvedValueOnce([
			{
				...manifest,
				hostType: 'project',
				activation: { requiredFeatures: ['office_editor', 'project_documents'] },
				runtime: { featureProviders: [{ xpertId: 'untrusted', name: 'Manifest value' }] }
			}
		])
		hostDefinition.resolve.mockResolvedValueOnce({
			workspaceId: 'workspace-1',
			hostSnapshot: { id: 'project-1' },
			context: {
				capabilities: {
					features: ['office_editor', 'project_documents'],
					featureProviders: {
						office_editor: [
							{ xpertId: 'xpert-1', name: 'Editor One' },
							{ xpertId: 'xpert-2', name: 'Editor Two' }
						],
						project_documents: [{ xpertId: 'xpert-2', name: 'Editor Two' }]
					}
				}
			}
		})

		const views = await service.listSlotViews('project', 'project-1', 'main')

		expect(views[0].runtime?.featureProviders).toEqual([{ xpertId: 'xpert-2', name: 'Editor Two' }])
	})

	it('loads remote component entries for vue runtime views', async () => {
		const { service, provider } = createService()
		const remoteManifest = {
			...manifest,
			key: 'remote',
			view: {
				type: 'remote_component',
				runtime: 'vue',
				protocolVersion: 1,
				component: {
					isolation: 'iframe',
					entry: 'pencil-workbench'
				},
				dataSource: {
					mode: 'platform'
				}
			},
			actions: []
		}
		provider.getViewManifests.mockResolvedValue([remoteManifest])

		const result = await service.getRemoteComponentEntry('agent', 'assistant-1', 'provider__remote')

		expect(result.contentType).toBe('text/html; charset=utf-8')
		expect(result.html).toContain('type="module"')
		expect(provider.getRemoteComponentEntry).toHaveBeenCalledWith(
			expect.objectContaining({
				tenantId: 'tenant-1',
				organizationId: 'org-1',
				hostId: 'assistant-1'
			}),
			'remote',
			remoteManifest.view.component
		)
	})

	it('denies even the bound enterprise host without an authorization service', async () => {
		jest.spyOn(SdkRequestContext, 'currentApiPrincipal').mockReturnValue({
			id: 'user-1',
			tenantId: 'tenant-1',
			clientSecretId: 'secret-1',
			principalType: 'client_secret',
			clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT,
			resourceScope: { kind: 'assistant', xpertId: 'assistant-1' },
			requestedOrganizationId: 'org-1'
		})
		jest.spyOn(SdkRequestContext, 'currentUserId').mockReturnValue('user-1')
		jest.spyOn(SdkRequestContext, 'currentTenantId').mockReturnValue('tenant-1')
		jest.spyOn(SdkRequestContext, 'getOrganizationId').mockReturnValue('org-1')
		const { service, hostDefinition } = createService()
		await expect(service.listSlotViews('agent', 'assistant-1', 'main')).rejects.toThrow(ForbiddenException)
		expect(hostDefinition.resolve).not.toHaveBeenCalled()
	})

	it('routes file actions to the resolved provider and invalidates refreshed views', async () => {
		const { service, provider, cacheService } = createService()
		const file = { buffer: Buffer.from('excel'), originalname: 'bom.xlsx' }

		const result = await service.executeFileAction(
			'agent',
			'assistant-1',
			'provider__review',
			'preview_material_excel',
			{ parameters: { viewMode: 'maintenance' } },
			file
		)

		expect(result.success).toBe(true)
		expect(provider.executeViewFileAction).toHaveBeenCalledWith(
			expect.objectContaining({
				tenantId: 'tenant-1',
				organizationId: 'org-1',
				hostId: 'assistant-1'
			}),
			'review',
			'preview_material_excel',
			{ parameters: { viewMode: 'maintenance' } },
			file
		)
		expect(cacheService.invalidateView).toHaveBeenCalledWith(expect.any(Object), 'provider__review')
	})

	it.each([
		[Buffer.from('企业基本存款账户信息单.docx', 'utf8').toString('latin1'), '企业基本存款账户信息单.docx'],
		['中文材料（最终版）.pdf', '中文材料（最终版）.pdf'],
		['résumé.xlsx', 'résumé.xlsx'],
		['materials.png', 'materials.png']
	])('decodes upload names before host preparation and provider storage: %s', async (originalname, expected) => {
		const { service, provider, hostDefinition } = createService()
		const file = { buffer: Buffer.from('original-file-bytes'), originalname, mimetype: 'application/octet-stream' }
		await service.executeFileAction('agent', 'assistant-1', 'provider__review', 'preview_material_excel', {}, file)
		const normalized = { ...file, originalname: expected }
		expect(hostDefinition.prepareFileAction).toHaveBeenCalledWith(expect.any(Object), {}, normalized)
		expect(provider.executeViewFileAction).toHaveBeenCalledWith(
			expect.any(Object),
			'review',
			'preview_material_excel',
			{},
			normalized
		)
		expect(hostDefinition.prepareFileAction.mock.calls[0][2].buffer).toBe(file.buffer)
		expect(file.originalname).toBe(originalname)
	})

	it('returns a clear error when the action is not declared on the view', async () => {
		const { service } = createService()

		await expect(
			service.executeFileAction(
				'agent',
				'assistant-1',
				'provider__review',
				'missing_file_action',
				{},
				{ buffer: Buffer.from('excel') }
			)
		).rejects.toThrow("Action 'missing_file_action' was not found")
	})

	it('rejects file requests for JSON actions', async () => {
		const { service } = createService()

		await expect(
			service.executeFileAction(
				'agent',
				'assistant-1',
				'provider__review',
				'json_action',
				{},
				{ buffer: Buffer.from('excel') }
			)
		).rejects.toThrow("Action 'json_action' does not support file transport")
	})

	it('resolves declared view file access through the provider with the scoped host context', async () => {
		const { service, provider } = createService()

		const result = await service.resolveViewFileResource('agent', 'assistant-1', 'provider__review', {
			fileKey: 'asset-1',
			targetId: 'project-1',
			purpose: 'preview'
		})

		expect(result.resource).toMatchObject({ fileName: 'video.mp4', mimeType: 'video/mp4', size: 1024 })
		expect(provider.resolveViewFile).toHaveBeenCalledWith(
			expect.objectContaining({ tenantId: 'tenant-1', organizationId: 'org-1', hostId: 'assistant-1' }),
			'review',
			{ fileKey: 'asset-1', targetId: 'project-1', purpose: 'preview' }
		)
	})

	it('rejects a file access purpose that the view did not declare', async () => {
		const { service, provider } = createService()

		await expect(
			service.resolveViewFileResource('agent', 'assistant-1', 'provider__review', {
				fileKey: 'asset-1',
				purpose: 'download'
			})
		).rejects.toThrow("File access purpose 'download' is not available")
		expect(provider.resolveViewFile).not.toHaveBeenCalled()
	})
})
