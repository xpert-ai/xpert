import { OfficialPluginCatalogService } from './official-plugin-catalog.service'
import { PluginMarketplaceSnapshot } from './plugin-marketplace-snapshot.entity'
import { getConfig } from '@xpert-ai/server-config'
import { DEFAULT_PLUGIN_MARKETPLACE_OPTIONS } from '../../../../config/src/plugin-marketplace-config'
import { PluginMarketplaceService } from './plugin-marketplace.service'
import { RequestScopeLevel } from '@xpert-ai/contracts'
import { createHash, randomUUID } from 'node:crypto'
import { createClient } from 'redis'
import { DataSource, EntitySchema, Repository } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { PluginMarketplaceSharedCache } from './plugin-marketplace-shared-cache'
import { RedisLockService } from '../../core/redis/redis-lock.service'
import { PluginMarketplaceCatalogs } from './plugin-marketplace-catalogs'
import { PluginMarketplaceMetadata } from './plugin-marketplace-metadata'
import { PluginMarketplaceSource } from './plugin-marketplace-source.entity'
import { PluginMarketplaceAssets } from './plugin-marketplace-assets'
import { PluginMarketplacePackages } from './plugin-marketplace-packages'
import { MarketplaceSourceRecord, NormalizedMarketplaceCatalog } from './plugin-marketplace.types'

jest.mock('@xpert-ai/server-config', () => ({
	...jest.requireActual('../../../../config/src/plugin-marketplace-config'),
	getConfig: jest.fn()
}))
jest.mock('@xpert-ai/plugin-sdk', () => ({
	RequestContext: {
		currentTenantId: jest.fn(() => 'tenant-a'),
		currentUserId: jest.fn(() => 'user-a'),
		getOrganizationId: jest.fn(() => 'org-a'),
		getScope: jest.fn(() => ({ tenantId: 'tenant-a' }))
	},
	GLOBAL_ORGANIZATION_SCOPE: '__global__',
	SYSTEM_GLOBAL_SCOPE: 'system:global',
	resolveTenantGlobalScopeKey: (id: string) => `tenant:${id}:global`,
	derivePluginArtifactNamespace: (name: string) => name
}))
jest.mock('./plugin-marketplace-source.entity', () => ({ PluginMarketplaceSource: class {} }))
jest.mock('./plugin-marketplace-registry-item.entity', () => ({ PluginMarketplaceRegistryItem: class {} }))
jest.mock('../plugin-instance.service', () => ({ PluginInstanceService: class {} }))

const integration =
	process.env.MARKETPLACE_TEST_REDIS_URL && process.env.MARKETPLACE_TEST_POSTGRES_URL ? describe : describe.skip
const decode = (value: unknown) => (typeof value === 'string' || value === null ? value : undefined)
const catalog = (name: string): NormalizedMarketplaceCatalog => ({ updatedAt: null, total: 1, plugins: [{ name }] })
function deferred<T>() {
	let resolve: (value: T) => void
	let reject: (error: Error) => void
	const promise = new Promise<T>((yes, no) => {
		resolve = yes
		reject = no
	})
	return { promise, resolve: (value: T) => resolve(value), reject: (error: Error) => reject(error) }
}

