import 'reflect-metadata'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { createClient } from 'redis'
import { DataSource, EntitySchema } from 'typeorm'
import { RedisLockService } from '../../core/redis/redis-lock.service'
import { REDIS_CLIENT } from '../../core/redis/types'
import { PluginInstanceService } from '../plugin-instance.service'
import { LOADED_PLUGINS } from '../types'
import { PluginMarketplaceMetadata } from './plugin-marketplace-metadata'
import { PluginMarketplacePublicController } from './plugin-marketplace-public.controller'
import { PluginMarketplacePublicSnapshot } from './plugin-marketplace-public-snapshot.entity'
import { PluginMarketplacePublicSnapshots } from './plugin-marketplace-public-snapshots'
import { PluginMarketplaceRegistryItem } from './plugin-marketplace-registry-item.entity'
import { PluginMarketplaceSharedCache } from './plugin-marketplace-shared-cache'
import { PluginMarketplaceSource } from './plugin-marketplace-source.entity'
import { PluginMarketplaceService } from './plugin-marketplace.service'
import { BUILTIN_MARKETPLACE_URL, MARKETPLACE_CACHE_TTL_MS } from './plugin-marketplace.types'

const integration =
	process.env.MARKETPLACE_TEST_REDIS_URL && process.env.MARKETPLACE_TEST_POSTGRES_URL ? describe : describe.skip
const catalog = (name: string) => ({
	updatedAt: new Date(0).toISOString(),
	total: 1,
	plugins: [{ name, targetApps: ['xpert'] }]
})
const digest = (url: string) =>
	createHash('sha256')
		.update(JSON.stringify(['public-catalog', url]))
		.digest('hex')
const migration = '20261218010000-public-catalog-snapshot.sql'

