import { ApplicationPluginInstaller } from '../application-dependencies/application-plugin-installer.service'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getConfig, setConfig } from '@xpert-ai/server-config'
import { init } from 'i18next'
import { Test } from '@nestjs/testing'
import { CqrsModule, CommandBus, QueryBus } from '@nestjs/cqrs'
import { GLOBAL_ORGANIZATION_SCOPE, RequestContext } from '@xpert-ai/plugin-sdk'
import { AIPermissionsEnum, PermissionsEnum, type PluginMarketplaceItem } from '@xpert-ai/contracts'
import { SetupApplicationCatalog } from './setup-application-catalog'
import { SetupApplicationMarketplace } from './setup-application-marketplace.service'
import { ApplicationPluginSource } from '../application-dependencies/application-plugin-source.service'
import { GetApplicationPluginReadinessHandler } from '../queries/handlers/get-application-plugin-readiness.handler'
import type { DependencyCandidate } from '../application-dependencies/plugin-dependency-plan'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { PluginMarketplaceService } from '../marketplace/plugin-marketplace.service'
import { PluginManagementService } from '../plugin-management.service'
import { PluginInstanceService } from '../plugin-instance.service'
import {
	GetApplicationPluginReadinessQuery,
	ListSetupApplicationIdentitiesQuery,
	ListSetupApplicationsQuery
} from '../queries/index'
import { EnsureSetupApplicationPluginCommand } from '../commands/index'
import {
	ListSetupApplicationIdentitiesHandler,
	ListSetupApplicationsHandler
} from '../queries/handlers/list-setup-applications.handler'
import { EnsureSetupApplicationPluginHandler } from '../commands/handlers/ensure-setup-application-plugin.handler'

const catalog = ['review', 'studio'].map((name) => ({
	pluginName: `@acme/plugin-${name}`,
	appName: name,
	version: '1.2.3',
	displayName: { en_US: name, zh_Hans: name },
	pluginDependencies: [{ pluginName: '@acme/plugin-connector', version: '^1.0.0' }]
}))