integration('marketplace replicas with shared Redis and PostgreSQL', () => {
	const redisA = createClient({
		url: process.env.MARKETPLACE_TEST_REDIS_URL,
		socket: { connectTimeout: 3000, reconnectStrategy: false }
	})
	const redisB = createClient({
		url: process.env.MARKETPLACE_TEST_REDIS_URL,
		socket: { connectTimeout: 3000, reconnectStrategy: false }
	})
	let sharedA: PluginMarketplaceSharedCache
	let sharedB: PluginMarketplaceSharedCache
	let dbA: DataSource
	let dbB: DataSource
	let repoA: Repository<PluginMarketplaceSource>
	let repoB: Repository<PluginMarketplaceSource>
	const metadata = new PluginMarketplaceMetadata([])
	const schema = `marketplace_test_${randomUUID().replace(/-/g, '')}`
	const sourceSchema = new EntitySchema<PluginMarketplaceSource>({
		name: 'MarketplaceSourceFixture',
		tableName: 'sources',
		schema,
		columns: {
			id: { type: 'uuid', primary: true, generated: 'uuid' },
			tenantId: { type: 'varchar', nullable: true },
			organizationId: { type: 'varchar', nullable: true },
			name: { type: 'varchar' },
			type: { type: 'varchar' },
			url: { type: 'varchar' },
			ref: { type: 'varchar', nullable: true },
			sparsePath: { type: 'varchar', nullable: true },
			enabled: { type: 'boolean', default: true },
			priority: { type: 'int', default: 0 },
			lastIndexStatus: { type: 'varchar', default: 'idle' },
			lastIndexError: { type: 'varchar', nullable: true },
			lastIndexedAt: { type: 'timestamptz', nullable: true },
			lastCatalog: { type: 'jsonb', nullable: true },
			createdById: { type: 'varchar', nullable: true },
			updatedById: { type: 'varchar', nullable: true },
			createdAt: { type: 'timestamptz', createDate: true },
			updatedAt: { type: 'timestamptz', updateDate: true }
		}
	})
	function makeShared(redis: typeof redisA) {
		const locks = new RedisLockService()
		Reflect.set(locks, 'redis', redis)
		return new PluginMarketplaceSharedCache(redis, locks)
	}
	beforeAll(async () => {
		redisA.on('error', () => undefined)
		redisB.on('error', () => undefined)
		await Promise.all([redisA.connect(), redisB.connect()])
		sharedA = makeShared(redisA)
		sharedB = makeShared(redisB)
		const options = {
			type: 'postgres' as const,
			url: process.env.MARKETPLACE_TEST_POSTGRES_URL,
			entities: [sourceSchema, PluginMarketplaceSnapshot],
			schema,
			synchronize: false
		}
		dbA = await new DataSource(options).initialize()
		await dbA.query(`CREATE SCHEMA "${schema}"`)
		await dbA.synchronize()
		dbB = await new DataSource(options).initialize()
		repoA = dbA.getRepository(sourceSchema)
		repoB = dbB.getRepository(sourceSchema)
	}, 30_000)
	beforeEach(() => {
		jest.mocked(getConfig).mockReturnValue({
			pluginMarketplaceOptions: {
				...DEFAULT_PLUGIN_MARKETPLACE_OPTIONS,
				url: `https://example.test/${randomUUID()}`
			}
		} as ReturnType<typeof getConfig>)
	})
	afterEach(() => {
		jest.restoreAllMocks()
		jest.mocked(RequestContext.getOrganizationId).mockReturnValue('org-a')
		jest.mocked(RequestContext.currentTenantId).mockReturnValue('tenant-a')
		jest.mocked(RequestContext.getScope).mockReturnValue({
			tenantId: 'tenant-a',
			organizationId: 'org-a',
			level: RequestScopeLevel.ORGANIZATION
		})
	})
	afterAll(async () => {
		await dbB?.destroy()
		if (dbA?.isInitialized) {
			await dbA.query(`DROP SCHEMA "${schema}" CASCADE`)
			await dbA.destroy()
		}
		await Promise.all([
			redisA.isOpen ? redisA.disconnect() : undefined,
			redisB.isOpen ? redisB.disconnect() : undefined
		])
	})

	it('coalesces a cold load across independent clients and reuses the result after a replica restart', async () => {
		const namespace = randomUUID()
		const a = sharedA.cache(namespace, decode)
		const b = sharedB.cache(namespace, decode)
		const gate = deferred<string>()
		const started = deferred<void>()
		const loader = jest.fn(() => {
			started.resolve()
			return gate.promise
		})
		const first = a.load('one', loader)
		await started.promise
		const second = b.load('one', loader)
		gate.resolve('shared')
		expect(await Promise.all([first, second])).toEqual(['shared', 'shared'])
		expect(loader).toHaveBeenCalledTimes(1)
		const restarted = makeShared(redisB).cache(namespace, decode)
		expect(await restarted.load('one', loader)).toBe('shared')
		expect(loader).toHaveBeenCalledTimes(1)
	})

	it('shares one official fetch between public and management while keeping tenant overlays private', async () => {
		const tenantId = randomUUID()
		jest.mocked(RequestContext.currentTenantId).mockReturnValue(tenantId)
		jest.mocked(RequestContext.getScope).mockReturnValue({
			tenantId,
			organizationId: 'org-a',
			level: RequestScopeLevel.ORGANIZATION
		})
		await repoA.save(
			repoA.create({
				name: 'private',
				type: 'url',
				url: 'https://private.test/catalog',
				tenantId,
				organizationId: 'org-a',
				enabled: true,
				lastIndexedAt: new Date(),
				lastCatalog: { updatedAt: null, total: 1, plugins: [{ name: 'private-plugin', targetApps: ['xpert'] }] }
			})
		)
		const fetch = jest
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(Response.json({ plugins: [{ name: 'official-plugin', targetApps: ['xpert'] }] }))
		type Dependencies = ConstructorParameters<typeof PluginMarketplaceService>
		const registry = { find: jest.fn(async () => []) } as unknown as Dependencies[1]
		const instances = { findVisibleInOrganization: jest.fn(async () => [{ pluginName: 'official-plugin' }]) }
		const loaded = [
			{
				name: 'official-plugin',
				tenantId,
				organizationId: 'org-a',
				ctx: {},
				instance: {
					meta: {
						name: 'official-plugin',
						targetApps: ['xpert'],
						targetAppMeta: {
							xpert: { runtime: { tenantSecret: 'private-value' } }
						}
					}
				}
			}
		]
		const publicServer = new PluginMarketplaceService(
			repoA,
			registry,
			loaded,
			instances as unknown as Dependencies[3],
			new OfficialPluginCatalogService(dbA.getRepository(PluginMarketplaceSnapshot), sharedA)
		)
		const management = new PluginMarketplaceService(
			repoB,
			registry,
			loaded,
			instances as unknown as Dependencies[3],
			new OfficialPluginCatalogService(dbB.getRepository(PluginMarketplaceSnapshot), sharedB)
		)
		jest.spyOn(management['packages'], 'enrichCatalogWithNpmDownloads').mockImplementation(async (value) => value)
		jest.spyOn(management['packages'], 'enrichCatalogWithNpmPackageData').mockImplementation(async (value) => value)
		const publicResult = await publicServer.listPublicMarketplace({ targetApp: 'xpert' })
		const privateResult = await management.listMarketplace({ targetApp: 'xpert' })
		expect(fetch).toHaveBeenCalledTimes(1)
		expect(publicResult.items.map((item) => item.name)).toEqual(['official-plugin'])
		expect(publicResult.items[0]).toMatchObject({ installed: false, targetAppMeta: {} })
		expect(publicResult.items[0]).not.toHaveProperty('marketplacePlugin')
		expect(privateResult.items.find((item) => item.name === 'official-plugin')).toMatchObject({
			installed: true,
			targetAppMeta: { xpert: { runtime: { tenantSecret: 'private-value' } } }
		})
		expect(privateResult.items.some((item) => item.name === 'private-plugin')).toBe(true)
		jest.mocked(RequestContext.getOrganizationId).mockReturnValue('org-b')
		const other = await management.listMarketplace({ targetApp: 'xpert' })
		expect(other.items.some((item) => item.name === 'private-plugin')).toBe(false)
		expect(other.items[0].targetAppMeta).not.toHaveProperty('xpert.runtime.tenantSecret')
		expect(await publicServer.listPublicMarketplace({ targetApp: 'xpert' })).toEqual(publicResult)
	})

	it('shares null results and failed refresh backoff while serving stale data', async () => {
		const namespace = randomUUID()
		const a = sharedA.cache(namespace, decode, { ttl: 5 })
		const b = sharedB.cache(namespace, decode, { ttl: 5 })
		const missing = jest.fn(async () => null)
		expect(await a.load('missing', missing)).toBeNull()
		expect(await b.load('missing', missing)).toBeNull()
		expect(missing).toHaveBeenCalledTimes(1)
		await a.load('stale', async () => 'old')
		await new Promise((resolve) => setTimeout(resolve, 10))
		const failed = jest.fn(async () => {
			throw new Error('upstream offline')
		})
		await expect(a.load('stale', failed)).rejects.toThrow('upstream offline')
		expect(await b.load('stale', failed)).toBe('old')
		expect(failed).toHaveBeenCalledTimes(1)
	})

	it('observes recovery by another replica immediately after a local refresh failure', async () => {
		const namespace = randomUUID()
		const a = sharedA.cache(namespace, decode)
		const b = sharedB.cache(namespace, decode)
		await expect(
			a.load('one', async () => {
				throw new Error('offline')
			})
		).rejects.toThrow('offline')
		await b.load('one', async () => 'recovered', true)
		expect(await a.load('one', async () => 'wrong')).toBe('recovered')
	})

	it('keeps stale reads fast while a remote owner refreshes', async () => {
		let now = Date.now()
		jest.spyOn(Date, 'now').mockImplementation(() => now)
		const namespace = randomUUID()
		const a = sharedA.cache(namespace, decode, { ttl: 5 })
		const b = sharedB.cache(namespace, decode, { ttl: 5 })
		await a.load('one', async () => 'old')
		now += 10
		const gate = deferred<string>()
		const started = deferred<void>()
		const refreshing = a.load('one', () => {
			started.resolve()
			return gate.promise
		})
		await started.promise
		const duplicate = jest.fn(async () => 'duplicate')
		expect(await b.read('one', 'empty', duplicate, () => undefined)).toBe('old')
		gate.resolve('new')
		await refreshing
		expect(await b.load('one', duplicate)).toBe('new')
		expect(duplicate).not.toHaveBeenCalled()
	})

	it('renews a long lease and rejects publication by a worker whose lease was replaced', async () => {
		const namespace = randomUUID()
		const a = sharedA.cache(namespace, decode, { leaseMs: 90 })
		const b = sharedB.cache(namespace, decode)
		const started = deferred<void>()
		const gate = deferred<string>()
		const first = a.load('one', () => {
			started.resolve()
			return gate.promise
		})
		const rejected = expect(first).rejects.toThrow()
		await started.promise
		await new Promise((resolve) => setTimeout(resolve, 200))
		const key = sharedA.key(namespace, 'one')
		expect(await redisA.pTTL(`${key}:lock`)).toBeGreaterThan(0)
		await redisA.del(`${key}:lock`)
		expect(await b.load('one', async () => 'new')).toBe('new')
		gate.resolve('old')
		await rejected
		expect(await b.load('one', async () => 'wrong')).toBe('new')
		expect(await redisA.get(`${key}:failure`)).toBeNull()
	})

	it('takes over a dead replica lease after Redis expires it', async () => {
		const namespace = randomUUID()
		const key = sharedA.key(namespace, 'one')
		await redisA.set(`${key}:lock`, 'dead-worker', { PX: 50 })
		const fetch = jest.fn(async () => 'recovered')
		const b = sharedB.cache(namespace, decode, { waitMs: 1000 })
		expect(await b.load('one', fetch)).toBe('recovered')
		expect(fetch).toHaveBeenCalledTimes(1)
	})

	it('retries a negative entry only after its shared expiration', async () => {
		const namespace = randomUUID()
		const a = sharedA.cache(namespace, decode, { failureTtl: 50 })
		const b = sharedB.cache(namespace, decode, { failureTtl: 50 })
		const missing = jest.fn(async () => null)
		await a.load('one', missing)
		await b.load('one', missing)
		expect(missing).toHaveBeenCalledTimes(1)
		await new Promise((resolve) => setTimeout(resolve, 60))
		await b.load('one', missing)
		expect(missing).toHaveBeenCalledTimes(2)
	})

	it('serves cached values during Redis failure without starting upstream work', async () => {
		const namespace = randomUUID()
		const a = sharedA.cache(namespace, decode)
		await a.load('one', async () => 'cached')
		jest.spyOn(sharedA, 'get').mockRejectedValue(new Error('redis offline'))
		const upstream = jest.fn(async () => 'upstream')
		expect(await a.read('one', 'database-fallback', upstream, () => undefined)).toBe('cached')
		await expect(a.load('cold', upstream)).rejects.toThrow()
		expect(upstream).not.toHaveBeenCalled()
	})

	it('shares package metadata, bundle and README caches between replicas', async () => {
		const a = new PluginMarketplacePackages(metadata, sharedA)
		const b = new PluginMarketplacePackages(metadata, sharedB)
		const name = `@example/${randomUUID()}`
		const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 404 }))
		await a.getNpmPackageMetadata(name)
		await b.getNpmPackageMetadata(name)
		await a.getNpmBundleManifest(name, null)
		await b.getNpmBundleManifest(name, null)
		const item = { name, source: { type: 'npm', packageName: name } }
		await a.resolveMarketplaceReadme(item, {})
		await b.resolveMarketplaceReadme(item, {})
		expect(fetch).toHaveBeenCalledTimes(3)
		await Promise.all([a.close(), b.close()])
	})

	it('shares immutable icon bytes despite different replica metadata and isolates organizations', async () => {
		const a = new PluginMarketplaceAssets(sharedA)
		const b = new PluginMarketplaceAssets(sharedB)
		const item = {
			name: randomUUID(),
			sourceId: 'source',
			icon: { type: 'image' as const, value: 'data:image/png;base64,aGVsbG8=' }
		}
		const [summary] = await a.summaries([item], 'xpert')
		const otherReplica = { ...item, icon: { type: 'image' as const, value: 'data:image/png;base64,b3RoZXI=' } }
		expect((await b.get(otherReplica, summary.iconAsset, 'xpert'))?.data.toString()).toBe('hello')
		jest.mocked(RequestContext.getOrganizationId).mockReturnValue('org-b')
		expect(await b.get(otherReplica, summary.iconAsset, 'xpert')).toBeNull()
	})

	function record(entity: PluginMarketplaceSource): MarketplaceSourceRecord {
		return {
			id: entity.id,
			name: entity.name,
			type: entity.type,
			url: entity.url,
			ref: entity.ref,
			sparsePath: entity.sparsePath,
			enabled: entity.enabled,
			lastCatalog: metadata.readCachedCatalog(entity.lastCatalog),
			lastIndexedAt: entity.lastIndexedAt,
			entity
		}
	}
	async function source() {
		return repoA.save(
			repoA.create({
				name: randomUUID(),
				type: 'url',
				url: 'https://example.test/catalog',
				tenantId: 'tenant-a',
				organizationId: 'org-a',
				enabled: true,
				lastCatalog: catalog('cached'),
				lastIndexedAt: new Date(0)
			})
		)
	}

	it('shares a source refresh across replicas and persists its result once', async () => {
		const entity = await source()
		const gate = deferred<NormalizedMarketplaceCatalog>()
		const started = deferred<void>()
		const fetch = jest.fn(() => {
			started.resolve()
			return gate.promise
		})
		const a = new PluginMarketplaceCatalogs(repoA, metadata, fetch, sharedA)
		const b = new PluginMarketplaceCatalogs(repoB, metadata, fetch, sharedB)
		const one = a.force(record(entity))
		await started.promise
		const two = b.force(record(await repoB.findOneByOrFail({ id: entity.id })))
		gate.resolve(catalog('new'))
		expect((await Promise.all([one, two])).map((value) => value.plugins[0].name)).toEqual(['new', 'new'])
		expect(fetch).toHaveBeenCalledTimes(1)
		expect((await repoA.findOneByOrFail({ id: entity.id })).lastCatalog.plugins[0].name).toBe('new')
	})

	it('rejects an old source worker after another lease owner publishes a newer catalog', async () => {
		const entity = await source()
		const gate = deferred<NormalizedMarketplaceCatalog>()
		const started = deferred<void>()
		const a = new PluginMarketplaceCatalogs(
			repoA,
			metadata,
			() => {
				started.resolve()
				return gate.promise
			},
			sharedA
		)
		const b = new PluginMarketplaceCatalogs(repoB, metadata, async () => catalog('winner'), sharedB)
		const original = record(entity)
		const pending = a.force(original)
		const rejected = expect(pending).rejects.toThrow()
		await started.promise
		const key = sharedA.key('source-enriched', a['key'](original))
		await redisB.del(`${key}:lock`)
		await b.force(record(await repoB.findOneByOrFail({ id: entity.id })))
		gate.resolve(catalog('obsolete'))
		await rejected
		expect((await repoB.findOneByOrFail({ id: entity.id })).lastCatalog.plugins[0].name).toBe('winner')
		expect(await redisB.get(`${key}:failure`)).toBeNull()
	})

	it('returns the database snapshot when Redis is unavailable without contacting upstream', async () => {
		const entity = await source()
		jest.spyOn(sharedB, 'get').mockRejectedValue(new Error('redis offline'))
		const fetch = jest.fn(async () => catalog('upstream'))
		const b = new PluginMarketplaceCatalogs(repoB, metadata, fetch, sharedB)
		expect((await b.load(record(entity))).plugins[0].name).toBe('cached')
		expect(fetch).not.toHaveBeenCalled()
	})

	it.each(['success', 'failure'] as const)('fences a late %s after source configuration changes', async (outcome) => {
		const entity = await source()
		const gate = deferred<NormalizedMarketplaceCatalog>()
		const started = deferred<void>()
		const a = new PluginMarketplaceCatalogs(
			repoA,
			metadata,
			() => {
				started.resolve()
				return gate.promise
			},
			sharedA
		)
		const pending = a.force(record(entity))
		const rejected = expect(pending).rejects.toThrow()
		await started.promise
		await repoB.update(entity.id, {
			url: 'https://new.example.test/catalog',
			lastIndexStatus: 'idle',
			lastIndexError: null,
			lastCatalog: null
		})
		if (outcome === 'success') gate.resolve(catalog('obsolete'))
		else gate.reject(new Error('obsolete failure'))
		await rejected
		const updated = await repoB.findOneByOrFail({ id: entity.id })
		expect(updated.url).toBe('https://new.example.test/catalog')
		expect(updated.lastCatalog).toBeNull()
		expect(updated.lastIndexStatus).toBe('idle')
	})

	it('does not resurrect a source deleted while its refresh is running', async () => {
		const entity = await source()
		const gate = deferred<NormalizedMarketplaceCatalog>()
		const started = deferred<void>()
		const a = new PluginMarketplaceCatalogs(
			repoA,
			metadata,
			() => {
				started.resolve()
				return gate.promise
			},
			sharedA
		)
		const pending = a.force(record(entity))
		const rejected = expect(pending).rejects.toThrow()
		await started.promise
		await repoB.delete(entity.id)
		gate.resolve(catalog('deleted'))
		await rejected
		expect(await repoB.findOneBy({ id: entity.id })).toBeNull()
	})

	it('shares the official catalog across replicas without reading tenant sources', async () => {
		const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(catalog('public')))
		const a = new OfficialPluginCatalogService(dbA.getRepository(PluginMarketplaceSnapshot), sharedA)
		const b = new OfficialPluginCatalogService(dbB.getRepository(PluginMarketplaceSnapshot), sharedB)
		const [one, two] = await Promise.all([a.read(), b.read()])
		expect(one).toEqual(two)
		expect(fetch).toHaveBeenCalledTimes(1)
		expect(await dbA.getRepository(PluginMarketplaceSnapshot).count()).toBeGreaterThan(0)
	})

	it('keeps the last successful public catalog after Redis data loss and an upstream timeout', async () => {
		const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
			Response.json({
				...catalog('last-successful'),
				plugins: [{ name: 'last-successful', interface: {} }]
			})
		)
		const first = new OfficialPluginCatalogService(dbA.getRepository(PluginMarketplaceSnapshot), sharedA)
		const firstCatalog = await first.read()
		expect(firstCatalog.plugins[0].name).toBe('last-successful')
		await dbA
			.getRepository(PluginMarketplaceSnapshot)
			.update(
				{ sourceUrl: getConfig().pluginMarketplaceOptions.url },
				{ syncedAt: new Date(Date.now() - 172_800_000) }
			)
		await redisA.flushDb()
		fetch.mockRejectedValue(new Error('The operation was aborted due to timeout'))
		const restarted = new OfficialPluginCatalogService(dbB.getRepository(PluginMarketplaceSnapshot), sharedB)
		expect(await restarted.read()).toEqual(firstCatalog)
		await expect(restarted.refresh()).rejects.toThrow()
		expect(await restarted.read()).toEqual(firstCatalog)
	})

	it('rejects a claim based on a snapshot read before the previous owner completed publication', async () => {
		const oldRepo = dbB.getRepository(PluginMarketplaceSnapshot)
		const nextRepo = dbA.getRepository(PluginMarketplaceSnapshot)
		const publishing = deferred<void>()
		const publish = deferred<void>()
		const read = deferred<void>()
		const claim = deferred<void>()
		const update = oldRepo.update.bind(oldRepo)
		jest.spyOn(oldRepo, 'update').mockImplementation(async (criteria, patch) => {
			if ('catalog' in patch) {
				publishing.resolve()
				await publish.promise
			}
			return update(criteria, patch)
		})
		let reads = 0
		const find = nextRepo.findOneBy.bind(nextRepo)
		jest.spyOn(nextRepo, 'findOneBy').mockImplementation(async (where) => {
			const row = await find(where)
			if (++reads === 2) {
				read.resolve()
				await claim.promise
			}
			return row
		})
		const fetch = jest
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(Response.json(catalog('nonempty')))
			.mockResolvedValueOnce(Response.json({ plugins: [] }))
		const old = new OfficialPluginCatalogService(oldRepo, sharedB).refresh()
		await publishing.promise
		const key = createHash('sha256').update(getConfig().pluginMarketplaceOptions.url).digest('hex')
		await redisA.del(`${sharedA.key('official-catalog', key)}:lock`)
		const nextService = new OfficialPluginCatalogService(nextRepo, sharedA)
		const next = nextService.refresh()
		const rejected = expect(next).rejects.toThrow()
		await read.promise
		publish.resolve()
		await old
		claim.resolve()
		await rejected
		expect((await nextService.read()).plugins[0].name).toBe('nonempty')
		expect(fetch).toHaveBeenCalledTimes(1)
	})

	it.each([null, {}, { plugins: null }, { plugins: [null] }, { plugins: [{}] }])(
		'rejects malformed official payload %j on a cold start',
		async (raw) => {
			const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(raw))
			const service = new OfficialPluginCatalogService(dbA.getRepository(PluginMarketplaceSnapshot), sharedA)
			await expect(service.read()).rejects.toThrow()
			await expect(service.read()).rejects.toThrow()
			expect(fetch).toHaveBeenCalledTimes(1)
			const stored = await dbA.getRepository(PluginMarketplaceSnapshot).findOneByOrFail({
				sourceUrl: getConfig().pluginMarketplaceOptions.url
			})
			expect(stored).toMatchObject({ catalog: null, status: 'failed', errorCode: 'invalid_catalog' })
		}
	)

	it.each([[], { plugins: [] }, { items: [] }, { marketplace: { plugins: [] } }])(
		'accepts valid empty catalogs %j only without a previous nonempty snapshot',
		async (raw) => {
			const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(raw))
			const repo = dbA.getRepository(PluginMarketplaceSnapshot)
			const service = new OfficialPluginCatalogService(repo, sharedA)
			expect((await service.read()).plugins).toEqual([])
			fetch.mockResolvedValueOnce(Response.json(catalog('keep-me')))
			const previous = await service.refresh()
			fetch.mockResolvedValueOnce(Response.json(raw))
			await expect(service.refresh()).rejects.toThrow()
			expect(await service.read()).toEqual(previous)
			expect(await repo.findOneBy({ sourceUrl: getConfig().pluginMarketplaceOptions.url })).toMatchObject({
				status: 'failed',
				errorCode: 'empty_catalog'
			})
		}
	)

	it('shares cooldown with manual refresh while scheduled failures wait for the next normal cycle', async () => {
		let now = Date.now()
		jest.spyOn(Date, 'now').mockImplementation(() => now)
		const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(catalog('initial')))
		const a = new OfficialPluginCatalogService(dbA.getRepository(PluginMarketplaceSnapshot), sharedA)
		const b = new OfficialPluginCatalogService(dbB.getRepository(PluginMarketplaceSnapshot), sharedB)
		const initial = await a.read()
		await b.refresh('scheduled')
		expect(fetch).toHaveBeenCalledTimes(1)
		now += 600_000
		fetch.mockRejectedValue(new Error('timeout'))
		await expect(a.refresh('scheduled')).rejects.toThrow()
		await expect(b.refresh()).rejects.toThrow()
		expect(fetch).toHaveBeenCalledTimes(2)
		now += 60_000
		expect(await b.refresh('scheduled')).toEqual(initial)
		expect(fetch).toHaveBeenCalledTimes(2)
		fetch.mockResolvedValueOnce(Response.json(catalog('recovered')))
		expect((await b.refresh()).plugins[0].name).toBe('recovered')
		expect((await a.read()).plugins[0].name).toBe('recovered')
	})

	it('uses durable official data during Redis failure and refuses uncoordinated cold fetches', async () => {
		const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(catalog('durable')))
		const service = new OfficialPluginCatalogService(dbA.getRepository(PluginMarketplaceSnapshot), sharedA)
		await service.read()
		jest.spyOn(sharedB, 'acquire').mockRejectedValue(new Error('Redis offline'))
		const restarted = new OfficialPluginCatalogService(dbB.getRepository(PluginMarketplaceSnapshot), sharedB)
		expect((await restarted.read()).plugins[0].name).toBe('durable')
		jest.mocked(getConfig).mockReturnValue({
			pluginMarketplaceOptions: {
				...DEFAULT_PLUGIN_MARKETPLACE_OPTIONS,
				url: 'https://different.example.test/index.json'
			}
		} as ReturnType<typeof getConfig>)
		await expect(restarted.read()).rejects.toThrow()
		expect(fetch).toHaveBeenCalledTimes(1)
	})

	it('does not let a delayed old claim invalidate the new lease owner', async () => {
		const repoA = dbA.getRepository(PluginMarketplaceSnapshot)
		const repoB = dbB.getRepository(PluginMarketplaceSnapshot)
		const delayed = deferred<void>()
		const resume = deferred<void>()
		const newFetch = deferred<Response>()
		const fetching = deferred<void>()
		const originalFind = repoA.findOneBy.bind(repoA)
		let reads = 0
		jest.spyOn(repoA, 'findOneBy').mockImplementation(async (where) => {
			const row = await originalFind(where)
			if (++reads === 2) {
				delayed.resolve()
				await resume.promise
			}
			return row
		})
		const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
			fetching.resolve()
			return newFetch.promise
		})
		const a = new OfficialPluginCatalogService(repoA, sharedA)
		const b = new OfficialPluginCatalogService(repoB, sharedB)
		const old = a.refresh()
		const rejected = expect(old).rejects.toThrow()
		await delayed.promise
		const key = createHash('sha256').update(getConfig().pluginMarketplaceOptions.url).digest('hex')
		await redisA.del(`${sharedA.key('official-catalog', key)}:lock`)
		const winner = b.refresh()
		await fetching.promise
		const claimed = await repoB.findOneByOrFail({ sourceKey: key })
		resume.resolve()
		await rejected
		expect((await repoB.findOneByOrFail({ sourceKey: key })).refreshToken).toBe(claimed.refreshToken)
		newFetch.resolve(Response.json(catalog('winner')))
		expect((await winner).plugins[0].name).toBe('winner')
		expect(fetch).toHaveBeenCalledTimes(1)
	})

	it('rejects late official publication after another owner has published', async () => {
		const oldFetch = deferred<Response>()
		const started = deferred<void>()
		jest.spyOn(globalThis, 'fetch')
			.mockImplementationOnce(() => {
				started.resolve()
				return oldFetch.promise
			})
			.mockResolvedValueOnce(Response.json(catalog('winner')))
		const a = new OfficialPluginCatalogService(dbA.getRepository(PluginMarketplaceSnapshot), sharedA)
		const b = new OfficialPluginCatalogService(dbB.getRepository(PluginMarketplaceSnapshot), sharedB)
		const old = a.refresh()
		const rejected = expect(old).rejects.toThrow()
		await started.promise
		const key = createHash('sha256').update(getConfig().pluginMarketplaceOptions.url).digest('hex')
		await redisA.del(`${sharedA.key('official-catalog', key)}:lock`)
		await b.refresh()
		oldFetch.resolve(Response.json(catalog('obsolete')))
		await rejected
		expect((await a.read()).plugins[0].name).toBe('winner')
	})

	it('invalidates official reads when the configured source changes or is disabled', async () => {
		const fetch = jest
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(Response.json(catalog('original')))
			.mockResolvedValueOnce(Response.json(catalog('replacement')))
		const service = new OfficialPluginCatalogService(dbA.getRepository(PluginMarketplaceSnapshot), sharedA)
		await service.read()
		jest.mocked(getConfig).mockReturnValue({
			pluginMarketplaceOptions: {
				...DEFAULT_PLUGIN_MARKETPLACE_OPTIONS,
				url: `https://example.test/${randomUUID()}`
			}
		} as ReturnType<typeof getConfig>)
		expect((await service.read()).plugins[0].name).toBe('replacement')
		jest.mocked(getConfig).mockReturnValue({
			pluginMarketplaceOptions: {
				...DEFAULT_PLUGIN_MARKETPLACE_OPTIONS,
				enabled: false
			}
		} as ReturnType<typeof getConfig>)
		await expect(service.read()).rejects.toThrow()
		expect(fetch).toHaveBeenCalledTimes(2)
	})

	it('retries a manual refresh after an already-published owner releases its lease', async () => {
		const releasing = deferred<void>()
		const resumeRelease = deferred<void>()
		const followerWaiting = deferred<void>()
		const releaseLock = RedisLockService.prototype.releaseLock
		jest.spyOn(RedisLockService.prototype, 'releaseLock').mockImplementationOnce(async function (...args) {
			releasing.resolve()
			await resumeRelease.promise
			return releaseLock.apply(this, args)
		})
		const acquire = sharedB.acquire.bind(sharedB)
		jest.spyOn(sharedB, 'acquire').mockImplementation(async (...args) => {
			const token = await acquire(...args)
			if (!token) followerWaiting.resolve()
			return token
		})
		const fetch = jest
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(Response.json(catalog('published')))
			.mockResolvedValueOnce(Response.json(catalog('manual-refresh')))
		const a = new OfficialPluginCatalogService(dbA.getRepository(PluginMarketplaceSnapshot), sharedA)
		const b = new OfficialPluginCatalogService(dbB.getRepository(PluginMarketplaceSnapshot), sharedB)
		const owner = a.refresh()
		await releasing.promise
		expect((await b.read()).plugins[0].name).toBe('published')
		const follower = b.refresh()
		const result = expect(follower).resolves.toMatchObject({ plugins: [{ name: 'manual-refresh' }] })
		try {
			await followerWaiting.promise
		} finally {
			resumeRelease.resolve()
		}
		await owner
		await result
		expect(fetch).toHaveBeenCalledTimes(2)
		expect((await a.read()).plugins[0].name).toBe('manual-refresh')
	}, 45_000)

	it.each(['success', 'failure'] as const)(
		'makes a concurrent manual refresh await the owner %s',
		async (outcome) => {
			const gate = deferred<Response>()
			const fetching = deferred<void>()
			const fetch = jest
				.spyOn(globalThis, 'fetch')
				.mockResolvedValueOnce(Response.json(catalog('old')))
				.mockImplementationOnce(() => {
					fetching.resolve()
					return gate.promise
				})
			const a = new OfficialPluginCatalogService(dbA.getRepository(PluginMarketplaceSnapshot), sharedA)
			const b = new OfficialPluginCatalogService(dbB.getRepository(PluginMarketplaceSnapshot), sharedB)
			await a.read()
			const owner = a.refresh()
			const ownerResult = owner.then(
				(value) => value,
				() => null
			)
			await fetching.promise
			let settled = false
			const follower = b.refresh().then(
				(value) => {
					settled = true
					return value
				},
				() => {
					settled = true
					return null
				}
			)
			await new Promise((resolve) => setTimeout(resolve, 150))
			expect(settled).toBe(false)
			if (outcome === 'success') gate.resolve(Response.json(catalog('new')))
			else gate.reject(new Error('timeout'))
			const [one, two] = await Promise.all([ownerResult, follower])
			if (outcome === 'success') {
				expect(one?.plugins[0].name).toBe('new')
				expect(two).toEqual(one)
			} else {
				expect(one).toBeNull()
				expect(two).toBeNull()
				expect((await b.read()).plugins[0].name).toBe('old')
			}
			expect(fetch).toHaveBeenCalledTimes(2)
		}
	)
})