integration('public marketplace HTTP snapshot recovery', () => {
	const schema = 'public_catalog_' + randomUUID().replace(/-/g, '')
	const client = () =>
		createClient({ url: process.env.MARKETPLACE_TEST_REDIS_URL, socket: { reconnectStrategy: false } })
	const redis = client()
	const peer = client()
	const sourceSchema = new EntitySchema<PluginMarketplaceSource>({
		name: 'TenantSourceFixture',
		tableName: 'plugin_marketplace_source',
		columns: {
			id: { type: 'uuid', primary: true },
			tenantId: { type: 'uuid' },
			url: { type: 'text' },
			lastCatalog: { type: 'jsonb' }
		}
	})
	const options = {
		type: 'postgres' as const,
		url: process.env.MARKETPLACE_TEST_POSTGRES_URL,
		schema,
		extra: { options: '-c search_path=' + schema, application_name: schema },
		installExtensions: false
	}
	const db = new DataSource({ ...options, entities: [PluginMarketplacePublicSnapshot, sourceSchema] })
	const other = new DataSource({ ...options, entities: [PluginMarketplacePublicSnapshot] })
	const rows = db.getRepository(PluginMarketplacePublicSnapshot)
	const sources = db.getRepository(sourceSchema)
	let app: INestApplication
	let service: PluginMarketplaceService
	let shared: PluginMarketplaceSharedCache
	let endpoint: string
	let url: string
	let key: string
	let upstream: jest.SpyInstance
	let warn: jest.SpyInstance

	beforeAll(async () => {
		await Promise.all([redis.connect(), peer.connect(), db.initialize(), other.initialize()])
		await db.query(`CREATE SCHEMA "${schema}"`)
		await db.query(await readFile(join(__dirname, 'migrations', migration), 'utf8'))
		expect((await other.driver.createSchemaBuilder().log()).upQueries).toEqual([])
		await db.synchronize()
	}, 30_000)

	beforeEach(async () => {
		const module = await Test.createTestingModule({
			controllers: [PluginMarketplacePublicController],
			providers: [
				PluginMarketplaceService,
				PluginMarketplaceSharedCache,
				RedisLockService,
				{ provide: REDIS_CLIENT, useValue: redis },
				{ provide: getRepositoryToken(PluginMarketplaceSource), useValue: sources },
				{ provide: getRepositoryToken(PluginMarketplacePublicSnapshot), useValue: rows },
				{ provide: getRepositoryToken(PluginMarketplaceRegistryItem), useValue: {} },
				{ provide: LOADED_PLUGINS, useValue: [] },
				{ provide: PluginInstanceService, useValue: {} }
			]
		}).compile()
		app = module.createNestApplication()
		app.setGlobalPrefix('api')
		await app.listen(0, 'localhost')
		endpoint = (await app.getUrl()) + '/api/plugin/marketplace/public'
		service = app.get(PluginMarketplaceService)
		shared = app.get(PluginMarketplaceSharedCache)
		// Isolate the real Redis keys without modifying process-wide configuration.
		url = BUILTIN_MARKETPLACE_URL + '?source=' + randomUUID()
		service['publicBuiltinSource'].url = url
		key = shared.key('public-catalog', url)
		upstream = jest.spyOn(service['packages'], 'fetchJson').mockRejectedValue(new Error('offline'))
		warn = jest.spyOn(service['metadata'].logger, 'warn').mockImplementation(() => undefined)
	})

	afterEach(async () => {
		jest.restoreAllMocks()
		await app?.close()
		if (!redis.isOpen) await redis.connect()
		await peer.del([key + ':data', key + ':failure', key + ':lock'])
	})
	afterAll(async () => {
		if (other.isInitialized) await other.destroy()
		if (db.isInitialized) {
			await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
			await db.destroy()
		}
		if (redis.isOpen) await redis.disconnect()
		if (peer.isOpen) await peer.disconnect()
	})

	function seed(fetchedAt = new Date(), name = 'persisted') {
		return rows.insert({ sourceKey: digest(url), catalog: catalog(name), fetchedAt })
	}
	const snapshot = () => rows.findOneByOrFail({ sourceKey: digest(url) })
	const stale = () => new Date(Date.now() - MARKETPLACE_CACHE_TTL_MS - 1)
	const data = async () => JSON.parse(await peer.get(key + ':data'))
	async function expectPublic(name: string, query = '') {
		const response = await fetch(endpoint + query)
		expect(response.status).toBe(200)
		expect(await response.json()).toMatchObject({
			total: 1,
			items: [{ name, installed: false }],
			sources: [],
			errors: []
		})
	}
	function completion() {
		return new Promise<void>((resolve) => {
			const release = shared.withLease.bind(shared)
			jest.spyOn(shared, 'withLease').mockImplementationOnce((...args) => release(...args).finally(resolve))
		})
	}

	// Keep the failure key in place until the background reader has actually observed it.
	async function duringBackoff(request: () => Promise<void>) {
		const get = shared.get.bind(shared)
		const spy = jest.spyOn(shared, 'get')
		const checked = new Promise<void>((resolve) => {
			spy.mockImplementation(async (name) => {
				const result = await get(name)
				if (name === key + ':failure' && result) resolve()
				return result
			})
		})
		try {
			await request()
			await checked
		} finally {
			spy.mockRestore()
		}
	}

	async function lockTable(mode: 'SHARE' | 'ACCESS EXCLUSIVE') {
		const runner = other.createQueryRunner()
		await runner.startTransaction()
		await runner.query(`LOCK TABLE plugin_marketplace_public_snapshot IN ${mode} MODE`)
		return runner
	}

	async function waitForInsert() {
		for (let attempt = 0; attempt < 80; attempt++) {
			const locks = await other.query(`SELECT 1 FROM pg_locks
				WHERE relation = 'plugin_marketplace_public_snapshot'::regclass
				AND mode = 'RowExclusiveLock' AND NOT granted`)
			if (locks.length) return
			await wait(10)
		}
		throw new Error('Expected a pending snapshot insert')
	}

	it.each(['AuditCase', 'Audit-Case'])('applies and verifies quoted schema %s twice', async (prefix) => {
		const name = prefix + '_' + randomUUID().replace(/-/g, '')
		const sql = await readFile(join(__dirname, 'migrations', migration), 'utf8')
		const check = await readFile(join(__dirname, 'migrations/checks', migration), 'utf8')
		const runner = other.createQueryRunner()
		await runner.startTransaction()
		try {
			await runner.query(`CREATE SCHEMA "${name}"`)
			await runner.query(`SET LOCAL search_path TO "${name}"`)
			for (let pass = 0; pass < 2; pass++) {
				await runner.query(sql)
				expect(await runner.query(check)).toEqual([])
			}
		} finally {
			await runner.rollbackTransaction()
			await runner.release()
		}
	})

	it('matches migration SQL and TypeORM exactly, including a repeated SQL replay', async () => {
		const sql = await readFile(join(__dirname, 'migrations', migration), 'utf8')
		const check = await readFile(join(__dirname, 'migrations/checks', migration), 'utf8')
		for (let pass = 0; pass < 2; pass++) {
			await other.query(sql)
			expect(await other.query(check)).toEqual([])
			const diff = await other.driver.createSchemaBuilder().log()
			expect(diff.upQueries).toEqual([])
			expect(diff.downQueries).toEqual([])
			await other.synchronize()
		}
	})

	it('restores fresh data with its original deadline, then skips all SQL on a hot read', async () => {
		const fetchedAt = new Date()
		await seed(fetchedAt)
		const query = jest.spyOn(db.logger, 'logQuery')
		await expectPublic('persisted')
		expect(query.mock.calls.filter(([sql]) => sql.startsWith('SELECT'))).toHaveLength(1)
		expect(await peer.pTTL(key + ':data')).toBe(-1)
		expect((await data()).freshUntil).toBe(fetchedAt.getTime() + MARKETPLACE_CACHE_TTL_MS)
		query.mockClear()
		await expectPublic('persisted')
		expect(query).not.toHaveBeenCalled()
		expect(upstream).not.toHaveBeenCalled()
	})

	it('returns stale data before upstream settles, then backs off without erasing either copy', async () => {
		const fetchedAt = stale()
		await seed(fetchedAt)
		let reject: (error: Error) => void
		const started = new Promise<void>((resolve) => {
			upstream.mockImplementationOnce(
				() =>
					new Promise<never>((_, fail) => {
						reject = fail
						resolve()
					})
			)
		})
		const finished = completion()
		await expectPublic('persisted')
		await started
		expect(await peer.pTTL(key + ':data')).toBe(-1)
		expect((await data()).freshUntil).toBe(fetchedAt.getTime() + MARKETPLACE_CACHE_TTL_MS)
		reject(new Error('timeout'))
		await finished
		expect(upstream).toHaveBeenCalledTimes(1)
		expect(await peer.pTTL(key + ':failure')).toBeGreaterThan(0)
		expect(await peer.pTTL(key + ':failure')).toBeLessThanOrEqual(60_000)
		expect((await snapshot()).fetchedAt).toEqual(fetchedAt)
		expect((await data()).value).toMatchObject(catalog('persisted'))
	})

	it('writes only public fields, then recovers the full catalog after Redis data loss', async () => {
		upstream.mockResolvedValueOnce({
			plugins: [
				{ name: 'live', targetApps: ['xpert'], tenantId: 'private', installed: true, secret: 'private' },
				{ name: 'second', targetApps: ['another'] }
			]
		})
		await expectPublic('live', '?targetApp=xpert')
		const stored = await snapshot()
		expect(stored.catalog).toMatchObject({ total: 2, plugins: [{ name: 'live' }, { name: 'second' }] })
		expect(JSON.stringify(stored.catalog)).not.toMatch(/private|sourceId|sourceName|installed|marketplacePlugin/)
		expect((await data()).value).toEqual(stored.catalog)
		expect(await peer.pTTL(key + ':data')).toBe(-1)
		if (process.env.MARKETPLACE_TEST_ALLOW_FLUSHDB === '1') await peer.flushDb()
		else await peer.del(key + ':data')
		expect(await peer.get(key + ':data')).toBeNull()
		await expectPublic('second', '?targetApp=another')
		expect((await data()).value).toEqual(stored.catalog)
		expect(await peer.pTTL(key + ':data')).toBe(-1)
		expect(upstream).toHaveBeenCalledTimes(1)
	})

	it('serves a persisted snapshot over a disconnected Redis client', async () => {
		await seed(stale())
		await redis.disconnect()
		await expectPublic('persisted')
		expect(upstream).not.toHaveBeenCalled()
	})

	it('serves a warm local result during a Redis outage without waiting for a locked table', async () => {
		upstream.mockResolvedValueOnce(catalog('warm'))
		await expectPublic('warm')
		await redis.disconnect()
		const runner = await lockTable('ACCESS EXCLUSIVE')
		const query = jest.spyOn(db.logger, 'logQuery')
		try {
			await expectPublic('warm')
			expect(query).not.toHaveBeenCalled()
			expect(upstream).toHaveBeenCalledTimes(1)
		} finally {
			await runner.rollbackTransaction()
			await runner.release()
		}
	})

	it('remembers a disconnected database hit with its original age and serves it through a second outage', async () => {
		await seed(stale())
		await redis.disconnect()
		await expectPublic('persisted')
		await db.query('ALTER TABLE plugin_marketplace_public_snapshot RENAME TO temporarily_missing')
		try {
			const failed = new Promise<void>((resolve) => warn.mockImplementationOnce(() => resolve()))
			await expectPublic('persisted')
			// The stale value triggers an asynchronous recheck, never an upstream call.
			await failed
			expect(warn).toHaveBeenCalledWith({ event: 'public_marketplace_snapshot_read_failed' })
			expect(upstream).not.toHaveBeenCalled()
		} finally {
			await db.query('ALTER TABLE temporarily_missing RENAME TO plugin_marketplace_public_snapshot')
		}
	})

	it('adopts a newer database value after serving a stale local value offline', async () => {
		await seed(stale())
		await redis.disconnect()
		await expectPublic('persisted')
		await rows.update({ sourceKey: digest(url) }, { catalog: catalog('newer'), fetchedAt: new Date() })
		const read = PluginMarketplacePublicSnapshots.prototype.read
		const checked = new Promise<void>((resolve) => {
			jest.spyOn(PluginMarketplacePublicSnapshots.prototype, 'read').mockImplementationOnce(async function (url) {
				return read.call(this, url).finally(resolve)
			})
		})
		await expectPublic('persisted')
		await checked
		await expectPublic('newer')
		expect(upstream).not.toHaveBeenCalled()
	})

	it('cancels blocked reads and writes, releases the transaction and keeps the live Redis result', async () => {
		const runner = await lockTable('ACCESS EXCLUSIVE')
		upstream.mockResolvedValueOnce(catalog('live'))
		try {
			await expectPublic('live')
			expect((await data()).value).toMatchObject(catalog('live'))
			expect(warn.mock.calls).toEqual([
				[{ event: 'public_marketplace_snapshot_read_failed' }],
				[{ event: 'public_marketplace_snapshot_write_failed' }]
			])
			expect(
				await runner.query(
					`SELECT pid FROM pg_stat_activity WHERE application_name = $1
				AND pid <> pg_backend_pid() AND xact_start IS NOT NULL`,
					[schema]
				)
			).toEqual([])
		} finally {
			await runner.rollbackTransaction()
			await runner.release()
		}
		expect(await rows.findOneBy({ sourceKey: digest(url) })).toBeNull()
		await expectPublic('live')
		expect(upstream).toHaveBeenCalledTimes(1)
	})

	it('discards timed-out pool waiters without late SQL or a leaked connection', async () => {
		const single = new DataSource({ ...options, poolSize: 1, entities: [PluginMarketplacePublicSnapshot] })
		await single.initialize()
		const runner = single.createQueryRunner()
		try {
			const snapshots = new PluginMarketplacePublicSnapshots(
				single.getRepository(PluginMarketplacePublicSnapshot),
				service['metadata']
			)
			await runner.connect()
			const query = jest.spyOn(single.logger, 'logQuery')
			const [miss] = await Promise.all([snapshots.read(url), snapshots.write(url, catalog('late'), new Date())])
			expect(miss).toBeUndefined()
			expect(warn).toHaveBeenCalledWith({ event: 'public_marketplace_snapshot_read_failed' })
			expect(warn).toHaveBeenCalledWith({ event: 'public_marketplace_snapshot_write_failed' })
			await runner.release()
			await single.query('SELECT 1')
			expect(query.mock.calls.some(([sql]) => sql.includes('plugin_marketplace_public_snapshot'))).toBe(false)
			expect(await rows.findOneBy({ sourceKey: digest(url) })).toBeNull()
		} finally {
			if (!runner.isReleased) await runner.release()
			await single.destroy()
		}
	})

	it('coalesces a true cold start locally during a Redis outage and persists the success', async () => {
		await redis.disconnect()
		upstream.mockResolvedValue(catalog('live'))
		await Promise.all([expectPublic('live'), expectPublic('live')])
		expect(upstream).toHaveBeenCalledTimes(1)
		expect((await snapshot()).catalog).toMatchObject(catalog('live'))
	})

	it('backs off a failed offline cold start without returning an empty catalog', async () => {
		await redis.disconnect()
		upstream.mockResolvedValue({ plugins: [] })
		expect((await fetch(endpoint)).status).toBe(503)
		expect((await fetch(endpoint)).status).toBe(503)
		expect(upstream).toHaveBeenCalledTimes(1)
		expect(await rows.findOneBy({ sourceKey: digest(url) })).toBeNull()
	})

	it('repairs an unusable Redis envelope from PostgreSQL without renewing its freshness', async () => {
		const fetchedAt = new Date()
		await seed(fetchedAt)
		await peer.set(
			key + ':data',
			JSON.stringify({
				value: { plugins: [] },
				version: 'empty',
				freshUntil: Date.now() + MARKETPLACE_CACHE_TTL_MS,
				expiresAt: Date.now() + MARKETPLACE_CACHE_TTL_MS
			})
		)
		await expectPublic('persisted')
		expect((await data()).value).toMatchObject(catalog('persisted'))
		expect(await peer.pTTL(key + ':data')).toBe(-1)
		expect(upstream).not.toHaveBeenCalled()
	})

	it('rejects a malformed stored catalog and fetches a valid replacement', async () => {
		await rows.insert({ sourceKey: digest(url), catalog: { plugins: [{ name: 'ok' }, null] }, fetchedAt: stale() })
		upstream.mockResolvedValueOnce(catalog('live'))
		await expectPublic('live')
		expect((await snapshot()).catalog).toMatchObject(catalog('live'))
		expect(upstream).toHaveBeenCalledTimes(1)
	})

	it.each([
		{ plugins: [{ name: 'ok' }, null] },
		{ items: [{ name: 'ok' }, { name: '  ' }] },
		{ marketplace: { plugins: [{ name: 'ok' }, { name: 'bad', targetApps: 'xpert' }] } }
	])('serves a cold subset only to the caller for %j', async (payload) => {
		upstream.mockResolvedValueOnce(payload).mockResolvedValueOnce(catalog('complete'))
		await expectPublic('ok')
		expect(warn.mock.calls).toEqual([[{ event: 'public_marketplace_partial_response' }]])
		expect(await peer.get(key + ':data')).toBeNull()
		expect(await rows.findOneBy({ sourceKey: digest(url) })).toBeNull()
		await expectPublic('complete')
		expect(upstream).toHaveBeenCalledTimes(2)
	})

	it('does not cache a cold subset locally or in PostgreSQL during a Redis outage', async () => {
		await redis.disconnect()
		upstream.mockResolvedValueOnce([{ name: 'ok' }, null]).mockResolvedValueOnce(catalog('complete'))
		await expectPublic('ok')
		expect(await rows.findOneBy({ sourceKey: digest(url) })).toBeNull()
		await expectPublic('complete')
		expect(upstream).toHaveBeenCalledTimes(2)
	})

	it.each([
		{ total: 1, items: [{ name: 'one' }] },
		{ marketplace: { total: 1, plugins: [{ name: 'one' }] } },
		{ xpertPlugin: { marketplace: { plugins: [{ name: 'one' }] } } },
		{ marketplace: { name: 'one' } },
		{ marketplace: { name: 'one', total: 1 } },
		{ xpertPlugin: { total: 1, marketplace: { name: 'one' } } },
		{ xpertAiPlugin: { marketplace: { total: 1, name: 'one' } } },
		{ xpertPlugin: { name: 'index', total: 1, plugins: [{ name: 'one' }] } },
		{ plugin: { name: 'one' } },
		{ meta: { name: 'one', total: 1 } },
		{ xpertPlugin: { meta: { name: 'one', total: 1 } } },
		{ xpertAiPlugin: { meta: { name: 'one' } } },
		{ plugin: { name: 'index', total: 1, plugins: [{ name: 'one' }] } },
		{ plugins: [{ name: 'one', meta: { total: 2, items: null } }] },
		{ plugin: { name: 'one', meta: { total: 2, items: null } } },
		{ items: [{ name: 'one' }], marketplace: { total: 1, plugins: [{ name: 'one' }] } }
	])('stores a complete wrapped catalog for %j', async (payload) => {
		upstream.mockResolvedValueOnce(payload)
		await expectPublic('one')
		expect((await snapshot()).catalog).toMatchObject({ total: 1, plugins: [{ name: 'one' }] })
		expect((await data()).value).toEqual((await snapshot()).catalog)
	})

	it('keeps tolerant single-plugin fallback and array precedence for management catalogs', () => {
		const normalize = (payload: unknown) =>
			service['metadata']
				.normalizeCatalog(payload, service['publicBuiltinSource'])
				.plugins.map((item) => item.name)
		expect(normalize({ marketplace: { name: 'one', total: 2 } })).toEqual(['one'])
		expect(normalize({ plugin: { name: 'one', plugins: null, total: 2 } })).toEqual(['one'])
		expect(normalize({ xpertAiPlugin: { meta: { name: 'one', total: -1 } } })).toEqual(['one'])
		expect(normalize({ plugins: [{ name: 'one' }], items: [{ name: 'two' }] })).toEqual(['one'])
		expect(normalize({ plugins: null, items: [{ name: 'two' }] })).toEqual(['two'])
	})

	it.each([
		{ total: 2, plugins: [{ name: 'one' }] },
		{ total: 0, items: [{ name: 'one' }] },
		{ marketplace: { total: 2, plugins: [{ name: 'one' }] } },
		{ total: 2, marketplace: { total: 1, plugins: [{ name: 'one' }] } },
		{ xpertAiPlugin: { marketplace: { total: 2, plugins: [{ name: 'one' }] } } },
		{ total: '1', plugins: [{ name: 'one' }] },
		{ total: null, plugins: [{ name: 'one' }] },
		{ total: -1, plugins: [{ name: 'one' }] },
		{ total: 1.5, plugins: [{ name: 'one' }] },
		{ total: 2, plugins: [{ name: 'one' }, null] },
		{ total: 1, plugins: [{ name: 'one' }, null] }
	])('rejects a contradictory total even on a cold start for %j', async (payload) => {
		upstream.mockResolvedValueOnce(payload)
		expect((await fetch(endpoint)).status).toBe(503)
		expect(await peer.get(key + ':data')).toBeNull()
		expect(await rows.findOneBy({ sourceKey: digest(url) })).toBeNull()
		expect(await peer.pTTL(key + ':failure')).toBeGreaterThan(0)
	})

	it.each([
		{ total: 2, plugins: [{ name: 'one' }] },
		{ marketplace: { name: 'one', total: 2 } },
		{ xpertPlugin: { total: '1', marketplace: { name: 'one' } } },
		{ xpertAiPlugin: { marketplace: { total: -1, name: 'one' } } },
		{ xpertPlugin: { name: 'index', total: 2, plugins: [{ name: 'one' }] } },
		{ items: [{ name: 'one' }], marketplace: { total: 2, plugins: [{ name: 'one' }] } },
		{ marketplace: { total: 2, plugins: [{ name: 'one' }] } },
		{ plugin: { name: 'one', total: 2 } },
		{ meta: { name: 'one', total: 2 } },
		{ xpertPlugin: { meta: { name: 'one', total: '1' } } },
		{ xpertAiPlugin: { meta: { name: 'one', total: -1 } } },
		{ items: [{ name: 'one' }], meta: { name: 'index', total: 2, plugins: [{ name: 'one' }, { name: 'two' }] } },
		{ plugin: { name: 'index', total: 2, plugins: [{ name: 'one' }] } },
		{ plugin: { name: 'one', plugins: null } },
		{ items: [{ name: 'one' }], plugin: { name: 'index', items: [{ name: 'two' }] } },
		{ plugins: [{ name: 'one' }], items: [{ name: 'two' }] },
		{ plugins: [{ name: 'one' }], marketplace: { items: null } },
		{ xpertPlugin: { name: 'one' }, xpertAiPlugin: { total: 2 } },
		{ xpertPlugin: { plugins: [{ name: 'one' }] }, xpertAiPlugin: { marketplace: { items: [{ name: 'two' }] } } }
	])('preserves a complete two-plugin snapshot across refresh and recovery for %j', async (payload) => {
		const complete = { total: 2, plugins: [{ name: 'one' }, { name: 'two' }] }
		await rows.insert({ sourceKey: digest(url), catalog: complete, fetchedAt: stale() })
		upstream.mockResolvedValueOnce(payload)
		const finished = completion()
		const read = async () => {
			const response = await fetch(endpoint)
			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({ total: 2, items: complete.plugins })
		}
		await read()
		await finished
		expect(await peer.pTTL(key + ':failure')).toBeGreaterThan(0)
		await duringBackoff(read)
		expect((await data()).value).toMatchObject(complete)
		expect(await peer.del(key + ':data')).toBe(1)
		await duringBackoff(read)
		expect((await snapshot()).catalog).toEqual(complete)
		expect((await data()).value).toMatchObject(complete)
		expect(await peer.pTTL(key + ':failure')).toBeGreaterThan(0)
		expect(upstream).toHaveBeenCalledTimes(1)
	})

	it('keeps public contributions and shortcuts identical through JSONB for every target selection', async () => {
		const target = (name: string, access: string, prompt: string) => ({
			marketplace: {
				contents: [
					{ type: 'tool', name },
					{ type: 'tool', name: 'shared', operations: [{ name: 'go', access }] }
				],
				trialShortcuts: [{ prompt }]
			}
		})
		upstream.mockResolvedValueOnce({
			plugins: [
				{
					name: '@xpert-ai/plugin-cut',
					targetAppMeta: {
						'data-xpert': target('cut', 'read', 'D'),
						xpert: target('cut-agent-skill', 'write', 'X')
					}
				}
			]
		})
		const read = async (query: string) => {
			const response = await fetch(endpoint + query)
			expect(response.status).toBe(200)
			return response.json()
		}
		const queries = ['', '?targetApp=xpert', '?targetApp=data-xpert']
		const before = await Promise.all(queries.map(read))
		expect(before[0]).toMatchObject({
			items: [
				{
					contributions: [
						{ name: 'cut' },
						{ name: 'shared', operations: [{ access: 'write' }] },
						{ name: 'cut-agent-skill' }
					],
					trialShortcuts: [{ prompt: 'D' }, { prompt: 'X' }]
				}
			]
		})
		await peer.del(key + ':data')
		expect(await Promise.all(queries.map(read))).toEqual(before)
		expect(upstream).toHaveBeenCalledTimes(1)
	})

	it('preserves backoff during recovery and never blocks a stale response on a failure marker', async () => {
		await seed(stale())
		await peer.set(key + ':failure', '1', { PX: 60_000 })
		await duringBackoff(() => expectPublic('persisted'))
		const query = jest.spyOn(db.logger, 'logQuery')
		await duringBackoff(() => expectPublic('persisted'))
		expect(await peer.pTTL(key + ':failure')).toBeGreaterThan(0)
		expect(await peer.pTTL(key + ':data')).toBe(-1)
		expect(query).not.toHaveBeenCalled()
		expect(upstream).not.toHaveBeenCalled()
	})

	it('does not serve another URL or read or mutate the same URL in the tenant table', async () => {
		await seed()
		const changed = url + '&revision=2'
		service['publicBuiltinSource'].url = changed
		key = shared.key('public-catalog', changed)
		const id = randomUUID()
		await sources.save(
			sources.create({ id, tenantId: randomUUID(), url: changed, lastCatalog: catalog('tenant-only') })
		)
		const query = jest.spyOn(db.logger, 'logQuery')
		expect((await fetch(endpoint)).status).toBe(503)
		expect((await fetch(endpoint)).status).toBe(503)
		expect(upstream).toHaveBeenCalledTimes(1)
		expect(upstream).toHaveBeenCalledWith(changed)
		expect(query.mock.calls.map(([sql]) => sql).join(' ')).toContain('plugin_marketplace_public_snapshot')
		expect(query.mock.calls.map(([sql]) => sql).join(' ')).not.toContain('plugin_marketplace_source')
		expect((await sources.findOneByOrFail({ id })).lastCatalog).toEqual(catalog('tenant-only'))
		expect(await peer.get(key + ':data')).toBeNull()
	})

	it.each([
		{ plugins: [] },
		{ plugins: 'invalid', name: 'unexpected' },
		{ plugins: [{ name: 'partial' }, { name: '  ' }] },
		{ plugins: [{ name: 'partial' }, null] },
		{ plugins: [{ name: 'partial', targetApps: 'xpert' }] },
		{
			plugins: [
				{ name: 'partial', targetAppMeta: { xpert: { marketplace: { contents: [{ operations: [null] }] } } } }
			]
		}
	])('rejects empty or malformed refresh %j without replacing either snapshot', async (payload) => {
		await seed(stale())
		const before = await snapshot()
		const finished = completion()
		upstream.mockResolvedValueOnce(payload)
		await expectPublic('persisted')
		await finished
		expect(await snapshot()).toEqual(before)
		expect((await data()).value).toMatchObject(catalog('persisted'))
		expect(await peer.pTTL(key + ':failure')).toBeGreaterThan(0)
	})

	it('updates both copies after a successful background refresh', async () => {
		await seed(stale())
		const finished = completion()
		upstream.mockResolvedValueOnce(catalog('renewed'))
		await expectPublic('persisted')
		await finished
		await expectPublic('renewed')
		expect((await snapshot()).catalog).toMatchObject(catalog('renewed'))
		expect(await peer.pTTL(key + ':data')).toBe(-1)
		expect(upstream).toHaveBeenCalledTimes(1)
	})

	it('rejects a public refresh that lost its lease while fetching upstream', async () => {
		await seed(stale())
		const before = await snapshot()
		const finished = completion()
		upstream.mockImplementationOnce(async () => {
			await peer.set(key + ':lock', 'successor', { PX: 30_000 })
			return catalog('obsolete')
		})
		await expectPublic('persisted')
		await finished
		expect(await snapshot()).toEqual(before)
		expect((await data()).value).toMatchObject(catalog('persisted'))
		expect(await peer.get(key + ':lock')).toBe('successor')
		expect(await peer.get(key + ':failure')).toBeNull()
	})

	it('never starts persistence when the Lua publisher rejects a replaced owner', async () => {
		const publish = shared.publish.bind(shared)
		jest.spyOn(shared, 'publish').mockImplementationOnce(async (...args) => {
			await peer.set(key + ':lock', 'successor', { PX: 30_000 })
			await publish(...args)
		})
		upstream.mockResolvedValueOnce(catalog('obsolete'))
		const query = jest.spyOn(db.logger, 'logQuery')
		expect((await fetch(endpoint)).status).toBe(503)
		expect(query.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(false)
		expect(await peer.get(key + ':data')).toBeNull()
		expect(await rows.findOneBy({ sourceKey: digest(url) })).toBeNull()
		expect(await peer.get(key + ':lock')).toBe('successor')
	})

	it('rolls back a blocked insert after lease transfer and cannot recover it on the next miss', async () => {
		const runner = await lockTable('SHARE')
		upstream.mockResolvedValueOnce(catalog('published'))
		const request = fetch(endpoint)
		try {
			await waitForInsert()
			expect((await data()).value).toMatchObject(catalog('published'))
			await peer.set(key + ':lock', 'successor', { PX: 30_000 })
		} finally {
			await runner.rollbackTransaction()
			await runner.release()
		}
		expect((await request).status).toBe(200)
		expect(await rows.findOneBy({ sourceKey: digest(url) })).toBeNull()
		expect(await peer.get(key + ':lock')).toBe('successor')
		await peer.del(key + ':data')
		await peer.set(key + ':failure', '1', { PX: 60_000 })
		expect((await fetch(endpoint)).status).toBe(503)
		expect(await peer.get(key + ':data')).toBeNull()
		expect(upstream).toHaveBeenCalledTimes(1)
	})

	it.each([0, 1])('preserves a successor committed %i ms later before a blocked writer resumes', async (delta) => {
		const now = Date.now()
		jest.spyOn(Date, 'now').mockReturnValue(now)
		const runner = await lockTable('SHARE')
		upstream.mockResolvedValueOnce(catalog('first'))
		const request = fetch(endpoint)
		try {
			await waitForInsert()
			expect((await data()).value).toMatchObject(catalog('first'))
			await peer.set(key + ':lock', 'successor', { PX: 30_000 })
			const winner = { ...(await data()), value: catalog('second'), version: 'successor' }
			await shared.publish(key, 'successor', JSON.stringify(winner), null)
			// The blocker owns the SHARE lock, so its own INSERT can commit before the waiting writer.
			await runner.manager.insert(PluginMarketplacePublicSnapshot, {
				sourceKey: digest(url),
				catalog: winner.value,
				fetchedAt: new Date(now + delta)
			})
			await runner.commitTransaction()
		} finally {
			if (runner.isTransactionActive) await runner.rollbackTransaction()
			await runner.release()
		}
		expect((await request).status).toBe(200)
		expect((await data()).value).toEqual(catalog('second'))
		expect((await snapshot()).catalog).toEqual(catalog('second'))
		await peer.del(key + ':data')
		await expectPublic('second')
		expect(upstream).toHaveBeenCalledTimes(1)
	})

	it('permits an equal timestamp for a sequential owner but not an uncoordinated writer', async () => {
		const now = Date.now()
		jest.spyOn(Date, 'now').mockReturnValue(now)
		await seed(new Date(now))
		const snapshots = new PluginMarketplacePublicSnapshots(rows, new PluginMarketplaceMetadata([]))
		await snapshots.write(url, catalog('offline'), new Date(now))
		expect((await snapshot()).catalog).toMatchObject(catalog('persisted'))
		const token = await shared.acquire(key, 30_000)
		await shared.withLease(key, token, 30_000, async (lease) => {
			await shared.publish(
				key,
				token,
				JSON.stringify({
					value: catalog('next'),
					version: token,
					freshUntil: now + MARKETPLACE_CACHE_TTL_MS,
					expiresAt: now + MARKETPLACE_CACHE_TTL_MS
				}),
				null
			)
			await snapshots.write(url, catalog('next'), new Date(now), lease)
		})
		expect((await snapshot()).catalog).toMatchObject(catalog('next'))
	})

	it('keeps the newer PostgreSQL row across concurrent and late writes', async () => {
		const metadata = new PluginMarketplaceMetadata([])
		const one = new PluginMarketplacePublicSnapshots(rows, metadata)
		const two = new PluginMarketplacePublicSnapshots(other.getRepository(PluginMarketplacePublicSnapshot), metadata)
		const newer = new Date()
		const older = stale()
		await Promise.all([one.write(url, catalog('new'), newer), two.write(url, catalog('old'), older)])
		expect(await two.write(url, catalog('late'), older)).toMatchObject(catalog('new'))
		expect(await snapshot()).toMatchObject({ catalog: catalog('new'), fetchedAt: newer })
	})

	it('does not clobber a concurrent Redis publication between database read and backfill', async () => {
		await seed(stale())
		const winner = JSON.stringify({
			value: catalog('winner'),
			version: 'winner',
			freshUntil: Date.now() + MARKETPLACE_CACHE_TTL_MS,
			expiresAt: Date.now() + MARKETPLACE_CACHE_TTL_MS
		})
		const restore = shared.restore.bind(shared)
		jest.spyOn(shared, 'restore').mockImplementationOnce(async (...args) => {
			await peer.set(key + ':data', winner)
			return restore(...args)
		})
		await expectPublic('winner')
		expect(await peer.get(key + ':data')).toBe(winner)
		expect(await peer.pTTL(key + ':data')).toBe(-1)
		expect(upstream).not.toHaveBeenCalled()
	})

	it('still serves the database result when Redis rejects the backfill', async () => {
		await seed()
		jest.spyOn(shared, 'restore').mockRejectedValueOnce(new Error('offline'))
		await expectPublic('persisted')
		expect(upstream).not.toHaveBeenCalled()
	})

	it('publishes a live result to Redis after a transient PostgreSQL write failure', async () => {
		await db.query(
			'ALTER TABLE plugin_marketplace_public_snapshot ADD CONSTRAINT reject_write CHECK (false) NOT VALID'
		)
		try {
			upstream.mockResolvedValueOnce(catalog('live'))
			await expectPublic('live')
			expect((await data()).value).toMatchObject(catalog('live'))
			expect(await peer.pTTL(key + ':data')).toBe(-1)
			expect(warn.mock.calls).toEqual([[{ event: 'public_marketplace_snapshot_write_failed' }]])
		} finally {
			await db.query('ALTER TABLE plugin_marketplace_public_snapshot DROP CONSTRAINT reject_write')
		}
	})

	it('falls through a missing table on a rolling upgrade, then serves Redis alone', async () => {
		await db.query('ALTER TABLE plugin_marketplace_public_snapshot RENAME TO pending_migration')
		try {
			upstream.mockResolvedValueOnce(catalog('live'))
			await expectPublic('live')
			await expectPublic('live')
			expect(warn.mock.calls).toEqual([
				[{ event: 'public_marketplace_snapshot_read_failed' }],
				[{ event: 'public_marketplace_snapshot_write_failed' }]
			])
			expect(upstream).toHaveBeenCalledTimes(1)
		} finally {
			await db.query('ALTER TABLE pending_migration RENAME TO plugin_marketplace_public_snapshot')
		}
	})
})