describe('setup application CQRS handlers', () => {
	const originalAssets = { ...getConfig().assetOptions }
	let root: string
	beforeAll(async () => {
		await init({ lng: 'en', resources: {} })
		root = mkdtempSync(join(tmpdir(), 'xpert-setup-applications-'))
		mkdirSync(join(root, 'config'))
		setConfig({ assetOptions: { ...originalAssets, serverRoot: root } })
	})
	afterAll(() => {
		setConfig({ assetOptions: originalAssets })
		rmSync(root, { recursive: true, force: true })
	})
	const marketplace = { getMarketplacePlugin: jest.fn() }
	const management = { findLoadedPlugin: jest.fn() }
	const installer = { install: jest.fn() }
	const source = { read: jest.fn() }
	let graph: Map<string, DependencyCandidate>
	const instances = { findVisibleInOrganization: jest.fn() }
	let recommendations: SetupApplicationCatalog
	let commands: CommandBus
	let queries: QueryBus
	let close: () => Promise<void>
	const list = () => queries.execute(new ListSetupApplicationsQuery([]))
	const install = (pluginName: string, appName: string) =>
		commands.execute(new EnsureSetupApplicationPluginCommand(pluginName, appName))
	const readiness = (pluginName: string, appName: string) =>
		queries.execute(new GetApplicationPluginReadinessQuery(pluginName, appName))
	function plugin(name: string): PluginMarketplaceItem {
		const entry = catalog.find((entry) => entry.pluginName === name)!
		return {
			name,
			contributions: [
				{
					type: 'app',
					name: entry.appName,
					appConfig: {
						scope: 'organization',
						assistantTemplateKey: 'assistant',
						workspace: { mode: 'dedicated', name: 'Workspace' },
						entry: { type: 'assistant-chat' }
					}
				}
			]
		}
	}
	beforeEach(async () => {
		jest.resetAllMocks()
		writeFileSync(join(root, 'config', 'applications.json'), JSON.stringify(catalog))
		jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
		jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
		jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('default-org')
		jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
		instances.findVisibleInOrganization.mockResolvedValue([])
		marketplace.getMarketplacePlugin.mockImplementation(async (name: string) => plugin(name))
		graph = new Map(
			[...catalog.map((entry) => entry.pluginName), '@acme/plugin-connector'].map((pluginName) => [
				pluginName,
				{ pluginName, version: '1.0.0', level: 'organization', installed: true, ready: true, dependencies: [] }
			])
		)
		source.read.mockImplementation(async (name: string) => {
			const candidate = graph.get(name)
			if (!candidate) throw new NotFoundException(name)
			return { ...candidate }
		})
		installer.install.mockResolvedValue({ success: true })
		const module = await Test.createTestingModule({
			imports: [CqrsModule.forRoot()],
			providers: [
				SetupApplicationCatalog,
				SetupApplicationMarketplace,
				GetApplicationPluginReadinessHandler,
				ListSetupApplicationIdentitiesHandler,
				ListSetupApplicationsHandler,
				EnsureSetupApplicationPluginHandler,
				{ provide: PluginMarketplaceService, useValue: marketplace },
				{ provide: PluginManagementService, useValue: management },
				{ provide: PluginInstanceService, useValue: instances },
				{ provide: ApplicationPluginInstaller, useValue: installer },
				{ provide: ApplicationPluginSource, useValue: source }
			]
		}).compile()
		await module.init()
		recommendations = module.get(SetupApplicationCatalog)
		commands = module.get(CommandBus)
		queries = module.get(QueryBus)
		close = () => module.close()
	})
	afterEach(async () => {
		await close()
		jest.restoreAllMocks()
	})

	it('checks curated identities without loading plugin instances or marketplace data', async () => {
		const identities = () => queries.execute(new ListSetupApplicationIdentitiesQuery())
		expect(await identities()).toEqual(catalog.map(({ pluginName, appName }) => ({ pluginName, appName })))
		expect(instances.findVisibleInOrganization).not.toHaveBeenCalled()
		expect(marketplace.getMarketplacePlugin).not.toHaveBeenCalled()
		jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
		await expect(identities()).rejects.toBeInstanceOf(ForbiddenException)
	})

	it('resolves the one curated list through its registered query and excludes loaded identities', async () => {
		const first = catalog[0]
		const items = await queries.execute(new ListSetupApplicationsQuery([`${first.pluginName}:${first.appName}`]))
		expect(items).toHaveLength(catalog.length - 1)
		expect(items.every((item) => item.availability === 'installable')).toBe(true)
		expect(marketplace.getMarketplacePlugin).not.toHaveBeenCalledWith(first.pluginName, expect.anything())
		expect(instances.findVisibleInOrganization).toHaveBeenCalledWith('default-org')
	})

	it('delegates the dependency closure through its registered command', async () => {
		const entry = catalog[0]
		await commands.execute(new EnsureSetupApplicationPluginCommand(entry.pluginName, entry.appName))
		expect(installer.install).toHaveBeenCalledWith(
			entry.pluginName,
			entry.appName,
			plugin(entry.pluginName).contributions![0].appConfig,
			entry.pluginDependencies,
			entry.version
		)
	})

	it('checks readiness with the same external dependency requirements', async () => {
		const entry = catalog[0]
		const state = await readiness(entry.pluginName, entry.appName)
		expect(state.ready).toBe(true)
		expect(state.plugins.map((item) => item.pluginName)).toEqual(['@acme/plugin-connector', entry.pluginName])
		expect(source.read).toHaveBeenCalledWith(
			'@acme/plugin-connector',
			expect.any(String),
			undefined,
			undefined,
			true
		)
		for (const [, , , , installedOnly] of source.read.mock.calls) expect(installedOnly).toBe(true)
		expect(installer.install).not.toHaveBeenCalled()
	})

	it('waits for every transitive dependency without installing or writing publication state', async () => {
		const entry = catalog[0]
		graph.get(entry.pluginName)!.dependencies = [{ pluginName: catalog[1].pluginName }]
		graph.get(catalog[1].pluginName)!.dependencies = [{ pluginName: '@acme/plugin-connector' }]
		graph.get('@acme/plugin-connector')!.ready = false
		expect((await readiness(entry.pluginName, entry.appName)).ready).toBe(false)
		graph.get('@acme/plugin-connector')!.ready = true
		const result = await readiness(entry.pluginName, entry.appName)
		expect(result.ready).toBe(true)
		expect(result.plugins).toHaveLength(3)
		expect(installer.install).not.toHaveBeenCalled()
		expect(marketplace.getMarketplacePlugin).not.toHaveBeenCalled()
		expect(instances.findVisibleInOrganization).not.toHaveBeenCalled()
	})

	it('returns not ready for a missing dependency without attempting installation', async () => {
		graph.delete('@acme/plugin-connector')
		expect(await readiness(catalog[0].pluginName, catalog[0].appName)).toEqual({ ready: false, plugins: [] })
		expect(installer.install).not.toHaveBeenCalled()
	})

	it('reports incompatible external dependencies instead of treating them as a startup delay', async () => {
		graph.get('@acme/plugin-connector')!.version = '2.0.0'
		await expect(readiness(catalog[0].pluginName, catalog[0].appName)).rejects.toBeInstanceOf(BadRequestException)
	})

	it('preserves unexpected readiness errors', async () => {
		const error = new Error('metadata unavailable')
		source.read.mockRejectedValue(error)
		await expect(readiness(catalog[0].pluginName, catalog[0].appName)).rejects.toBe(error)
	})

	it('loads edits at startup and keeps one catalog snapshot until the next startup', async () => {
		writeFileSync(join(root, 'config', 'applications.json'), '[]')
		expect(await list()).toHaveLength(catalog.length)
		const entry = catalog[0]
		await install(entry.pluginName, entry.appName)
		expect(installer.install).toHaveBeenCalledWith(
			entry.pluginName,
			entry.appName,
			expect.any(Object),
			entry.pluginDependencies,
			entry.version
		)
		expect((await readiness(entry.pluginName, entry.appName)).plugins).toHaveLength(2)
		recommendations.onModuleInit()
		expect(await list()).toEqual([])
		await expect(install(catalog[0].pluginName, catalog[0].appName)).rejects.toThrow()
		expect((await readiness(entry.pluginName, entry.appName)).plugins).toHaveLength(1)
	})

	it('allows an already loaded application when the external recommendation list is empty', async () => {
		writeFileSync(join(root, 'config', 'applications.json'), '[]')
		recommendations.onModuleInit()
		management.findLoadedPlugin.mockReturnValue({})
		await install('installed-plugin', 'installed-app')
		expect(installer.install).toHaveBeenCalledWith(
			'installed-plugin',
			'installed-app',
			undefined,
			undefined,
			undefined
		)
	})

	it('rejects module startup when the external file has been removed', async () => {
		rmSync(join(root, 'config', 'applications.json'))
		const module = await Test.createTestingModule({ providers: [SetupApplicationCatalog] }).compile()
		try {
			await expect(module.init()).rejects.toThrow('Cannot read application configuration')
		} finally {
			// Nest close() also awaits the rejected initialization promise.
			await expect(module.close()).rejects.toThrow('Cannot read application configuration')
		}
	})

	it('resumes a persisted installation without requiring the marketplace to be online', async () => {
		const entry = catalog[0]
		instances.findVisibleInOrganization.mockResolvedValue([{ packageName: entry.pluginName, pendingRestart: true }])
		marketplace.getMarketplacePlugin.mockRejectedValue(new Error('offline'))
		await install(entry.pluginName, entry.appName)
		expect(marketplace.getMarketplacePlugin).not.toHaveBeenCalled()
		expect(installer.install).toHaveBeenCalled()
	})

	it('rejects arbitrary packages and application identities before installation', async () => {
		await expect(install('not-listed', 'app')).rejects.toThrow()
		await expect(install(catalog[0].pluginName, 'other-app')).rejects.toThrow()
		expect(installer.install).not.toHaveBeenCalled()
		expect(marketplace.getMarketplacePlugin).not.toHaveBeenCalled()
	})

	it.each(['missing-config', 'personal', 'wrong-name', 'deprecated'])(
		'rejects %s metadata without guessing from the package name',
		async (kind) => {
			const entry = catalog[0]
			const metadata = plugin(entry.pluginName)
			if (kind === 'missing-config') delete metadata.contributions![0].appConfig
			if (kind === 'personal') metadata.contributions![0].appConfig!.scope = 'personal'
			if (kind === 'wrong-name') metadata.contributions![0].name = 'different'
			if (kind === 'deprecated') metadata.deprecated = true
			marketplace.getMarketplacePlugin.mockResolvedValue(metadata)
			await expect(install(entry.pluginName, entry.appName)).rejects.toThrow()
			expect(installer.install).not.toHaveBeenCalled()
			expect((await list()).every((item) => item.availability === 'unavailable')).toBe(true)
		}
	)

	it('retains missing plugins as unavailable cards when discovery fails', async () => {
		marketplace.getMarketplacePlugin.mockRejectedValue(new Error('source unavailable'))
		const items = await list()
		expect(items).toHaveLength(catalog.length)
		expect(items.every((item) => item.availability === 'unavailable' && item.errorMessage)).toBe(true)
	})

	it('does not advertise an installed but not yet active plugin as ready', async () => {
		const entry = catalog[0]
		instances.findVisibleInOrganization.mockResolvedValue([
			{ pluginName: entry.pluginName, packageName: entry.pluginName, pendingRestart: true }
		])
		const items = await list()
		expect(items[0].availability).toBe('activating')
		expect(items[0].application).toBeUndefined()
	})

	it('keeps installed incompatible definitions unavailable instead of reinstalling them', async () => {
		management.findLoadedPlugin.mockReturnValue({})
		expect((await list()).every((item) => item.availability === 'unavailable')).toBe(true)
		expect(marketplace.getMarketplacePlugin).not.toHaveBeenCalled()
	})

	it.each(['user', 'tenant', 'organization', 'global', 'principal', 'permission'])(
		'rejects invalid %s access through all three CQRS entries before reading metadata',
		async (boundary) => {
			if (boundary === 'user') jest.mocked(RequestContext.currentUserId).mockReturnValue(null)
			if (boundary === 'tenant') jest.mocked(RequestContext.currentTenantId).mockReturnValue(null)
			if (boundary === 'organization') jest.mocked(RequestContext.getOrganizationId).mockReturnValue(null)
			if (boundary === 'global')
				jest.mocked(RequestContext.getOrganizationId).mockReturnValue(GLOBAL_ORGANIZATION_SCOPE)
			if (boundary === 'principal')
				jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue({
					id: 'user',
					tenantId: 'tenant',
					principalType: 'client_secret'
				})
			if (boundary === 'permission') jest.mocked(RequestContext.hasPermission).mockReturnValue(false)
			const entry = catalog[0]
			await expect(install(entry.pluginName, entry.appName)).rejects.toBeInstanceOf(ForbiddenException)
			await expect(list()).rejects.toBeInstanceOf(ForbiddenException)
			await expect(readiness(entry.pluginName, entry.appName)).rejects.toBeInstanceOf(ForbiddenException)
			expect(installer.install).not.toHaveBeenCalled()
			expect(source.read).not.toHaveBeenCalled()
			expect(marketplace.getMarketplacePlugin).not.toHaveBeenCalled()
			expect(instances.findVisibleInOrganization).not.toHaveBeenCalled()
		}
	)

	it('permits reads with application access but requires additional permission to install', async () => {
		jest.mocked(RequestContext.hasPermission).mockImplementation(
			(permission) => permission === AIPermissionsEnum.APPLICATION_INSTALL
		)
		expect(await list()).toHaveLength(catalog.length)
		expect((await readiness(catalog[0].pluginName, catalog[0].appName)).ready).toBe(true)
		await expect(install(catalog[0].pluginName, catalog[0].appName)).rejects.toBeInstanceOf(ForbiddenException)
		expect(installer.install).not.toHaveBeenCalled()
	})

	it.each([AIPermissionsEnum.XPERT_EDIT, PermissionsEnum.SUPER_ADMIN_EDIT])(
		'allows installation with %s and application access',
		async (managePermission) => {
			jest.mocked(RequestContext.hasPermission).mockImplementation(
				(permission) => permission === AIPermissionsEnum.APPLICATION_INSTALL || permission === managePermission
			)
			await expect(install(catalog[0].pluginName, catalog[0].appName)).resolves.toMatchObject({ success: true })
		}
	)
})
