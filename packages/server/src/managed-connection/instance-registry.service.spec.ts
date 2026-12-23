import { createClient } from 'redis'
import { randomUUID } from 'node:crypto'
import type { ExecutionControlCapabilities } from '@xpert-ai/contracts'
import { InstanceRegistryService } from './instance-registry.service'

class FakeRedis {
	readonly values = new Map<string, string>()
	readonly members = new Map<string, string>()

	async hSet(_key: string, field: string, value: string) {
		this.members.set(field, value)
	}

	async hGetAll() {
		return Object.fromEntries(this.members)
	}

	async eval(script: string, { keys, arguments: args }: { keys: string[]; arguments: string[] }) {
		if (script.includes('xpert-retire-instance')) {
			const member = this.members.get(args[0])
			if (!member) return 'not-found'
			if (JSON.parse(member).bootId !== args[1]) return 'boot-changed'
			if (this.values.has(keys[1])) return 'online'
			this.members.delete(args[0])
			return 'retired'
		}
		if (script.includes('xpert-write-instance')) {
			const previous = this.values.get(keys[1])
			const continued = previous && JSON.parse(previous).bootId === args[3]
			if (previous && !continued && args[5] === 'renew') return -1
			const payload = continued ? args[1] : args[4]
			this.members.set(args[0], payload)
			this.values.set(keys[1], payload)
			return continued ? 1 : 0
		} else if (JSON.parse(this.members.get(args[0]) ?? '{}').bootId === args[1]) {
			this.members.delete(args[0])
			this.values.delete(keys[1])
		}
		return 1
	}

	async setEx(key: string, _seconds: number, value: string) {
		this.values.set(key, value)
	}

	async get(key: string) {
		return this.values.get(key) ?? null
	}

	async del(...keys: string[]) {
		keys.forEach((key) => this.values.delete(key))
	}
}

