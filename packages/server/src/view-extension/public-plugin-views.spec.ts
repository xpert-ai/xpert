import { Test } from '@nestjs/testing'
import {
	SYSTEM_GLOBAL_SCOPE,
	ViewExtensionProviderRegistry,
	getTenantGlobalScopeKey,
	setDefaultTenantId
} from '@xpert-ai/plugin-sdk'
import { ViewHostDefinitionRegistry } from './host-definition.registry'
import { PublicPluginViews } from './public-plugin-views'

describe('public plugin View discovery', () => {
	afterEach(() => setDefaultTenantId(null))

	it('discovers opted-in system providers independently and rechecks declarations without executing handlers', async () => {
		const slot = 'project.content'
		const host = {
			hostType: 'project',
			hostId: 'project',
			tenantId: 'tenant',
			organizationId: 'org',
			userId: 'visitor'
		}
		const createProvider = (name: string) => {
			const access = name === 'legacy' ? undefined : { publicVisitor: 'allow' }
			return {
				supports: jest.fn(() => true),
				getViewManifests: jest.fn(() => [
					{
						key: 'library',
						slot,
						hostType: host.hostType,
						title: { en_US: 'Library' },
						source: { provider: name },
						access,
						view: { type: 'raw_json' },
						dataSource: { mode: 'platform' },
						actions: [
							{
								key: 'list',
								actionType: 'invoke',
								label: { en_US: 'List' },
								access,
								requiredHostAccess: 'read'
							}
						]
					}
				]),
				getViewData: jest.fn(),
				executeViewAction: jest.fn()
			}
		}
		const entries = ['first', 'second', 'organization', 'legacy', 'invalid:name'].map((providerKey) => ({
			providerKey,
			provider: createProvider(providerKey)
		}))
		const module = await Test.createTestingModule({
			providers: [
				PublicPluginViews,
				{
					provide: ViewHostDefinitionRegistry,
					useValue: { get: () => ({ slots: [{ key: slot, mode: 'sections' }] }) }
				},
				{
					provide: ViewExtensionProviderRegistry,
					useValue: {
						listEntries: () => entries,
						getSource: (provider: unknown) => ({
							kind: 'plugin',
							scopeKey: provider === entries[2].provider ? 'org' : SYSTEM_GLOBAL_SCOPE,
							pluginName: entries.find((entry) => entry.provider === provider)?.providerKey
						})
					}
				}
			]
		}).compile()
		try {
			const list = (key?: string) => module.get(PublicPluginViews).list(host, slot, 'read', key)
			const both = await list()
			expect(both.map((view) => [view.viewKey, ...view.actions.keys()])).toEqual([
				['first__library', 'list'],
				['second__library', 'list']
			])
			expect(entries[2].provider.supports).not.toHaveBeenCalled()
			expect(entries[3].provider.getViewManifests).toHaveBeenCalledTimes(1)
			expect(entries[4].provider.supports).not.toHaveBeenCalled()
			entries[0].provider.getViewManifests.mockReturnValue([])
			expect(await list('first__library')).toEqual([])
			expect((await list()).map((view) => view.viewKey)).toEqual(['second__library'])
			expect(entries[0].provider.getViewManifests).toHaveBeenCalledTimes(3)
			for (const { provider } of entries) {
				expect(provider.getViewData).not.toHaveBeenCalled()
				expect(provider.executeViewAction).not.toHaveBeenCalled()
			}
		} finally {
			await module.close()
		}
	})

	it('discovers an opted-in tenant-global provider only for the current tenant', async () => {
		const slot = 'agent.workbench'
		const host = {
			hostType: 'agent',
			hostId: 'assistant',
			tenantId: 'tenant-a',
			organizationId: 'org-a',
			userId: 'visitor'
		}
		const provider = (name: string) => ({
			supports: jest.fn(() => true),
			getViewManifests: jest.fn(() => [
				{
					key: name,
					slot,
					hostType: host.hostType,
					title: { en_US: name },
					source: { provider: name },
					access: { publicVisitor: 'allow' as const },
					view: { type: 'raw_json' as const },
					dataSource: { mode: 'platform' as const }
				}
			])
		})
		const entries = ['matching', 'other', 'organization'].map((name) => ({
			providerKey: name,
			provider: provider(name)
		}))
		const module = await Test.createTestingModule({
			providers: [
				PublicPluginViews,
				{
					provide: ViewHostDefinitionRegistry,
					useValue: { get: () => ({ slots: [{ key: slot, mode: 'sections' }] }) }
				},
				{
					provide: ViewExtensionProviderRegistry,
					useValue: {
						listEntries: () => entries,
						getSource: (value: unknown) => {
							const index = entries.findIndex((entry) => entry.provider === value)
							return index === 0
								? {
										kind: 'plugin',
										scopeKey: getTenantGlobalScopeKey('tenant-a'),
										pluginName: 'matching'
									}
								: index === 1
									? {
											kind: 'plugin',
											scopeKey: getTenantGlobalScopeKey('tenant-b'),
											pluginName: 'other'
										}
									: { kind: 'plugin', scopeKey: 'org-a', pluginName: 'organization' }
						}
					}
				}
			]
		}).compile()
		try {
			const views = await module.get(PublicPluginViews).list(host, slot, 'read')
			expect(views.map(({ viewKey, systemPlugin }) => [viewKey, systemPlugin])).toEqual([
				['matching__matching', 'matching']
			])
			expect(entries[0].provider.supports).toHaveBeenCalled()
			expect(entries[1].provider.supports).not.toHaveBeenCalled()
			expect(entries[2].provider.supports).not.toHaveBeenCalled()
		} finally {
			await module.close()
		}
	})
})
