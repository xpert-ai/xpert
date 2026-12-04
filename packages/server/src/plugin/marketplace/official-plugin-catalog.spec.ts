import { EntityManager, Repository } from 'typeorm'
import { OfficialPluginCatalogService } from './official-plugin-catalog.service'
import { PluginMarketplaceSnapshot } from './plugin-marketplace-snapshot.entity'
import { PluginMarketplacePackages } from './plugin-marketplace-packages'
import { PluginMarketplaceMetadata } from './plugin-marketplace-metadata'
import { getConfig, DEFAULT_PLUGIN_MARKETPLACE_OPTIONS } from '@xpert-ai/server-config'
import { ServiceUnavailableException } from '@nestjs/common'
import { PluginMarketplaceSharedCache } from './plugin-marketplace-shared-cache'
import { RedisLockService } from '../../core/redis/redis-lock.service'

jest.mock('@xpert-ai/server-config', () => ({
	...jest.requireActual('../../../../config/src/plugin-marketplace-config'),
	getConfig: jest.fn(() => ({}))
}))
jest.mock('@xpert-ai/plugin-sdk', () => ({ RequestContext: {} }))
jest.mock('./plugin-marketplace-source.entity', () => ({ PluginMarketplaceSource: class {} }))

describe('official marketplace schedule and request policy', () => {
	afterEach(() => {
		jest.restoreAllMocks()
		jest.useRealTimers()
	})

	it('warms up asynchronously and schedules the remaining persisted interval after a manual refresh', async () => {
		jest.useFakeTimers()
		const repository = new Repository(PluginMarketplaceSnapshot, {} as EntityManager)
		const row = Object.assign(new PluginMarketplaceSnapshot(), { nextScheduledAt: null })
		jest.spyOn(repository, 'findOneBy').mockImplementation(async () => row)
		const service = new OfficialPluginCatalogService(repository, undefined)
		const upstream = jest.fn()
		const refresh = jest.spyOn(service, 'refresh').mockImplementation(async (reason) => {
			if (reason !== 'scheduled' || !row.nextScheduledAt || row.nextScheduledAt.getTime() <= Date.now()) {
				upstream()
				row.nextScheduledAt = new Date(Date.now() + 600_000)
			}
			return { updatedAt: null, total: 0, plugins: [] }
		})
		service.onApplicationBootstrap()
		expect(refresh).not.toHaveBeenCalled()
		await jest.advanceTimersByTimeAsync(0)
		expect(upstream).toHaveBeenCalledTimes(1)
		await jest.advanceTimersByTimeAsync(600_000)
		await jest.advanceTimersByTimeAsync(5_000)
		await service.refresh()
		expect(upstream).toHaveBeenCalledTimes(3)
		await jest.advanceTimersByTimeAsync(595_000)
		expect(upstream).toHaveBeenCalledTimes(3)
		await jest.advanceTimersByTimeAsync(5_000)
		expect(upstream).toHaveBeenCalledTimes(4)
		await service.onModuleDestroy()
		expect(jest.getTimerCount()).toBe(0)
	})

	it('reads the effective timeout config when requesting upstream', async () => {
		const packages = new PluginMarketplacePackages(new PluginMarketplaceMetadata([]))
		const timeout = jest.spyOn(AbortSignal, 'timeout')
		jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ plugins: [] }))
		await packages.fetchJson('https://example.test/catalog')
		expect(timeout).toHaveBeenLastCalledWith(10_000)
		jest.mocked(getConfig).mockReturnValue({
			pluginMarketplaceOptions: {
				...DEFAULT_PLUGIN_MARKETPLACE_OPTIONS,
				requestTimeoutMs: 5000
			}
		} as ReturnType<typeof getConfig>)
		await packages.fetchJson('https://example.test/catalog')
		expect(timeout).toHaveBeenLastCalledWith(5000)
		jest.mocked(getConfig).mockReturnValue({} as ReturnType<typeof getConfig>)
	})

	it('keeps one manual wait deadline across repeated lease release and contention', async () => {
		jest.useFakeTimers()
		const repository = new Repository(PluginMarketplaceSnapshot, {} as EntityManager)
		const snapshot = Object.assign(new PluginMarketplaceSnapshot(), {
			catalog: { updatedAt: null, total: 1, plugins: [{ name: 'previous' }] },
			revision: 4,
			status: 'success',
			refreshToken: null
		})
		jest.spyOn(repository, 'findOneBy').mockResolvedValue(snapshot)
		const shared = new PluginMarketplaceSharedCache(
			{ get: jest.fn(async () => null), set: jest.fn(), eval: jest.fn() },
			new RedisLockService()
		)
		const acquire = jest.spyOn(shared, 'acquire').mockImplementation(async () => {
			await new Promise((resolve) => setTimeout(resolve, 100))
			return null
		})
		const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ plugins: [] }))
		const service = new OfficialPluginCatalogService(repository, shared)
		let settled = false
		const result = service.refresh().then(
			(value) => {
				settled = true
				return value
			},
			(error: unknown) => {
				settled = true
				return error
			}
		)
		await jest.advanceTimersByTimeAsync(29_999)
		expect(settled).toBe(false)
		await jest.advanceTimersByTimeAsync(1)
		expect(settled).toBe(true)
		expect(await result).toBeInstanceOf(ServiceUnavailableException)
		expect(acquire.mock.calls.length).toBeGreaterThan(1)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('does not refresh or alert on intentionally disabled scheduler ticks', async () => {
		jest.useFakeTimers()
		jest.mocked(getConfig).mockReturnValue({
			pluginMarketplaceOptions: {
				...DEFAULT_PLUGIN_MARKETPLACE_OPTIONS,
				enabled: false
			}
		} as ReturnType<typeof getConfig>)
		const service = new OfficialPluginCatalogService(
			new Repository(PluginMarketplaceSnapshot, {} as EntityManager),
			undefined
		)
		const refresh = jest.spyOn(service, 'refresh')
		const error = jest.spyOn(service['logger'], 'error')
		service.onApplicationBootstrap()
		await jest.advanceTimersByTimeAsync(600_000)
		expect(refresh).not.toHaveBeenCalled()
		expect(error).not.toHaveBeenCalled()
		await service.onModuleDestroy()
		jest.mocked(getConfig).mockReturnValue({} as ReturnType<typeof getConfig>)
	})
})
