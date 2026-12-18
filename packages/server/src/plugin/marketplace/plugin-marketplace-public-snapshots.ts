import { Repository } from 'typeorm'
import { PluginMarketplaceMetadata } from './plugin-marketplace-metadata'
import { PluginMarketplacePublicSnapshot } from './plugin-marketplace-public-snapshot.entity'
import {
	marketplaceCacheDigest,
	marketplaceCacheUnavailable,
	MarketplaceLease
} from './plugin-marketplace-shared-cache'
import { isRecord, NormalizedMarketplaceCatalog } from './plugin-marketplace.types'

export const PUBLIC_CATALOG = 'public-catalog'
const STATEMENT_TIMEOUT_MS = 1_000
const SNAPSHOT_TIMEOUT_MS = 1_500

/** A public snapshot is all-or-nothing, unlike the tolerant management index. */
export function decodePublicCatalog(metadata: PluginMarketplaceMetadata, value: unknown) {
	if (!isRecord(value) || !Array.isArray(value.plugins) || !value.plugins.length) return undefined
	if (value.partial || ('total' in value && value.total !== value.plugins.length)) return undefined
	const catalog = metadata.readCachedCatalog(value)
	if (
		!catalog ||
		catalog.total !== value.plugins.length ||
		catalog.plugins.length !== value.plugins.length ||
		catalog.plugins.some((plugin) => !plugin.name.trim() || !metadata.validPublicTargets(plugin))
	)
		return undefined
	return { ...catalog, plugins: catalog.plugins.map((plugin) => metadata.publicCatalogPlugin(plugin)) }
}

export class PluginMarketplacePublicSnapshots {
	constructor(
		private readonly repository: Repository<PluginMarketplacePublicSnapshot>,
		private readonly metadata: PluginMarketplaceMetadata
	) {}

	private async transaction<T>(run: (rows: Repository<PluginMarketplacePublicSnapshot>) => Promise<T>) {
		// Bound pool waits too. A late checkout must roll back without issuing any snapshot SQL.
		const deadline = new AbortController()
		let timer: ReturnType<typeof setTimeout>
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				deadline.abort()
				reject(deadline.signal.reason)
			}, SNAPSHOT_TIMEOUT_MS)
		})
		try {
			const work = this.repository.manager.transaction(async (manager) => {
				deadline.signal.throwIfAborted()
				// PostgreSQL cancels blocked statements. Transaction-local settings cannot leak to the pool.
				await manager.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`)
				deadline.signal.throwIfAborted()
				const result = await run(manager.getRepository(PluginMarketplacePublicSnapshot))
				deadline.signal.throwIfAborted()
				return result
			})
			return await Promise.race([work, timeout])
		} finally {
			clearTimeout(timer)
		}
	}

	async read(url: string) {
		try {
			const row = await this.transaction((rows) =>
				rows.findOneBy({ sourceKey: marketplaceCacheDigest(PUBLIC_CATALOG, url) })
			)
			if (!row) return undefined
			const value = decodePublicCatalog(this.metadata, row.catalog)
			const fetchedAt = this.metadata.toTimestamp(row.fetchedAt)
			return value && fetchedAt !== null ? { value, fetchedAt } : undefined
		} catch {
			this.metadata.logger.warn({ event: 'public_marketplace_snapshot_read_failed' })
			return undefined
		}
	}

	async write(url: string, candidate: NormalizedMarketplaceCatalog, fetchedAt: Date, lease?: MarketplaceLease) {
		const catalog = decodePublicCatalog(this.metadata, candidate)
		if (!catalog) throw marketplaceCacheUnavailable()
		const sourceKey = marketplaceCacheDigest(PUBLIC_CATALOG, url)
		try {
			return await this.transaction(async (rows) => {
				const result = await rows
					.createQueryBuilder('snapshot')
					.insert()
					.values({ sourceKey, catalog, fetchedAt })
					.orUpdate(['catalog', 'fetched_at'], ['source_key'], {
						overwriteCondition: {
							where: lease
								? 'EXCLUDED.fetched_at >= snapshot.fetched_at'
								: 'EXCLUDED.fetched_at > snapshot.fetched_at'
						}
					})
					.returning('source_key')
					.execute()
				// Recheck after any lock wait, while the row is still locked. Only the current
				// publisher can commit an equal timestamp, even when a successor wrote first.
				await lease?.assertOwned()
				if (result.raw.length || lease) return catalog
				const winner = await rows.findOneBy({ sourceKey })
				return decodePublicCatalog(this.metadata, winner?.catalog) ?? catalog
			})
		} catch {
			this.metadata.logger.warn({ event: 'public_marketplace_snapshot_write_failed' })
			return catalog
		}
	}
}
