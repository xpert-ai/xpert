import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { AIPermissionsEnum, type PluginMarketplaceItem, type PluginMarketplaceAppConfig } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { init } from 'i18next'
import { TenantScopeGuard } from '../../../shared/guards/tenant-scope.guard'
import { ApplicationPluginInstaller } from '../../application-dependencies/application-plugin-installer.service'
import { PluginInstanceService } from '../../plugin-instance.service'
import { SetupApplicationCatalog } from '../../setup-applications/setup-application-catalog'
import { PluginMarketplaceService } from '../plugin-marketplace.service'
import { MarketplaceApplicationsController } from './marketplace-applications.controller'
import { MarketplaceApplicationsService } from './marketplace-applications.service'

describe('Explore marketplace applications', () => {
	let app: INestApplication
	let origin: string
	const install = jest.fn()
	const listMarketplace = jest.fn()
	const config: PluginMarketplaceAppConfig = {
		scope: 'organization',
		assistantTemplateKey: 'assistant',
		workspace: { mode: 'dedicated', name: 'Review' },
		presentation: { tagline: 'Summary', screenshots: ['large-image'] }
	}
	const plugin: PluginMarketplaceItem = {
		name: '@demo/review',
		sourceId: 'builtin-default',
		level: 'organization',
		contributions: [
			{
				type: 'app',
				name: 'review',
				icon: { type: 'image', value: 'x'.repeat(8193) },
				appConfig: config
			},
			{
				type: 'app',
				name: 'private',
				appConfig: {
					scope: 'personal',
					assistantTemplateKey: 'personal',
					workspace: { mode: 'dedicated', name: 'Private' }
				}
			},
			{ type: 'app', name: 'link' },
			{ type: 'skill', name: 'task' }
		]
	}
	const post = (data: object) =>
		fetch(origin + '/ensure-plugin', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(data)
		})
	const identity = { pluginName: plugin.name, appName: 'review' }
	beforeAll(async () => {
		await init({ lng: 'en', resources: {} })
		const module = await Test.createTestingModule({
			controllers: [MarketplaceApplicationsController],
			providers: [
				MarketplaceApplicationsService,
				{ provide: PluginMarketplaceService, useValue: { listMarketplace } },
				{ provide: SetupApplicationCatalog, useValue: { find: () => undefined } },
				{ provide: PluginInstanceService, useValue: { getDefaultTenantId: async () => 'default' } },
				{ provide: ApplicationPluginInstaller, useValue: { install } }
			]
		})
			.overrideGuard(TenantScopeGuard)
			.useValue({ canActivate: () => true })
			.compile()
		app = module.createNestApplication()
		await app.listen(0, '127.0.0.1')
		origin = (await app.getUrl()) + '/plugin/marketplace/applications'
	})
	beforeEach(() => {
		jest.clearAllMocks()
		jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('actor')
		jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
		jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
		jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
		jest.spyOn(RequestContext, 'hasRole').mockReturnValue(false)
		install.mockResolvedValue({ success: true })
		listMarketplace.mockResolvedValue({
			items: [
				plugin,
				{ ...plugin, name: 'other', sourceId: 'custom', section: 'official' },
				{ ...plugin, name: 'legacy', deprecated: true },
				{ ...plugin, name: 'global', level: 'system' },
				{ ...plugin, name: 'tenant', level: 'tenant' }
			],
			official: [plugin.name, 'other']
		})
	})
	afterEach(() => jest.restoreAllMocks())
	afterAll(async () => app?.close())
	it('only returns installable organization contributions, excluding privileged packages and media', async () => {
		const response = await fetch(origin + '/catalog')
		expect(response.status).toBe(200)
		const result = await response.json()
		expect(result.total).toBe(2)
		expect(result.items[0]).toMatchObject({
			section: 'official',
			contributions: [{ name: 'review', description: 'Summary' }]
		})
		expect(result.items[0].contributions[0].icon).toBeUndefined()
		expect(result.items[1].section).toBe('community')
		expect(JSON.stringify(result)).not.toContain('large-image')
		expect(install).not.toHaveBeenCalled()
	})
	it.each([AIPermissionsEnum.APPLICATION_INSTALL, AIPermissionsEnum.XPERT_EDIT])(
		'requires both application and plugin grants (%s alone)',
		async (grant) => {
			jest.mocked(RequestContext.hasPermission).mockImplementation((permission) => permission === grant)
			expect((await fetch(origin + '/catalog')).status).toBe(403)
			expect((await post(identity)).status).toBe(403)
			expect(listMarketplace).not.toHaveBeenCalled()
			expect(install).not.toHaveBeenCalled()
		}
	)
	it('rejects extra fields and forged target scopes before marketplace lookup', async () => {
		expect((await fetch(origin + '/catalog?organizationId=other')).status).toBe(400)
		for (const data of [
			{},
			{ ...identity, installationScope: 'personal' },
			{ ...identity, version: 'latest' },
			{ ...identity, pluginName: '../fake' }
		]) {
			expect((await post(data)).status).toBe(400)
		}
		expect(listMarketplace).not.toHaveBeenCalled()
	})
	it('revalidates the contribution and level before passing only trusted metadata to the installer', async () => {
		for (const data of [
			{ ...identity, appName: 'link' },
			{ ...identity, appName: 'private' },
			{ ...identity, pluginName: 'global' },
			{ ...identity, pluginName: 'legacy' }
		]) {
			expect((await post(data)).status).toBe(400)
		}
		expect(install).not.toHaveBeenCalled()
		expect((await post({ ...identity, installationScope: 'organization' })).status).toBe(201)
		expect(install).toHaveBeenCalledWith(plugin.name, 'review', config, undefined, undefined)
	})
})
