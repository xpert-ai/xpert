import { QueryBus } from '@nestjs/cqrs'
import { Test, type TestingModule } from '@nestjs/testing'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PluginInstanceService } from '../../plugin-instance.service'
import { PluginManagementService } from '../../plugin-management.service'
import { withOrganizationPluginStoreLock } from '../../organization-plugin.store'
import { withPluginStoreLock } from '../../installation/plugin-store-lock'
import type { PluginInstallInput, PluginInstallResult } from '../../types'
import { UpdatePluginCommand } from '../update-plugin.command'
import { UpdatePluginHandler } from './update-plugin.handler'

jest.mock('@xpert-ai/contracts', () => ({
	PLUGIN_LEVEL: { SYSTEM: 'system', TENANT: 'tenant', ORGANIZATION: 'organization' },
	RolesEnum: { SUPER_ADMIN: 'SUPER_ADMIN' }
}))
jest.mock('@xpert-ai/plugin-sdk', () => ({
	GLOBAL_ORGANIZATION_SCOPE: '__global__',
	RequestContext: { getOrganizationId: () => 'org-1' }
}))
jest.mock('@xpert-ai/server-config', () => ({ getConfig: () => ({ pluginInstallationOptions: { lockWaitMs: 3000 } }) }))
jest.mock('../../organization-plugin.store', () => ({ withOrganizationPluginStoreLock: jest.fn() }))
jest.mock('../../plugin-instance.service', () => ({ PluginInstanceService: class {} }))
jest.mock('../../plugin-management.service', () => ({ PluginManagementService: class {} }))

describe('plugin update ownership and duplicate requests', () => {
	let root: string
	let module: TestingModule
	let handler: UpdatePluginHandler
	const rows = new Map<
		string,
		{
			version: string
			pendingRestart: boolean
			scopeKey: string
			source: 'npm' | 'code'
			config: { endpoint: string }
		}
	>()
	const install = jest.fn<Promise<PluginInstallResult>, [PluginInstallInput]>()
	const find = jest.fn((name: string) => rows.get(name))
	const versions = jest.fn(async () => ({ status: 'success', latestVersion: '2.0.0' }))

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), 'plugin-update-concurrency-'))
		rows.clear()
		jest.clearAllMocks()
		rows.set('A', {
			version: '1.0.0',
			pendingRestart: false,
			scopeKey: 'org-1',
			source: 'npm',
			config: { endpoint: 'original' }
		})
		rows.set('B', { ...rows.get('A')!, config: { endpoint: 'B' } })
		jest.mocked(withOrganizationPluginStoreLock).mockImplementation((_options, action) =>
			withPluginStoreLock(root, action)
		)
		install.mockImplementation(async (input) =>
			withPluginStoreLock(root, async () => {
				const row = rows.get(input.pluginName)!
				rows.set(input.pluginName, { ...row, version: input.version!, pendingRestart: true })
				return {
					success: true,
					name: input.pluginName,
					packageName: input.pluginName,
					organizationId: 'org-1',
					currentVersion: input.version,
					runtimeConvergence: { generation: 1 }
				}
			})
		)
		module = await Test.createTestingModule({
			providers: [
				UpdatePluginHandler,
				{
					provide: PluginManagementService,
					useValue: {
						findLoadedPlugin: (name: string) => ({
							name,
							packageName: name,
							organizationId: 'org-1',
							scopeKey: 'org-1',
							source: 'npm',
							instance: { meta: { version: '1.0.0' } }
						}),
						installPlugin: install
					}
				},
				{
					provide: PluginInstanceService,
					useValue: {
						getDefaultTenantId: async () => 'default',
						findOneByPluginName: find,
						getConfig: (row: { config: { endpoint: string } }) => row.config
					}
				},
				{ provide: QueryBus, useValue: { execute: versions } }
			]
		}).compile()
		handler = module.get(UpdatePluginHandler)
	})

	afterEach(async () => {
		await module.close()
		await rm(root, { recursive: true, force: true })
	})

	it('installs once for two concurrent updates even while the loaded runtime is still on the old version', async () => {
		const responses = await Promise.all([
			handler.execute(new UpdatePluginCommand('A')),
			handler.execute(new UpdatePluginCommand('A'))
		])
		expect(install).toHaveBeenCalledTimes(1)
		expect(responses.map((response) => response.updated).sort()).toEqual([false, true])
		expect(responses.find((response) => !response.updated)).toMatchObject({
			currentVersion: '2.0.0',
			restartRequired: true,
			runtimeRequirements: [{ scopeKey: 'org-1', pluginName: 'A', version: '2.0.0', state: 'loaded' }]
		})
	})

	it('updates distinct packages without losing either installation', async () => {
		const responses = await Promise.all(['A', 'B'].map((name) => handler.execute(new UpdatePluginCommand(name))))
		expect(install).toHaveBeenCalledTimes(2)
		expect(responses.every((response) => response.updated)).toBe(true)
		expect([...rows.values()].map((row) => row.version)).toEqual(['2.0.0', '2.0.0'])
	})

	it('reads current configuration only after the existing writer releases the lock', async () => {
		let finish!: () => void, entered!: () => void
		const ready = new Promise<void>((resolve) => {
			entered = resolve
		})
		const owner = withPluginStoreLock(root, async () => {
			entered()
			await new Promise<void>((resolve) => {
				finish = resolve
			})
			rows.set('A', { ...rows.get('A')!, config: { endpoint: 'edited-while-waiting' } })
		})
		await ready
		const work = handler.execute(new UpdatePluginCommand('A'))
		expect(find).not.toHaveBeenCalled()
		finish()
		await owner
		await work
		expect(install).toHaveBeenCalledWith(expect.objectContaining({ config: { endpoint: 'edited-while-waiting' } }))
	})

	it('does not downgrade a version committed by another request', async () => {
		rows.set('A', { ...rows.get('A')!, version: '3.0.0', pendingRestart: true })
		await expect(handler.execute(new UpdatePluginCommand('A'))).resolves.toMatchObject({
			updated: false,
			currentVersion: '3.0.0',
			restartRequired: true
		})
		expect(install).not.toHaveBeenCalled()
	})

	it('rechecks the persisted source instead of updating a package switched to local code', async () => {
		rows.set('A', { ...rows.get('A')!, source: 'code' })
		await expect(handler.execute(new UpdatePluginCommand('A'))).rejects.toThrow(
			'does not support npm-based updates'
		)
		expect(install).not.toHaveBeenCalled()
	})

	it('releases ownership after failure so another plugin can still update', async () => {
		install.mockRejectedValueOnce(new Error('Registry failed'))
		await expect(handler.execute(new UpdatePluginCommand('A'))).rejects.toThrow('Registry failed')
		await expect(handler.execute(new UpdatePluginCommand('B'))).resolves.toMatchObject({ updated: true })
		expect(rows.get('A')?.version).toBe('1.0.0')
		expect(rows.get('B')?.version).toBe('2.0.0')
	})
})
