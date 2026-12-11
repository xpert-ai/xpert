import type { PluginRuntimePublication } from '../installation/plugin-publication'
import { Test } from '@nestjs/testing'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApplicationPluginInstaller } from './application-plugin-installer.service'
import { ApplicationPluginSource } from './application-plugin-source.service'
import { PluginManagementService } from '../plugin-management.service'
import { PluginInstanceService } from '../plugin-instance.service'
import { RuntimeControlService } from '../../runtime-control/runtime-control.service'
import { withOrganizationPluginStoreLock } from '../organization-plugin.store'
import { PluginStoreLease } from '../installation/plugin-store-lock'
import type { DependencyCandidate } from './plugin-dependency-plan'
import type { PluginInstance } from '../plugin-instance.entity'

jest.mock('../organization-plugin.store', () => ({ withOrganizationPluginStoreLock: jest.fn() }))

describe('application plugin batch installation', () => {
	const source = { read: jest.fn() }
	const management = { installPlugin: jest.fn(), findLoadedPlugin: jest.fn() }
	const instances = {
		findVisibleInOrganization: jest.fn(),
		getDefaultTenantId: jest.fn(),
		saveRuntimePublication: jest.fn(),
		acknowledgeRuntimePublication: jest.fn()
	}
	const runtime = { recordPluginRuntimeRequirements: jest.fn(), recordPluginRuntimeChange: jest.fn() }
	let service: ApplicationPluginInstaller
	let graph: Map<string, DependencyCandidate>
	let rows: PluginInstance[]
	beforeEach(async () => {
		jest.resetAllMocks()
		jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
		jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
		const lease = new PluginStoreLease('/unused', 60000)
		jest.spyOn(lease, 'assertOwned').mockResolvedValue(undefined)
		jest.mocked(withOrganizationPluginStoreLock).mockImplementation(async (_options, action) => action(lease))
		graph = new Map(
			['app', 'dependency', 'shared'].map((name) => [
				name,
				{
					pluginName: name,
					version: '1.0.0',
					level: 'organization',
					installed: false,
					ready: false,
					dependencies:
						name === 'app'
							? [{ pluginName: 'dependency' }, { pluginName: 'shared' }]
							: name === 'dependency'
								? [{ pluginName: 'shared' }]
								: []
				}
			])
		)
		rows = []
		source.read.mockImplementation(async (name: string) => ({ ...graph.get(name)! }))
		management.installPlugin.mockImplementation(async ({ pluginName }: { pluginName: string }) => {
			graph.get(pluginName)!.installed = true
			rows.push({
				pluginName,
				packageName: pluginName,
				version: '1.0.0',
				scopeKey: 'org',
				organizationId: 'org',
				level: 'organization',
				config: {},
				pendingRestart: true
			})
			return { success: true }
		})
		instances.findVisibleInOrganization.mockImplementation(async () => rows)
		instances.saveRuntimePublication.mockImplementation(async (publication: PluginRuntimePublication) => {
			rows.find(
				(row) => row.pluginName === publication.pluginName && row.scopeKey === publication.scopeKey
			)!.runtimePublication = publication
		})
		instances.getDefaultTenantId.mockResolvedValue('tenant')
		runtime.recordPluginRuntimeRequirements.mockResolvedValue({ scheduled: true, generation: 7 })
		const module = await Test.createTestingModule({
			providers: [
				ApplicationPluginInstaller,
				{ provide: ApplicationPluginSource, useValue: source },
				{ provide: PluginManagementService, useValue: management },
				{ provide: PluginInstanceService, useValue: instances },
				{ provide: RuntimeControlService, useValue: runtime }
			]
		}).compile()
		service = module.get(ApplicationPluginInstaller)
	})
	afterEach(() => jest.restoreAllMocks())

	it('stages a deduplicated closure in order and publishes a single durable generation', async () => {
		expect(await service.install('app', 'app')).toMatchObject({
			success: true,
			runtimeConvergence: { generation: 7 }
		})
		expect(management.installPlugin.mock.calls.map(([body]) => body.pluginName)).toEqual([
			'shared',
			'dependency',
			'app'
		])
		for (const [, options] of management.installPlugin.mock.calls)
			expect(options).toMatchObject({ deferActivation: true, reuseVisibleInstallation: true })
		expect(runtime.recordPluginRuntimeRequirements).toHaveBeenCalledTimes(1)
		expect(
			runtime.recordPluginRuntimeRequirements.mock.calls[0][0].map(
				(item: { pluginName: string }) => item.pluginName
			)
		).toEqual(['shared', 'dependency', 'app'])
		expect(instances.saveRuntimePublication.mock.invocationCallOrder[0]).toBeGreaterThan(
			management.installPlugin.mock.invocationCallOrder[2]
		)
		expect(runtime.recordPluginRuntimeRequirements.mock.invocationCallOrder[0]).toBeGreaterThan(
			instances.saveRuntimePublication.mock.invocationCallOrder[0]
		)
	})

	it('reuses a compatible running dependency and resumes a partial failure without reinstalling it', async () => {
		await management.installPlugin({ pluginName: 'shared' })
		graph.get('shared')!.ready = true
		management.installPlugin.mockClear()
		management.installPlugin.mockRejectedValueOnce(new Error('registry unavailable'))
		await expect(service.install('app', 'app')).rejects.toThrow('registry unavailable')
		expect(runtime.recordPluginRuntimeRequirements).not.toHaveBeenCalled()
		await service.install('app', 'app')
		expect(management.installPlugin.mock.calls.map(([body]) => body.pluginName)).toEqual([
			'dependency',
			'dependency',
			'app'
		])
	})

	it('passes the configured install version only to the owning application plugin', async () => {
		await service.install('app', 'app', undefined, [], '1.0.0')
		expect(source.read).toHaveBeenCalledWith('app', '*', 'app', undefined, false, '1.0.0')
		for (const [name, , , , , version] of source.read.mock.calls) {
			if (name !== 'app') expect(version).toBeUndefined()
		}
	})

	it('expands legacy template dependencies discovered during staging before publishing', async () => {
		graph.get('app')!.dependencies = []
		management.installPlugin.mockImplementationOnce(async () => {
			graph.get('app')!.installed = true
			graph.get('app')!.dependencies = [{ pluginName: 'dependency' }]
			rows.push({
				pluginName: 'app',
				packageName: 'app',
				scopeKey: 'org',
				version: '1.0.0',
				level: 'organization',
				config: {}
			})
			return { success: true }
		})
		await service.install('app', 'app')
		expect(management.installPlugin.mock.calls.map(([body]) => body.pluginName)).toEqual([
			'app',
			'shared',
			'dependency'
		])
		expect(runtime.recordPluginRuntimeRequirements).toHaveBeenCalledTimes(1)
	})

	it('reuses an entirely ready closure without reinstalling or publishing', async () => {
		for (const item of graph.values()) {
			item.ready = true
			item.installed = true
		}
		await service.install('app', 'app')
		expect(management.installPlugin).not.toHaveBeenCalled()
		expect(runtime.recordPluginRuntimeRequirements).not.toHaveBeenCalled()
	})

	it('reuses the durable batch id after a lost publication response', async () => {
		runtime.recordPluginRuntimeRequirements.mockResolvedValueOnce({ scheduled: false, generation: 0 })
		await service.install('app', 'app')
		await service.install('app', 'app')
		expect(instances.saveRuntimePublication).toHaveBeenCalledTimes(1)
		expect(runtime.recordPluginRuntimeRequirements.mock.calls[0][2]).toBe(
			runtime.recordPluginRuntimeRequirements.mock.calls[1][2]
		)
		expect(management.installPlugin).toHaveBeenCalledTimes(3)
	})

	it('retains the durable batch if publication cannot reach runtime control', async () => {
		runtime.recordPluginRuntimeRequirements.mockResolvedValue({ scheduled: false, generation: 0 })
		expect(await service.install('app', 'app')).toMatchObject({ restartRequired: true })
		expect(instances.saveRuntimePublication).toHaveBeenCalledTimes(1)
		expect(instances.acknowledgeRuntimePublication).not.toHaveBeenCalled()
	})
})
