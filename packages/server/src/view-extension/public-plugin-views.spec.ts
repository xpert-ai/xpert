import { Test } from '@nestjs/testing'
import { SYSTEM_GLOBAL_SCOPE, ViewExtensionProviderRegistry } from '@xpert-ai/plugin-sdk'
import { ViewHostDefinitionRegistry } from './host-definition.registry'
import { PublicPluginViews } from './public-plugin-views'

describe('public plugin View discovery', () => {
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
})
