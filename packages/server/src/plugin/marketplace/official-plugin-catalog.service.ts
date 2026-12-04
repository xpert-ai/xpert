// Invariants: the database retains the last valid public catalog without an age limit.
// No upstream call runs without Redis ownership; database tokens reject superseded refreshes.
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { createHash } from 'node:crypto'
import { Repository } from 'typeorm'
import { t } from 'i18next'
import { marketplaceConfig } from './plugin-marketplace-config'
import { PluginMarketplaceSnapshot } from './plugin-marketplace-snapshot.entity'
import { PluginMarketplaceMetadata } from './plugin-marketplace-metadata'
import { PluginMarketplacePackages } from './plugin-marketplace-packages'
import { marketplaceCacheUnavailable, PluginMarketplaceSharedCache } from './plugin-marketplace-shared-cache'
import { BUILTIN_SOURCE_ID, MarketplaceSourceRecord, NormalizedMarketplaceCatalog } from './plugin-marketplace.types'

const LEASE_MS = 30_000
const COLD_WAIT_MS = 30_000
const COLD_POLL_MS = 100
type RefreshReason = 'cold' | 'scheduled' | 'manual'
type RefreshCheckpoint = { revision: number; inProgress: boolean }
type SnapshotWaitResult = { status: 'ready'; catalog: NormalizedMarketplaceCatalog } | { status: 'retry' }

class CatalogRejected extends Error {
	constructor(readonly code: 'invalid_catalog' | 'empty_catalog') {
		super(code)
	}
}

@Injectable()
export class OfficialPluginCatalogService implements OnApplicationBootstrap, OnModuleDestroy {
	private readonly logger = new Logger(OfficialPluginCatalogService.name)
	private readonly metadata = new PluginMarketplaceMetadata([])
	private readonly packages: PluginMarketplacePackages
	private timer?: ReturnType<typeof setTimeout>
	private stopped = false

	constructor(
		@InjectRepository(PluginMarketplaceSnapshot)
		private readonly repository: Repository<PluginMarketplaceSnapshot>,
		private readonly shared: PluginMarketplaceSharedCache
	) {
		this.packages = new PluginMarketplacePackages(this.metadata, shared)
	}

	onApplicationBootstrap() {
		this.schedule(0)
	}

	async onModuleDestroy() {
		this.stopped = true
		clearTimeout(this.timer)
		await this.packages.close()
	}

	private schedule(delay: number) {
		if (this.stopped) return
		this.timer = setTimeout(() => {
			if (!marketplaceConfig().enabled) {
				this.schedule(marketplaceConfig().refreshIntervalMs)
				return
			}
			void this.refresh('scheduled')
				.catch(() => this.logger.error({ event: 'official_marketplace_schedule_failed' }))
				.finally(() => this.scheduleNext())
		}, delay)
		this.timer.unref()
	}

	private async scheduleNext() {
		let delay = marketplaceConfig().refreshIntervalMs
		try {
			if (marketplaceConfig().enabled) {
				const snapshot = await this.repository.findOneBy({ sourceKey: this.identity().key })
				const remaining = (snapshot?.nextScheduledAt?.getTime() ?? 0) - Date.now()
				if (remaining > 0) delay = remaining
			}
		} catch {
			this.logger.error({ event: 'official_marketplace_schedule_failed', stage: 'next_refresh' })
		}
		this.schedule(delay)
	}

	private identity() {
		const config = marketplaceConfig()
		if (!config.enabled) throw marketplaceCacheUnavailable()
		return { url: config.url, key: createHash('sha256').update(config.url).digest('hex') }
	}

	async source(): Promise<MarketplaceSourceRecord> {
		const config = marketplaceConfig()
		const key = createHash('sha256').update(config.url).digest('hex')
		const snapshot = config.enabled ? await this.repository.findOneBy({ sourceKey: key }) : null
		return {
			id: BUILTIN_SOURCE_ID,
			name: 'Xpert Plugin Registry',
			type: 'url',
			url: config.url,
			enabled: config.enabled,
			priority: 0,
			builtin: true,
			lastIndexStatus: snapshot?.status ?? 'idle',
			lastIndexedAt: snapshot?.syncedAt,
			lastIndexError:
				snapshot?.status === 'failed'
					? t('server-ai:Error.MarketplaceCacheUnavailable', {
							defaultValue: 'The plugin marketplace is temporarily unavailable. Please retry shortly.'
						})
					: null
		}
	}

	async read(): Promise<NormalizedMarketplaceCatalog> {
		const { key } = this.identity()
		const snapshot = await this.repository.findOneBy({ sourceKey: key })
		const catalog = this.metadata.readCachedCatalog(snapshot?.catalog)
		if (catalog) return catalog
		return this.refresh('cold')
	}

	async refresh(reason: RefreshReason = 'manual'): Promise<NormalizedMarketplaceCatalog> {
		try {
			return await this.refreshCoordinated(reason)
		} catch {
			throw marketplaceCacheUnavailable()
		}
	}

