import { createClient } from 'redis'
import { PluginRuntimeGenerationStore } from './plugin-runtime-generation.store'
import type { RuntimeRestartRedisClient } from './runtime-restart.types'
import { FakeRedis, createNode } from './runtime-restart.test-fixture'
import { evaluateRuntimeRequirements } from './plugin-runtime-requirements'

const old = { scopeKey: 'org-1', pluginName: '@test/plugin', version: '0.5.5', state: 'loaded' as const }
const current = { ...old, version: '0.6.1', runtimeRevision: 'revision-2' }
const change = (requirements = [current]) => ({ generation: 0, source: 'interactive' as const, requirements })

// The optional URL must point to a disposable Redis database; this suite clears it between cases.
const redisUrl = process.env.RUNTIME_RESTART_TEST_REDIS_URL
describe.each(redisUrl ? ['fake', 'redis'] : ['fake'])('Plugin restart freshness (%s)', (backend) => {
	let ttl: (key: string) => Promise<number>
	let store: PluginRuntimeGenerationStore
	let redis: RuntimeRestartRedisClient
	let client: ReturnType<typeof createClient>
	beforeAll(async () => {
		if (backend === 'redis') {
			client = createClient({ url: redisUrl })
			await client.connect()
		}
	})
	beforeEach(async () => {
		if (client) {
			await client.flushDb()
			ttl = (key) => client.ttl(key)
			redis = {
				get: (key) => client.get(key),
				set: (key, value, options) =>
					client.set(key, value, {
						...(options?.NX ? { NX: true as const } : {}),
						...(options?.PX ? { PX: options.PX } : options?.EX ? { EX: options.EX } : {})
					}),
				hSet: (key, field, value) => client.hSet(key, field, value),
				hGetAll: (key) => client.hGetAll(key),
				expire: (key, seconds) => client.expire(key, seconds),
				eval: async (script, options) => {
					const result = await client.eval(script, options)
					if (result === null) return null
					if (typeof result === 'number' || typeof result === 'string') return result
					throw new Error('Unexpected Redis result')
				}
			}
		} else {
			const fake = new FakeRedis()
			redis = fake
			ttl = async (key) => {
				if ((await fake.get(key)) === null) return -2
				const expiresAt = fake.expiresAt.get(key)
				return expiresAt === undefined ? -1 : Math.ceil((expiresAt - Date.now()) / 1_000)
			}
		}
		store = new PluginRuntimeGenerationStore(redis)
		await store.publish({ ...change(), requirements: [old] })
		await store.publish(change())
		await store.writeState({ generation: 2, status: 'completed' })
	})
	afterAll(async () => {
		await client?.quit()
	})

	it('checks the approved generation in the same operation as claiming the restart lock', async () => {
		await store.publish(change())
		await expect(store.claimRestart(2, 'stale', 60_000)).rejects.toMatchObject({ response: { statusCode: 409 } })
		expect(await store.claimRestart(3, 'current', 60_000)).toBe(true)
		expect(await store.claimRestart(3, 'duplicate', 60_000)).toBe(false)
		expect(await redis.get('xpert:system:runtime:restart:active')).toBe('current')
	})

	it('keeps only the complete manifests verified in the last rollout and fences stale completion', async () => {
		const pluginGeneration = await store.publish(change([{ ...current, runtimeRevision: 'requested' }]))
		const first = { ...current, runtimeRevision: 'early' }
		const second = { ...current, runtimeRevision: 'late' }
		const early = await store.publish(change([first]))
		const late = await store.publish(change([second]))
		const key = 'xpert:system:runtime:restart:active'
		const target = (replicaId: string, verifiedGeneration: number) => ({
			replicaId,
			verifiedGeneration,
			expectedBootId: 'old',
			acknowledgedBootId: 'new',
			status: 'completed' as const,
			updatedAt: ''
		})
		const operation = { pluginGeneration, pluginGenerations: [pluginGeneration], restartId: 'rolling' }
		const verified = [target('a', early), target('b', late), target('c', early)]
		await redis.set(key, operation.restartId)
		await store.finishRollout(operation, verified, 'completed')
		expect(await store.readActive()).toEqual({ generation: late, requirements: [second] })
		expect(await store.readActive(early)).toEqual({ generation: early, requirements: [first] })
		expect(await store.readActive(pluginGeneration)).toBeNull()
		expect(await store.readState(pluginGeneration)).toMatchObject({ status: 'completed' })
		expect((await store.readPending()).map((item) => item.generation)).toEqual([early, late])
		await redis.set(key, 'followup')
		await store.finishRollout(
			{ pluginGeneration: late, pluginGenerations: [early, late], restartId: 'followup' },
			[target('a', late)],
			'completed'
		)
		await store.finishRollout(operation, verified, 'completed')
		expect(await store.readActive(early)).toBeNull()
		expect(await store.readActive()).toEqual({ generation: late, requirements: [second] })
	})

	it('tracks a newer boot on a plain restart without settling the queued change', async () => {
		const before = await store.readState(2)
		const queued = await store.publish(change([{ ...current, runtimeRevision: 'queued' }]))
		await redis.set('xpert:system:runtime:restart:active', 'plain')
		await store.finishRollout(
			{ pluginGeneration: 2, pluginGenerations: [], restartId: 'plain' },
			[
				{
					replicaId: 'api',
					expectedBootId: 'old',
					acknowledgedBootId: 'new',
					status: 'completed',
					updatedAt: '',
					verifiedGeneration: queued
				}
			],
			'completed'
		)
		expect(await store.readActive()).toMatchObject({ generation: queued })
		expect(await store.readState(2)).toEqual(before)
		expect(await store.readState(queued)).toMatchObject({ status: 'in_progress' })
	})

	it('recovers later publications when a late catch-up loses its lease after its original history expired', async () => {
		const prefix = 'xpert:system:plugin-runtime:generation:2:'
		for (const suffix of ['status', 'change', 'requirements']) await redis.expire(prefix + suffix, 0)
		expect(await store.claimCatchUp(2, 'late-restart', 60_000)).toBe(true)
		await store.publish(change())
		await store.publish(change())
		expect((await store.readPending()).map((item) => item.generation)).toEqual([3, 4])
		expect(await store.readState(2)).toMatchObject({ status: 'in_progress', restartId: 'late-restart' })
		await redis.expire('xpert:system:runtime:restart:active', 0)
		const replacement = new PluginRuntimeGenerationStore(redis)
		for (const changes of await Promise.all([store.readPending(), replacement.readPending()])) {
			expect(changes.map((item) => item.generation)).toEqual([3, 4])
			expect(changes.some((item) => item.allowDowntime)).toBe(false)
		}
		await store.writeState({ generation: 2, status: 'completed', restartId: 'late-restart' })
		expect(await store.readState(2)).toMatchObject({ status: 'failed', restartId: 'late-restart' })
		expect(await store.readChange(2)).toBeNull()
		expect(await store.readRequirements(2)).toBeUndefined()
		expect(await store.readDesired()).toMatchObject({ generation: 4, status: 'in_progress' })
	})

	it('retains pending publication evidence and starts the history TTL only at completion', async () => {
		const generation = await store.publish(change())
		const prefix = `xpert:system:plugin-runtime:generation:${generation}:`
		const keys = ['status', 'change', 'requirements'].map((suffix) => prefix + suffix)
		expect(await Promise.all(keys.map(ttl))).toEqual([-1, -1, -1])
		// A replica still running the previous build wrote expiring pending history.
		for (const key of keys) await redis.expire(key, 3600)
		await store.writeState({ generation, status: 'awaiting_restart' })
		expect(await Promise.all(keys.map(ttl))).toEqual([-1, -1, -1])
		expect(await store.readPending()).toMatchObject([{ generation }])
		await store.writeState({ generation, status: 'completed' })
		for (const seconds of await Promise.all(keys.map(ttl))) {
			expect(seconds).toBeGreaterThan(86_390)
			expect(seconds).toBeLessThanOrEqual(86_400)
		}
	})

	it('retains only the completed batch snapshot past expiry, including with queued publications', async () => {
		const pending = await store.publish(change([{ ...current, runtimeRevision: 'candidate' }]))
		const other = { ...current, scopeKey: 'other' }
		const head = await store.publish(change([other]))
		const queued = await store.publish(change([{ ...current, runtimeRevision: 'future' }]))
		await store.writeState({ generation: pending, status: 'completed' }, head)
		expect(await store.readActive()).toEqual({ generation: 2, requirements: [current] })
		await store.writeState({ generation: head, status: 'completed' }, head)
		const active = {
			generation: head,
			requirements: expect.arrayContaining([{ ...current, runtimeRevision: 'candidate' }, other])
		}
		expect(await store.readActive()).toEqual(active)
		await store.writeState({ generation: queued, status: 'failed' })
		await store.writeState({ generation: pending, status: 'completed' })
		await redis.expire(`xpert:system:plugin-runtime:generation:${head}:requirements`, 0)
		expect(await new PluginRuntimeGenerationStore(redis).readActive()).toEqual(active)
	})

	it('upgrades legacy catch-up even when its frozen history has already expired', async () => {
		await redis.expire('xpert:system:plugin-runtime:active', 0)
		await redis.expire('xpert:system:plugin-runtime:generation:2:requirements', 0)
		expect(await store.claimCatchUp(2, 'legacy', 60_000)).toBe(true)
		await store.writeState({ generation: 2, status: 'completed', restartId: 'legacy' })
		expect(await store.readActive()).toEqual({ generation: 2, requirements: [current] })
	})

	it('seeds the serving snapshot from a legacy completed manifest on the next publication', async () => {
		await redis.expire('xpert:system:plugin-runtime:active', 0)
		await redis.expire('xpert:system:plugin-runtime:generation:2:requirements', 0)
		expect(await store.readActive()).toBeNull()
		await store.publish(change([{ ...current, runtimeRevision: 'future' }]))
		expect(await store.readActive()).toEqual({ generation: 2, requirements: [current] })
	})

	it('reports a missing pending publication instead of silently dropping it', async () => {
		const generation = await store.publish(change())
		await redis.expire(`xpert:system:plugin-runtime:generation:${generation}:change`, 0)
		await expect(store.readPending()).rejects.toThrow(`Plugin runtime generation ${generation} is missing`)
		expect(await store.readState(generation)).toMatchObject({ status: 'in_progress' })
	})

	it('replays a committed publication without creating another generation or losing other scopes', async () => {
		const publicationId = 'publication-1264'
		const intent = { generation: 0, source: 'plugin-change' as const, requirements: [current], publicationId }
		const generation = await store.publish(intent)
		const other = { ...current, scopeKey: 'other-org', version: '3' }
		await store.publish({ ...change([other]), source: 'plugin-change' })
		// Simulate losing the acknowledgement after Lua committed, then process replacement.
		const replacement = new PluginRuntimeGenerationStore(redis)
		expect(await replacement.publish(intent)).toBe(generation)
		expect(await replacement.readDesired()).toMatchObject({
			generation: generation + 1,
			requirements: expect.arrayContaining([current, other])
		})
		await expect(replacement.publish({ ...intent, publicationId: 'next-publication' })).resolves.toBe(
			generation + 2
		)
	})

	it.each([
		{ generation: 1, requirements: [old] },
		{ generation: 1, requirements: [current] },
		{ generation: 2, requirements: [old] },
		{ generation: 2, requirements: [{ ...current, runtimeRevision: 'revision-1' }] },
		{ generation: 2, requirements: [{ ...current, state: 'absent' as const }] },
		{ generation: 2, requirements: [{ ...current, pluginName: '@test/unknown' }] }
	])('rejects stale or mismatched publication without any writes: %j', async ({ generation, requirements }) => {
		const before = await store.readDesired()
		await expect(store.publish({ ...change(), requirements }, generation)).rejects.toMatchObject({
			response: { statusCode: 409, errorCode: 'PLUGIN_RUNTIME_REQUIREMENTS_CHANGED' }
		})
		expect(await store.current()).toBe(2)
		expect(await store.readDesired()).toEqual(before)
		expect(await store.readState(3)).toBeNull()
	})

	it('publishes an explicitly approved current requirement and still enforces exact admission', async () => {
		expect(await store.publish(change(), 2)).toBe(3)
		expect(await store.readDesired()).toMatchObject({ generation: 3, requirements: [current] })
		expect(
			evaluateRuntimeRequirements([current], {
				reportedAt: new Date().toISOString(),
				plugins: [old],
				failures: []
			})
		).toMatchObject({
			status: 'failed'
		})
	})

	if (backend === 'redis')
		it('allows only one of two concurrent retries based on the same generation', async () => {
			const results = await Promise.allSettled([store.publish(change(), 2), store.publish(change(), 2)])
			expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
			expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
			expect(await store.current()).toBe(3)
		})
})

it('serves durable recovery evidence after generation history expires', async () => {
	jest.useFakeTimers()
	const redis = new FakeRedis()
	const store = new PluginRuntimeGenerationStore(redis)
	await store.publish(change())
	await store.writeState({ generation: 1, status: 'completed' })
	jest.setSystemTime(Date.now() + 25 * 60 * 60_000)
	const node = await createNode(
		redis,
		'api-1',
		'boot-1',
		{ reportedAt: new Date().toISOString(), plugins: [current], failures: [] },
		false
	)
	try {
		expect(await store.readState(1)).toBeNull()
		await expect(node.coordinator.getPluginRuntimeSnapshot()).resolves.toEqual({
			generation: 1,
			status: 'completed',
			requirements: [current]
		})
	} finally {
		await node.destroy()
		jest.useRealTimers()
	}
})
