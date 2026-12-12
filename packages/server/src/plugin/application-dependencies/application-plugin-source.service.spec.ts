import { Test } from '@nestjs/testing'
import { RequestContext, type XpertPlugin } from '@xpert-ai/plugin-sdk'
import { ApplicationPluginSource } from './application-plugin-source.service'
import { PluginInstanceService } from '../plugin-instance.service'
import { PluginManagementService } from '../plugin-management.service'
import {
	readInstalledPluginManifest,
	fetchRegistryPluginManifest,
	assertPluginSdkCompatibility
} from '../plugin-sdk-versioning'
import { loadPlugin } from '../plugin-loader'

jest.mock('../plugin-sdk-versioning', () => ({
	readInstalledPluginManifest: jest.fn(),
	fetchRegistryPluginManifest: jest.fn(),
	assertPluginSdkCompatibility: jest.fn()
}))
jest.mock('../plugin-loader', () => ({ loadPlugin: jest.fn() }))
jest.mock('../organization-plugin.store', () => ({
	getOrganizationPluginPath: jest.fn(() => '/fixture'),
	readWorkspacePluginRuntimeRevision: jest.fn()
}))

describe('scoped dependency source', () => {
	const instances = { findVisibleInOrganization: jest.fn(), getDefaultTenantId: jest.fn(), getConfig: jest.fn() }
	const management = { findLoadedPlugin: jest.fn() }
	const plugin: XpertPlugin = {
		meta: {
			name: 'plugin',
			version: '1.0.0',
			displayName: 'Plugin',
			description: '',
			author: 'Test',
			category: 'tools',
			dependencies: [{ pluginName: 'runtime' }]
		},
		register: jest.fn()
	}
	let source: ApplicationPluginSource
	beforeEach(async () => {
		jest.resetAllMocks()
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
		jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
		instances.findVisibleInOrganization.mockResolvedValue([
			{
				pluginName: 'plugin',
				packageName: 'plugin',
				version: '1.0.0',
				level: 'organization',
				scopeKey: 'org',
				organizationId: 'org'
			}
		])
		instances.getDefaultTenantId.mockResolvedValue('tenant')
		management.findLoadedPlugin.mockReturnValue({
			instance: plugin,
			scopeKey: 'org',
			organizationId: 'org',
			ctx: {}
		})
		jest.mocked(readInstalledPluginManifest).mockReturnValue({
			name: 'plugin',
			version: '1.0.0',
			xpert: { plugin: { dependencies: [{ pluginName: 'package-dependency', version: '^1' }] } }
		})
		jest.mocked(loadPlugin).mockResolvedValue(plugin)
		const module = await Test.createTestingModule({
			providers: [
				ApplicationPluginSource,
				{ provide: PluginInstanceService, useValue: instances },
				{ provide: PluginManagementService, useValue: management }
			]
		}).compile()
		source = module.get(ApplicationPluginSource)
	})
	afterEach(() => jest.restoreAllMocks())
	it('accepts an installed local build for * but still checks the running version and explicit constraints', async () => {
		const version = '0.10.1-local.8'
		instances.findVisibleInOrganization.mockResolvedValue([
			{ pluginName: 'plugin', version, scopeKey: 'org', organizationId: 'org' }
		])
		const local = { ...plugin, meta: { ...plugin.meta, version } }
		jest.mocked(loadPlugin).mockResolvedValue(local)
		jest.mocked(readInstalledPluginManifest).mockReturnValue({ name: 'plugin', version })
		expect(await source.read('plugin', '*')).toMatchObject({ installed: true, ready: false, version })
		management.findLoadedPlugin.mockReturnValue({
			instance: local,
			scopeKey: 'org',
			organizationId: 'org',
			ctx: {}
		})
		expect(await source.read('plugin', '*')).toMatchObject({ installed: true, ready: true, version })
		expect((await source.read('plugin', version)).ready).toBe(true)
		await expect(source.read('plugin', '^0.10.0')).rejects.toThrow('incompatible')
		expect(fetchRegistryPluginManifest).not.toHaveBeenCalled()
	})

	it('merges package and runtime declarations without consulting the registry for installed plugins', async () => {
		expect(await source.read('plugin', '^1')).toMatchObject({
			installed: true,
			ready: true,
			dependencies: [{ pluginName: 'package-dependency', version: '^1' }, { pluginName: 'runtime' }]
		})
		expect(fetchRegistryPluginManifest).not.toHaveBeenCalled()
		expect(loadPlugin).not.toHaveBeenCalled()
	})
	it('does not use a same-version global plugin as evidence for a different organization installation', async () => {
		management.findLoadedPlugin.mockReturnValue({
			instance: plugin,
			scopeKey: 'system:global',
			organizationId: 'global'
		})
		expect((await source.read('plugin', '^1')).ready).toBe(false)
	})
	it('uses loaded artifact evidence when a persisted pending-restart flag remains after bootstrap', async () => {
		instances.findVisibleInOrganization.mockResolvedValue([
			{ pluginName: 'plugin', version: '1.0.0', organizationId: 'org', scopeKey: 'org', pendingRestart: true }
		])
		expect((await source.read('plugin', '*')).ready).toBe(true)
	})
	it('waits for the requested artifact even when an older artifact has the same version', async () => {
		instances.findVisibleInOrganization.mockResolvedValue([
			{
				pluginName: 'plugin',
				version: '1.0.0',
				organizationId: 'org',
				scopeKey: 'org',
				source: 'marketplace',
				sourceConfig: { runtimeName: 'new-artifact' },
				pendingRestart: true
			}
		])
		management.findLoadedPlugin.mockReturnValue({
			instance: plugin,
			scopeKey: 'org',
			organizationId: 'org',
			source: 'marketplace',
			sourceConfig: { runtimeName: 'old-artifact' }
		})
		expect((await source.read('plugin', '*')).ready).toBe(false)
	})
	it('does not replace an incompatible installed plugin', async () => {
		await expect(source.read('plugin', '^2')).rejects.toThrow('incompatible')
		expect(fetchRegistryPluginManifest).not.toHaveBeenCalled()
	})
	it('never queries the registry from a readiness probe', async () => {
		instances.findVisibleInOrganization.mockResolvedValue([])
		management.findLoadedPlugin.mockReturnValue(undefined)
		await expect(source.read('missing', '*', undefined, undefined, true)).rejects.toThrow('not installed')
		expect(fetchRegistryPluginManifest).not.toHaveBeenCalled()
	})
	it('resolves the configured version for a fresh application installation', async () => {
		instances.findVisibleInOrganization.mockResolvedValue([])
		management.findLoadedPlugin.mockReturnValue(undefined)
		jest.mocked(fetchRegistryPluginManifest).mockResolvedValue({ name: 'plugin', version: '1.2.3' })
		jest.mocked(assertPluginSdkCompatibility).mockReturnValue({
			version: '1.2.3',
			level: 'organization',
			hostVersion: '1.0.0',
			peerRange: '^1',
			warnings: []
		})
		expect(await source.read('plugin', '*', undefined, undefined, false, '1.2.3')).toMatchObject({
			version: '1.2.3',
			installed: false
		})
		expect(fetchRegistryPluginManifest).toHaveBeenCalledWith('plugin', '1.2.3')
	})
	it('preserves existing compatible installations when a fresh-install version is configured', async () => {
		expect(await source.read('plugin', '^1', undefined, undefined, false, '1.2.3')).toMatchObject({
			version: '1.0.0',
			installed: true
		})
		expect(fetchRegistryPluginManifest).not.toHaveBeenCalled()
	})
})