	private async refreshCoordinated(reason: RefreshReason): Promise<NormalizedMarketplaceCatalog> {
		const identity = this.identity()
		const current = await this.repository.findOneBy({ sourceKey: identity.key })
		const existing = this.metadata.readCachedCatalog(current?.catalog)
		if (this.coolingDown(current)) {
			if (reason !== 'manual' && existing) return existing
			throw marketplaceCacheUnavailable()
		}
		if (reason === 'cold' && existing) return existing
		if (reason === 'scheduled' && current?.nextScheduledAt?.getTime() > Date.now()) {
			if (existing) return existing
			throw marketplaceCacheUnavailable()
		}
		const lockKey = this.shared.key('official-catalog', identity.key)
		const after: RefreshCheckpoint | undefined =
			reason === 'manual' ? { revision: current?.revision ?? 0, inProgress: !!current?.refreshToken } : undefined
		const deadline = Date.now() + COLD_WAIT_MS
		let token = await this.shared.acquire(lockKey, LEASE_MS)
		while (!token) {
			const result = await this.waitForSnapshot(identity.key, lockKey, deadline, after)
			if (result.status === 'ready') return result.catalog
			if (Date.now() >= deadline || this.identity().key !== identity.key) throw marketplaceCacheUnavailable()
			token = await this.shared.acquire(lockKey, LEASE_MS)
		}
		return this.shared.withLease(lockKey, token, LEASE_MS, async (lease) => {
			await lease.assertOwned()
			if (this.identity().key !== identity.key) throw marketplaceCacheUnavailable()
			const latest = await this.repository.findOneBy({ sourceKey: identity.key })
			const previous = this.metadata.readCachedCatalog(latest?.catalog)
			if (this.coolingDown(latest)) throw marketplaceCacheUnavailable()
			if (after && this.completedSince(latest, after)) {
				if (latest?.status === 'failed') throw marketplaceCacheUnavailable()
				if (previous) return previous
			}
			if (reason === 'cold' && previous) return previous
			if (reason === 'scheduled' && latest?.nextScheduledAt?.getTime() > Date.now()) {
				if (previous) return previous
				throw marketplaceCacheUnavailable()
			}
			await this.repository
				.createQueryBuilder()
				.insert()
				.values({
					sourceKey: identity.key,
					sourceUrl: identity.url,
					status: 'idle'
				})
				.orIgnore()
				.execute()
			await lease.assertOwned()
			const claimed = await this.repository
				.createQueryBuilder()
				.update()
				.set({
					refreshToken: token,
					revision: () => '"revision" + 1',
					nextScheduledAt: new Date(Date.now() + marketplaceConfig().refreshIntervalMs)
				})
				.where({ sourceKey: identity.key, revision: latest?.revision ?? 0 })
				.execute()
			if (claimed.affected !== 1) throw marketplaceCacheUnavailable()
			try {
				await lease.assertOwned()
				const raw: unknown = await this.packages.fetchJson(identity.url)
				const catalog = this.decode(raw, identity.url)
				if (previous?.plugins.length && !catalog.plugins.length) throw new CatalogRejected('empty_catalog')
				await lease.assertOwned()
				if (this.identity().key !== identity.key) throw marketplaceCacheUnavailable()
				const result = await this.repository.update(
					{ sourceKey: identity.key, refreshToken: token },
					{
						catalog,
						revision: () => '"revision" + 1',
						syncedAt: new Date(),
						status: 'success',
						errorCode: null,
						retryAfter: null,
						refreshToken: null
					}
				)
				if (result.affected !== 1) throw marketplaceCacheUnavailable()
				return catalog
			} catch (error) {
				const code = error instanceof CatalogRejected ? error.code : 'upstream_unavailable'
				this.logger.error({
					event: 'official_marketplace_refresh_failed',
					sourceKey: identity.key,
					reason,
					code
				})
				await lease.assertOwned()
				await this.repository.update(
					{ sourceKey: identity.key, refreshToken: token },
					{
						status: 'failed',
						revision: () => '"revision" + 1',
						errorCode: code,
						refreshToken: null,
						retryAfter: new Date(Date.now() + marketplaceConfig().failureBackoffMs)
					}
				)
				throw marketplaceCacheUnavailable()
			}
		})
	}

	private coolingDown(snapshot: PluginMarketplaceSnapshot | null) {
		return snapshot?.retryAfter?.getTime() > Date.now()
	}

	private completedSince(snapshot: PluginMarketplaceSnapshot | null, after: RefreshCheckpoint) {
		return (
			snapshot &&
			!snapshot.refreshToken &&
			(snapshot.revision > after.revision || (after.inProgress && snapshot.revision === after.revision))
		)
	}

	private async waitForSnapshot(
		key: string,
		lockKey: string,
		deadline: number,
		after?: RefreshCheckpoint
	): Promise<SnapshotWaitResult> {
		while (Date.now() < deadline) {
			if (this.identity().key !== key) throw marketplaceCacheUnavailable()
			const snapshot = await this.repository.findOneBy({ sourceKey: key })
			const catalog = this.metadata.readCachedCatalog(snapshot?.catalog)
			const completed = after && this.completedSince(snapshot, after)
			if (completed && snapshot?.status === 'failed') throw marketplaceCacheUnavailable()
			if (catalog && (!after || completed)) return { status: 'ready', catalog }
			if (this.coolingDown(snapshot)) throw marketplaceCacheUnavailable()
			await new Promise((resolve) => setTimeout(resolve, COLD_POLL_MS))
			if (after && Date.now() < deadline && !(await this.shared.get(`${lockKey}:lock`)))
				return { status: 'retry' }
		}
		throw marketplaceCacheUnavailable()
	}

	private decode(raw: unknown, url: string): NormalizedMarketplaceCatalog {
		try {
			return this.metadata.normalizeCatalog(
				raw,
				{
					id: BUILTIN_SOURCE_ID,
					name: 'Xpert Plugin Registry',
					type: 'url',
					url,
					builtin: true
				},
				true
			)
		} catch {
			throw new CatalogRejected('invalid_catalog')
		}
	}
}
