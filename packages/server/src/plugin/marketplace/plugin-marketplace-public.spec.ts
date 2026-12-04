import { PluginMarketplaceMetadata } from './plugin-marketplace-metadata'
jest.mock('@xpert-ai/server-config', () => ({
	...jest.requireActual('../../../../config/src/plugin-marketplace-config'),
	getConfig: jest.fn(() => ({}))
}))
import { mockOfficialCatalog } from './official-plugin-catalog.test-fixture'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { MarketplaceSourceRecord } from './plugin-marketplace.types'
import { PluginMarketplaceService } from './plugin-marketplace.service'

jest.mock('@xpert-ai/plugin-sdk', () => ({
	GLOBAL_ORGANIZATION_SCOPE: '__global__',
	SYSTEM_GLOBAL_SCOPE: 'system:global',
	derivePluginArtifactNamespace: jest.fn((packageName: string) =>
		packageName
			.trim()
			.replace(/^@[^/]+\//, '')
			.replace(/^plugin[-_]/, '')
			.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
			.replace(/[^A-Za-z0-9]+/g, '_')
			.replace(/_+/g, '_')
			.replace(/^_+|_+$/g, '')
			.toLowerCase()
	),
	resolveTenantGlobalScopeKey: jest.fn((tenantId?: string | null) =>
		tenantId && tenantId !== 'default-tenant' ? `tenant:${tenantId}:global` : '__global__'
	),
	RequestContext: {
		getOrganizationId: jest.fn(() => 'org-1'),
		getScope: jest.fn(() => ({
			tenantId: 'tenant-1',
			organizationId: 'org-1'
		})),
		currentTenantId: jest.fn(() => 'tenant-1'),
		currentUserId: jest.fn(() => 'user-1'),
		hasRole: jest.fn(() => false)
	}
}))

jest.mock('../plugin-instance.service', () => ({
	PluginInstanceService: class PluginInstanceService {}
}))

jest.mock('./plugin-marketplace-registry-item.entity', () => ({
	PLUGIN_MARKETPLACE_REGISTRY_SECTIONS: ['marketplace', 'official', 'partner', 'community'],
	PluginMarketplaceRegistryItem: class PluginMarketplaceRegistryItem {}
}))

jest.mock('./plugin-marketplace-source.entity', () => ({
	PLUGIN_MARKETPLACE_SOURCE_TYPES: ['url', 'github', 'git'],
	PluginMarketplaceSource: class PluginMarketplaceSource {}
}))

function officialService(raw: unknown = { plugins: [] }) {
	const source: MarketplaceSourceRecord = {
		id: 'builtin-default',
		name: 'Xpert Plugin Registry',
		type: 'url',
		builtin: true,
		url: 'https://example.test/index.json',
		enabled: true
	}
	const catalog = new PluginMarketplaceMetadata([]).normalizeCatalog(raw, source, true)
	const official = mockOfficialCatalog(catalog)
	type Dependencies = ConstructorParameters<typeof PluginMarketplaceService>
	const service = new PluginMarketplaceService(
		{ find: jest.fn().mockResolvedValue([]) } as unknown as Dependencies[0],
		{ find: jest.fn().mockResolvedValue([]) } as unknown as Dependencies[1],
		[],
		{ findVisibleInOrganization: jest.fn().mockResolvedValue([]) } as unknown as Dependencies[3],
		official
	)
	return { service, official, source, catalog }
}

describe('PluginMarketplaceService public marketplace', () => {
	afterEach(() => {
		jest.restoreAllMocks()
	})

	it('preserves established public response defaults for sparse official entries', async () => {
		const { service } = officialService({ plugins: [{ name: 'minimal' }] })
		const response = await service.listPublicMarketplace()
		expect(response.items[0]).toMatchObject({
			name: 'minimal',
			displayName: 'minimal',
			description: '',
			version: null,
			category: 'integration',
			keywords: [],
			screenshots: [],
			targetApps: [],
			targetAppMeta: {},
			defaultPrompt: [],
			installed: false
		})
	})

	it('returns current successful global metadata after a manual official refresh', async () => {
		jest.mocked(RequestContext.hasRole).mockReturnValueOnce(true)
		const { service, official, source } = officialService()
		const syncedAt = new Date('2026-12-04T01:00:00.000Z')
		jest.mocked(official.source)
			.mockResolvedValueOnce({
				...source,
				lastIndexStatus: 'failed',
				lastIndexError: 'upstream_unavailable',
				lastIndexedAt: new Date(0)
			})
			.mockResolvedValueOnce({
				...source,
				lastIndexStatus: 'success',
				lastIndexError: null,
				lastIndexedAt: syncedAt
			})
		expect(await service.refreshSource('builtin-default')).toMatchObject({
			lastIndexStatus: 'success',
			lastIndexError: null,
			lastIndexedAt: syncedAt
		})
		expect(official.refresh).toHaveBeenCalledTimes(1)
	})

	it('fills absent official metadata from packages without replacing explicit source values', async () => {
		const { service, source } = officialService()
		const raw = new PluginMarketplaceMetadata([]).normalizeCatalog(
			{
				plugins: [
					{ name: 'minimal' },
					{
						name: 'explicit',
						displayName: 'New title',
						version: '2.0.0',
						description: '',
						screenshots: [],
						targetApps: [],
						targetAppMeta: {},
						artifactNamespace: null,
						level: null
					},
					{
						name: 'aliases',
						interface: { displayName: 'Interface title', shortDescription: '', defaultPrompt: [] }
					},
					{
						name: 'empty-interface',
						interface: {}
					}
				]
			},
			source,
			true
		)
		const persisted = new PluginMarketplaceMetadata([]).readCachedCatalog(JSON.parse(JSON.stringify(raw)))
		jest.mocked(service['officialCatalog'].read).mockResolvedValue(persisted)
		jest.spyOn(service['packages'], 'enrichCatalogWithNpmDownloads').mockImplementation(async (value) => value)
		jest.spyOn(service['packages'], 'enrichCatalogWithNpmPackageData').mockImplementation(async (value) => ({
			...value,
			plugins: value.plugins.map((plugin) => ({
				...plugin,
				displayName: 'Package title',
				version: '1.0.0',
				description: 'Package description',
				screenshots: ['old.png'],
				targetApps: ['xpert'],
				targetAppMeta: { xpert: {} },
				artifactNamespace: 'package_namespace',
				interface: { displayName: 'Old package interface' }
			}))
		}))
		await service['loadCatalog'](source)
		await new Promise<void>((resolve) => setImmediate(resolve))
		const enriched = await service['loadCatalog'](source)
		expect(enriched.plugins[0]).toMatchObject({
			displayName: 'Package title',
			version: '1.0.0',
			description: 'Package description',
			targetApps: ['xpert'],
			artifactNamespace: 'package_namespace'
		})
		expect(enriched.plugins[1]).toMatchObject({
			displayName: 'New title',
			version: '2.0.0',
			description: '',
			screenshots: [],
			targetApps: [],
			targetAppMeta: {},
			artifactNamespace: null,
			level: null
		})
		expect(enriched.plugins[2]).toMatchObject({
			displayName: 'Interface title',
			description: '',
			defaultPrompt: []
		})
		expect(enriched.plugins[3].interface).toEqual({})
		jest.mocked(service['officialCatalog'].read).mockResolvedValue({
			...raw,
			plugins: [{ name: 'replacement' }],
			total: 1
		})
		expect((await service['loadCatalog'](source)).plugins.map((plugin) => plugin.name)).toEqual(['replacement'])
	})

	it.each([
		{ name: '@example/p', plugin: { name: '@example/p' } },
		{ name: '@example/p', xpertPlugin: { meta: { name: '@example/p' } } },
		{ name: '@example/p', marketplace: { name: '@example/p' } }
	])('preserves absent nested metadata through persistence and package enrichment', async (input) => {
		const { service, source, catalog } = officialService(input)
		const persisted = new PluginMarketplaceMetadata([]).readCachedCatalog(JSON.parse(JSON.stringify(catalog)))
		for (const field of ['version', 'displayName', 'description', 'category']) {
			expect(persisted.plugins[0]).not.toHaveProperty(field)
		}
		jest.mocked(service['officialCatalog'].read).mockResolvedValue(persisted)
		jest.spyOn(service['packages'], 'enrichCatalogWithNpmDownloads').mockImplementation(async (value) => value)
		jest.spyOn(service['packages'], 'enrichCatalogWithNpmPackageData').mockImplementation(async (value) => ({
			...value,
			plugins: value.plugins.map((plugin) => ({
				...plugin,
				version: '1.0.0',
				displayName: 'Package title',
				description: 'Package description',
				category: 'tools'
			}))
		}))
		await service['loadCatalog'](source)
		await new Promise<void>((resolve) => setImmediate(resolve))
		expect((await service['loadCatalog'](source)).plugins[0]).toMatchObject({
			version: '1.0.0',
			displayName: 'Package title',
			description: 'Package description',
			category: 'tools'
		})
	})

	it.each([
		{ name: '@example/p', title: 'Plugin title' },
		{ name: '@example/p', interface: { displayName: 'Plugin title' } }
	])('preserves nested plugin display aliases ahead of the package display name', (plugin) => {
		const { catalog } = officialService({ name: '@example/p', displayName: 'Package title', plugin })
		expect(catalog.plugins[0].displayName).toBe('Plugin title')
	})

	it('returns only the builtin registry catalog without tenant or source state', async () => {
		const sourceRepository = {
			find: jest.fn(),
			findOne: jest.fn(),
			create: jest.fn(),
			save: jest.fn()
		}
		const registryRepository = {
			find: jest.fn()
		}
		const pluginInstanceService = {
			findVisibleInOrganization: jest.fn()
		}
		type ServiceDependencies = ConstructorParameters<typeof PluginMarketplaceService>
		const service = new PluginMarketplaceService(
			sourceRepository as unknown as ServiceDependencies[0],
			registryRepository as unknown as ServiceDependencies[1],
			[],
			pluginInstanceService as unknown as ServiceDependencies[3],
			mockOfficialCatalog()
		)
		const raw = {
			updatedAt: '2026-07-30T00:00:00.000Z',
			plugins: [
				{
					name: '@xpert-ai/plugin-public',
					packageName: '@xpert-ai/plugin-public',
					displayName: 'Public Plugin',
					description: 'Visible in the public marketplace',
					targetApps: ['xpert'],
					sourceId: 'builtin-default',
					sourceName: 'Xpert Plugin Registry',
					source: {
						type: 'marketplace',
						url: 'https://registry.example.test/plugins/index.json'
					}
				},
				{
					name: '@xpert-ai/plugin-other-app',
					packageName: '@xpert-ai/plugin-other-app',
					targetApps: ['data-xpert']
				}
			],
			official: ['@xpert-ai/plugin-public'],
			partner: [],
			community: []
		}
		const official = service['officialCatalog']
		jest.mocked(official.read).mockResolvedValue(
			new PluginMarketplaceMetadata([]).normalizeCatalog(raw, {
				id: 'builtin-default',
				name: 'Xpert Plugin Registry',
				type: 'url',
				url: 'https://registry.example.test/plugins/index.json',
				builtin: true
			})
		)
		const publicService = service as unknown as {
			listPublicMarketplace(query?: { targetApp?: string }): Promise<{
				total: number
				items: Array<Record<string, unknown>>
				sources: unknown[]
				errors?: unknown[]
			}>
		}
		const tenantPaths = service as unknown as {
			getSourceRecords(): Promise<unknown[]>
			loadPlatformRegistryCatalog(): Promise<unknown>
			buildInstalledContext(): Promise<unknown>
		}
		const listMarketplace = jest.spyOn(service, 'listMarketplace')
		const getSourceRecords = jest.spyOn(tenantPaths, 'getSourceRecords')
		const loadPlatformRegistryCatalog = jest.spyOn(service.registry, 'loadPlatformRegistryCatalog')
		const buildInstalledContext = jest.spyOn(tenantPaths, 'buildInstalledContext')

		const response = await publicService.listPublicMarketplace({
			targetApp: 'xpert'
		})
		await publicService.listPublicMarketplace({
			targetApp: 'xpert'
		})

		expect(official.read).toHaveBeenCalledTimes(2)
		expect(response).toEqual(
			expect.objectContaining({
				total: 1,
				sources: [],
				errors: [],
				items: [
					expect.objectContaining({
						name: '@xpert-ai/plugin-public',
						installed: false
					})
				]
			})
		)
		expect(response.items[0]).not.toHaveProperty('source')
		expect(response.items[0]).not.toHaveProperty('sourceId')
		expect(response.items[0]).not.toHaveProperty('sourceName')
		expect(response.items[0]).not.toHaveProperty('marketplacePlugin')
		expect(sourceRepository.find).not.toHaveBeenCalled()
		expect(sourceRepository.findOne).not.toHaveBeenCalled()
		expect(sourceRepository.create).not.toHaveBeenCalled()
		expect(sourceRepository.save).not.toHaveBeenCalled()
		expect(registryRepository.find).not.toHaveBeenCalled()
		expect(pluginInstanceService.findVisibleInOrganization).not.toHaveBeenCalled()
		expect(listMarketplace).not.toHaveBeenCalled()
		expect(getSourceRecords).not.toHaveBeenCalled()
		expect(loadPlatformRegistryCatalog).not.toHaveBeenCalled()
		expect(buildInstalledContext).not.toHaveBeenCalled()
	})
})