describe('InstanceRegistryService', () => {
	const originalInstanceId = process.env.XPERT_INSTANCE_ID

	it('observes exact live boots once per instance independently of readiness and membership', async () => {
		const redis = new FakeRedis()
		const registry = new InstanceRegistryService(redis)
		const a = { instanceId: 'alpha', bootId: randomUUID() }
		const b = { instanceId: 'beta', bootId: randomUUID() }
		redis.values.set('managed-connection:instance:alpha', JSON.stringify({ ...a, ready: false }))
		redis.members.set('beta', JSON.stringify(b))
		const get = jest.spyOn(redis, 'get')
		const observed = await registry.observeBoots([a, b, { ...a, bootId: randomUUID() }])
		expect(observed.map((row) => row.status)).toEqual(['matching', 'missing', 'replaced'])
		expect(get).toHaveBeenCalledTimes(2)
	})

	it('cannot infer death or replacement from corrupt, mismatched, failed or timed out reads', async () => {
		jest.useFakeTimers()
		const redis = new FakeRedis()
		const registry = new InstanceRegistryService(redis)
		const a = { instanceId: 'alpha', bootId: randomUUID() }
		const get = jest.spyOn(redis, 'get')
		for (const payload of [
			'{',
			JSON.stringify({ ...a, instanceId: 'wrong' }),
			JSON.stringify({ ...a, bootId: 'bad' })
		]) {
			get.mockResolvedValueOnce(payload)
			expect((await registry.observeBoots([a]))[0].status).toBe('unknown')
		}
		get.mockRejectedValueOnce(new Error('unavailable'))
		expect((await registry.observeBoots([a]))[0].status).toBe('unknown')
		get.mockImplementationOnce(() => new Promise<never>(() => undefined))
		const pending = registry.observeBoots([a])
		await jest.advanceTimersByTimeAsync(1001)
		expect((await pending)[0].status).toBe('unknown')
		expect(jest.getTimerCount()).toBe(0)
	})

	it('bounds an in-flight heartbeat and an unresponsive unregister call', async () => {
		jest.useFakeTimers()
		const redis = new FakeRedis()
		const registry = new InstanceRegistryService(redis)
		await registry.onModuleInit()
		jest.spyOn(redis, 'eval').mockImplementation(() => new Promise<never>(() => undefined))
		await jest.advanceTimersByTimeAsync(15_000)
		let closed = false
		const closing = registry.onModuleDestroy().then(() => {
			closed = true
		})
		await jest.advanceTimersByTimeAsync(5_999)
		expect(closed).toBe(false)
		await jest.advanceTimersByTimeAsync(1)
		await closing
		expect(closed).toBe(true)
		expect(jest.getTimerCount()).toBe(0)
	})

	afterEach(() => {
		jest.useRealTimers()
		if (originalInstanceId === undefined) {
			delete process.env.XPERT_INSTANCE_ID
		} else {
			process.env.XPERT_INSTANCE_ID = originalInstanceId
		}
	})

	it('selects only a live matching boot with fresh readiness, retaining offline history for audit', async () => {
		jest.useFakeTimers()
		const redis = new FakeRedis()
		process.env.XPERT_INSTANCE_ID = 'api-1'
		const registry = new InstanceRegistryService(redis)
		await registry.onModuleInit()
		expect(await registry.getReadyInstances()).toEqual([])
		await registry.setReady(true, Date.now() + 5_000)
		expect(await registry.getReadyInstances()).toEqual([
			{ instanceId: registry.instanceId, bootId: registry.bootId }
		])
		await jest.advanceTimersByTimeAsync(5_001)
		expect(await registry.getReadyInstances()).toEqual([])
		expect(await registry.getRegisteredInstances()).toHaveLength(1)
		await registry.setReady(true)
		const key = `managed-connection:instance:${registry.instanceId}`
		const live = redis.values.get(key)
		if (!live) throw new Error('Missing heartbeat')
		redis.values.set(key, JSON.stringify({ ...JSON.parse(live), bootId: 'other-boot' }))
		expect(await registry.getReadyInstances()).toEqual([])
		redis.values.delete(key)
		expect(await registry.getReadyInstances()).toEqual([])
		expect(await registry.getRegisteredInstances()).toHaveLength(1)
		await registry.onModuleDestroy()
	})

	it('separates fresh restart eligibility from capacity and invalidates it on lease replacement', async () => {
		jest.useFakeTimers()
		const redis = new FakeRedis()
		const registry = new InstanceRegistryService(redis)
		await registry.onModuleInit()
		const lease = registry.getLeaseEpoch()
		const key = `managed-connection:instance:${registry.instanceId}`
		expect(await registry.getRestartableInstances()).toEqual([])
		await registry.setReady(false, Date.now() + 5000, true)
		expect(await registry.getReadyInstances()).toEqual([])
		expect(await registry.getRestartableInstances()).toHaveLength(1)
		expect(await registry.ownsLiveLease(lease)).toBe(true)
		await jest.advanceTimersByTimeAsync(5001)
		expect(await registry.getRestartableInstances()).toEqual([])
		await registry.setReady(false, Date.now() + 5000, true)
		await registry.setReady(false)
		expect(await registry.getRestartableInstances()).toEqual([])
		redis.values.delete(key)
		expect(await registry.ownsLiveLease(lease)).toBe(false)
		await registry.setReady(true)
		expect(await registry.getReadyInstances()).toEqual([])
		expect(await registry.ownsLiveLease(lease)).toBe(false)
		expect(await registry.ownsLiveLease(registry.getLeaseEpoch())).toBe(true)
		await registry.onModuleDestroy()
	})

	const redisUrl = process.env.RUNTIME_RESTART_TEST_REDIS_URL
	if (redisUrl)
		it('fences a replaced or expired lease in the actual heartbeat script', async () => {
			const client = createClient({ url: redisUrl })
			await client.connect()
			process.env.XPERT_INSTANCE_ID = randomUUID()
			const redis = {
				get: (key: string) => client.get(key),
				hGetAll: (key: string) => client.hGetAll(key),
				eval: (script: string, options: { keys: string[]; arguments: string[] }) => client.eval(script, options)
			}
			const first = new InstanceRegistryService(redis)
			const replacement = new InstanceRegistryService(redis)
			try {
				await first.onModuleInit()
				const epoch = first.getLeaseEpoch()
				await first.setReady(false, Date.now() + 5000, true)
				expect(await first.getReadyInstances()).toEqual([])
				expect(await first.getRestartableInstances()).toEqual([
					{ instanceId: first.instanceId, bootId: first.bootId }
				])
				await client.del(`managed-connection:instance:${first.instanceId}`)
				await first.setReady(true)
				expect(await first.ownsLiveLease(epoch)).toBe(false)
				expect(await first.getRestartableInstances()).toEqual([])
				await replacement.onModuleInit()
				await replacement.setReady(true)
				await first.setReady(true)
				expect(first.isLeaseValid()).toBe(false)
				expect(await first.getReadyInstances()).toEqual([
					{ instanceId: replacement.instanceId, bootId: replacement.bootId }
				])
			} finally {
				await first.onModuleDestroy()
				await replacement.onModuleDestroy()
				await client.quit()
			}
		})

	it('writes a drain after an older readiness heartbeat finishes', async () => {
		const redis = new FakeRedis()
		const registry = new InstanceRegistryService(redis)
		await registry.onModuleInit()
		const original = redis.eval.bind(redis)
		let resume: () => void = () => undefined
		jest.spyOn(redis, 'eval').mockImplementationOnce(async (...args) => {
			await new Promise<void>((resolve) => {
				resume = resolve
			})
			return original(...args)
		})
		const ready = registry.setReady(true)
		await Promise.resolve()
		const draining = registry.setReady(false)
		resume()
		await Promise.all([ready, draining])
		expect(await registry.getReadyInstances()).toEqual([])
		await registry.onModuleDestroy()
	})

	it('expires controlled worker admission even while business readiness remains fresh', async () => {
		jest.useFakeTimers()
		const registry = new InstanceRegistryService(new FakeRedis())
		await registry.onModuleInit()
		const handler = {
			scopeKey: null,
			pluginName: 'test-plugin',
			queueName: 'test-queue',
			jobName: 'test-job',
			controlContract: 'test-control-v1'
		}
		const capabilities: ExecutionControlCapabilities = {
			version: 1,
			validUntil: Date.now() + 5_000,
			protocols: { taskControl: 2, managedQueue: 3 },
			queuePrefix: 'test',
			queuePools: ['default'],
			handlers: [handler]
		}
		await registry.setReady(true, Date.now() + 30_000)
		await registry.reportExecutionControl(capabilities)
		expect(await registry.findControlledQueueWorkers(handler, 'default', 'test')).toHaveLength(1)
		await jest.advanceTimersByTimeAsync(5_001)
		expect(await registry.getReadyInstances()).toHaveLength(1)
		expect(await registry.findControlledQueueWorkers(handler, 'default', 'test')).toEqual([])
		expect(await registry.findControlledQueueWorkers(handler, 'default', 'test', true)).toEqual([])
		await registry.reportExecutionControl({ ...capabilities, validUntil: Date.now() + 5_000 })
		expect(await registry.findControlledQueueWorkers(handler, 'default', 'test')).toHaveLength(1)
		await registry.onModuleDestroy()
	})

	it('registers boot identity but keeps reported plugin state local', async () => {
		const redis = new FakeRedis()
		process.env.XPERT_INSTANCE_ID = 'api-1'
		const registry = new InstanceRegistryService(redis)
		await registry.onModuleInit()

		await registry.reportPluginState({
			plugins: [{ scopeKey: 'org-1', pluginName: 'openrouter', version: '0.1.0' }],
			failures: []
		})

		expect(registry.getPluginState()).toEqual({
			reportedAt: expect.any(String),
			plugins: [{ scopeKey: 'org-1', pluginName: 'openrouter', version: '0.1.0' }],
			failures: []
		})
		const heartbeat = JSON.parse(redis.values.get('managed-connection:instance:api-1') ?? '{}')
		expect(heartbeat).toMatchObject({ instanceId: 'api-1' })
		expect(heartbeat.bootId).toBe(registry.bootId)
		expect(heartbeat).not.toHaveProperty('pluginState')
		await expect(registry.getRegisteredInstances()).resolves.toEqual([
			{ instanceId: 'api-1', bootId: registry.bootId }
		])
		await registry.onModuleDestroy()
		await expect(registry.getRegisteredInstances()).resolves.toEqual([])
	})

	it('does not let a departing old boot remove its replacement registration or heartbeat', async () => {
		const redis = new FakeRedis()
		process.env.XPERT_INSTANCE_ID = 'api-1'
		const old = new InstanceRegistryService(redis)
		const replacement = new InstanceRegistryService(redis)
		await old.onModuleInit()
		await replacement.onModuleInit()
		await replacement.setReady(true)
		await old.setReady(true)
		expect(old.isLeaseValid()).toBe(false)
		expect(await replacement.getReadyInstances()).toEqual([{ instanceId: 'api-1', bootId: replacement.bootId }])
		await old.onModuleDestroy()
		await expect(replacement.getRegisteredInstances()).resolves.toEqual([
			{ instanceId: 'api-1', bootId: replacement.bootId }
		])
		await expect(replacement.isAlive('api-1')).resolves.toBe(true)
		await replacement.onModuleDestroy()
	})

	it('retires only the explicitly selected offline boot and leaves replacement and online instances intact', async () => {
		const redis = new FakeRedis()
		const registry = new InstanceRegistryService(redis)
		const member = { instanceId: 'api-old', bootId: 'boot-1', lastSeenAt: new Date().toISOString() }
		redis.members.set(member.instanceId, JSON.stringify(member))
		await expect(registry.getRegisteredInstanceDetails()).resolves.toEqual([{ ...member, online: false }])
		await expect(registry.retireInstance('api-old', 'stale-boot')).resolves.toEqual({ status: 'boot-changed' })
		redis.values.set('managed-connection:instance:api-old', JSON.stringify(member))
		await expect(registry.retireInstance('api-old', member.bootId)).resolves.toEqual({ status: 'online' })
		expect(await registry.getRegisteredInstances()).toHaveLength(1)
		redis.values.delete('managed-connection:instance:api-old')
		await expect(registry.retireInstance('api-old', member.bootId)).resolves.toEqual({ status: 'retired' })
		expect(await registry.getRegisteredInstances()).toHaveLength(0)
		await expect(registry.retireInstance('api-old', member.bootId)).resolves.toEqual({ status: 'not-found' })
	})

	it('retains registered members after heartbeat expiry until an explicit departure', async () => {
		jest.useFakeTimers()
		const redis = new FakeRedis()
		const registry = new InstanceRegistryService(redis)
		for (let i = 0; i < 7; i++) {
			redis.members.set(
				`api-${i}`,
				JSON.stringify({ instanceId: `api-${i}`, bootId: `boot-${i}`, lastSeenAt: new Date().toISOString() })
			)
		}
		expect(await registry.getRegisteredInstances()).toHaveLength(7)
		jest.setSystemTime(Date.now() + 46_000)
		expect(await registry.getRegisteredInstances()).toHaveLength(7)
	})
})
