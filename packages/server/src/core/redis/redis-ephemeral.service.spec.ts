import { createClient } from 'redis'
import { randomUUID } from 'node:crypto'
import { RedisEphemeralService } from './redis-ephemeral.service'

// Optional real-Redis integration suite: no mock can prove Lua atomicity.
const integration = process.env.TEST_REDIS_URL ? describe : describe.skip
integration('RedisEphemeralService integration', () => {
	const redis = createClient({ url: process.env.TEST_REDIS_URL })
	const service = new RedisEphemeralService(redis)
	beforeAll(async () => {
		await redis.connect()
	})
	afterAll(async () => {
		await redis.quit()
	})
	it('atomically excludes existing activity and prevents new admission during maintenance', async () => {
		const resource = randomUUID()
		await service.touchActivity(resource, 'handoff', 3000)
		const action = jest.fn()
		await expect(service.withIdleActivityFence(resource, action)).rejects.toThrow()
		expect(action).not.toHaveBeenCalled()
		await service.releaseActivity(resource, 'handoff')
		await service.acquireLease(resource, 'viewer', 3000)
		await service.withIdleActivityFence(resource, async (assertFence) => {
			await assertFence()
			await expect(service.touchActivity(resource, 'shell', 3000)).rejects.toThrow()
			expect(await service.renewLeaseWithActivity(resource, 'viewer', resource, 'view', 3000)).toBe(false)
			await expect(service.withIdleActivityFence(resource, action)).rejects.toThrow()
		})
		await service.touchActivity(resource, 'after', 1000)
		expect(await service.activityRemainingMs(resource)).toBeGreaterThan(0)
	})
	it('releases its maintenance fence after failure without clearing concurrent owners', async () => {
		const resource = randomUUID()
		await expect(
			service.withIdleActivityFence(resource, async () => {
				throw new Error('stop failed')
			})
		).rejects.toThrow('stop failed')
		await service.touchActivity(resource, 'viewer', 1000)
		expect(await service.activityRemainingMs(resource)).toBeGreaterThan(0)
	})
	it('fences new activity and competing maintenance while allowing interruption of existing owners', async () => {
		const resource = randomUUID()
		const replica = new RedisEphemeralService(redis)
		await service.touchActivity(resource, 'handoff', 3000)
		await service.touchActivity(resource, 'runner', 3000)
		await service.acquireLease(resource, 'viewer', 3000)
		const action = jest.fn()
		await service.withActivityFence(resource, async (assertFence) => {
			await assertFence()
			expect(await service.activityRemainingMs(resource)).toBeGreaterThan(0)
			await expect(replica.touchActivity(resource, 'new-runner', 1000)).rejects.toThrow()
			expect(await replica.renewLeaseWithActivity(resource, 'viewer', resource, 'view', 3000)).toBe(false)
			await expect(replica.withActivityFence(resource, action)).rejects.toThrow()
			await expect(replica.withIdleActivityFence(resource, action)).rejects.toThrow()
		})
		expect(action).not.toHaveBeenCalled()
		await expect(replica.withIdleActivityFence(resource, action)).rejects.toThrow()
		await service.releaseActivity(resource, 'handoff')
		await service.releaseActivity(resource, 'runner')
		await replica.withIdleActivityFence(resource, action)
		expect(action).toHaveBeenCalledTimes(1)
		await service.releaseLease(resource, 'viewer')
	})
	it('releases an interrupting fence after failure without erasing existing activity', async () => {
		const resource = randomUUID()
		await service.touchActivity(resource, 'runner', 3000)
		await expect(
			service.withActivityFence(resource, async () => {
				throw new Error('stop failed')
			})
		).rejects.toThrow('stop failed')
		expect(await service.activityRemainingMs(resource)).toBeGreaterThan(0)
		await service.touchActivity(resource, 'viewer', 1000)
		await service.releaseActivity(resource, 'viewer')
		await service.releaseActivity(resource, 'runner')
	})
	it('rejects a lost interrupting fence without releasing the replacement owner', async () => {
		const resource = randomUUID()
		await expect(
			service.withActivityFence(resource, async (assertFence) => {
				const fence = `activity-fence:${resource}`
				const owner = await service.leaseOwner(fence)
				expect(owner).toBeTruthy()
				await service.transferLease(fence, owner!, 'replacement', 3000)
				await assertFence()
			})
		).rejects.toThrow()
		expect(await service.leaseOwner(`activity-fence:${resource}`)).toBe('replacement')
		await service.releaseLease(`activity-fence:${resource}`, 'replacement')
	})
	it('admits only activity or maintenance when both race for an idle resource', async () => {
		for (let index = 0; index < 20; index++) {
			const resource = randomUUID()
			let entered = false
			const outcomes = await Promise.allSettled([
				service.withIdleActivityFence(resource, async () => {
					entered = true
					await new Promise((resolve) => setTimeout(resolve, 5))
				}),
				service.touchActivity(resource, 'runner', 1000)
			])
			expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
			expect(entered).toBe(outcomes[0].status === 'fulfilled')
		}
	})
	it('allows exactly one redemption across concurrent clients and isolates namespaces', async () => {
		const namespace = randomUUID()
		const ticket = await service.issueTicket(namespace, 'private', 1000)
		expect(await service.consumeTicket('another', ticket)).toBeNull()
		const results = await Promise.all(Array.from({ length: 20 }, () => service.consumeTicket(namespace, ticket)))
		expect(results.filter((result) => result === 'private')).toHaveLength(1)
	})
	it('expires tickets and rejects malformed ones', async () => {
		const namespace = randomUUID()
		const ticket = await service.issueTicket(namespace, 'expired', 30)
		await new Promise((resolve) => setTimeout(resolve, 60))
		expect(await service.consumeTicket(namespace, ticket)).toBeNull()
		expect(await service.consumeTicket(namespace, 'invalid')).toBeNull()
	})
	it('prevents old owners from renewing or releasing replacement leases', async () => {
		const resource = randomUUID()
		expect(await service.acquireLease(resource, 'old', 30)).toBe(true)
		expect(await service.acquireLease(resource, 'new', 1000)).toBe(false)
		await new Promise((resolve) => setTimeout(resolve, 60))
		expect(await service.acquireLease(resource, 'new', 1000)).toBe(true)
		expect(await service.releaseLease(resource, 'old')).toBe(false)
		expect(await service.renewLease(resource, 'old', 1000)).toBe(false)
		expect(await service.leaseOwner(resource)).toBe('new')
		expect(await service.releaseLease(resource, 'new')).toBe(true)
	})
	it('renews only a live matching lease and cannot restore activity after close', async () => {
		const lease = randomUUID(),
			activity = randomUUID()
		await service.acquireLease(lease, 'observer', 1000)
		expect(await service.renewLeaseWithActivity(lease, 'other', activity, 'view', 2000)).toBe(false)
		expect(await service.activityRemainingMs(activity)).toBe(0)
		expect(await service.renewLeaseWithActivity(lease, 'observer', activity, 'view', 2000)).toBe(true)
		expect(await service.activityRemainingMs(activity)).toBeGreaterThan(1000)
		await service.releaseLease(lease, 'observer')
		await service.releaseActivity(activity, 'view')
		expect(await service.renewLeaseWithActivity(lease, 'observer', activity, 'view', 2000)).toBe(false)
		expect(await service.activityRemainingMs(activity)).toBe(0)
	})
	it('transfers an owned lease atomically without exposing an unowned gap', async () => {
		const resource = randomUUID()
		await service.acquireLease(resource, 'session', 1000)
		const transfers = await Promise.all(
			['operation-a', 'operation-b'].map((owner) => service.transferLease(resource, 'session', owner, 1000))
		)
		expect(transfers.filter(Boolean)).toHaveLength(1)
		const operation = await service.leaseOwner(resource)
		expect(await service.releaseLease(resource, 'session')).toBe(false)
		expect(await service.acquireLease(resource, 'agent', 1000)).toBe(false)
		expect(await service.transferLease(resource, operation!, 'session', 30)).toBe(true)
		await new Promise((resolve) => setTimeout(resolve, 60))
		expect(await service.transferLease(resource, 'session', 'stale', 1000)).toBe(false)
		expect(await service.acquireLease(resource, 'replacement', 1000)).toBe(true)
		expect(await service.transferLease(resource, 'session', 'stale', 1000)).toBe(false)
	})
	it('does not clear another activity owner and reaps expired activities', async () => {
		const resource = randomUUID()
		await service.touchActivity(resource, 'agent', 3000)
		await service.touchActivity(resource, 'view', 40)
		await service.releaseActivity(resource, 'view')
		expect(await service.activityRemainingMs(resource)).toBeGreaterThan(1000)
		await service.releaseActivity(resource, 'agent')
		expect(await service.activityRemainingMs(resource)).toBe(0)
		await service.touchActivity(resource, 'expired', 30)
		await new Promise((resolve) => setTimeout(resolve, 60))
		expect(await service.activityRemainingMs(resource)).toBe(0)
	})
	it('rejects unbounded lease and ticket input', async () => {
		await expect(service.acquireLease('x', 'owner', 0)).rejects.toThrow()
		await expect(service.issueTicket('x', 'x'.repeat(65537))).rejects.toThrow()
		await expect(service.issueTicket('x', 'payload', 300001)).rejects.toThrow()
	})
	it('atomically preserves a bounded idle window once after concurrent completion', async () => {
		const resource = randomUUID()
		await service.touchActivity(resource, 'runner', 3000)
		await Promise.all(Array.from({ length: 20 }, () => service.releaseActivity(resource, 'runner', 300)))
		expect(await service.activityRemainingMs(resource)).toBeGreaterThan(0)
		await new Promise((resolve) => setTimeout(resolve, 150))
		await service.releaseActivity(resource, 'runner', 3000)
		expect(await service.activityRemainingMs(resource)).toBeLessThan(250)
		await new Promise((resolve) => setTimeout(resolve, 200))
		expect(await service.activityRemainingMs(resource)).toBe(0)
		await service.releaseActivity(resource, 'runner', 3000)
		expect(await service.activityRemainingMs(resource)).toBe(0)
	})
	it('preserves other owners and does not shorten their activity with completion idle time', async () => {
		const resource = randomUUID()
		await service.touchActivity(resource, 'reviewer', 3000)
		await service.touchActivity(resource, 'coordinator', 3000)
		await service.releaseActivity(resource, 'reviewer', 200)
		expect(await service.activityRemainingMs(resource)).toBeGreaterThan(1000)
		await service.releaseActivity(resource, 'coordinator')
		expect(await service.activityRemainingMs(resource)).toBeGreaterThan(0)
		await new Promise((resolve) => setTimeout(resolve, 250))
		expect(await service.activityRemainingMs(resource)).toBe(0)
	})
	it('cannot restore expired activity or manipulate the internal idle owner', async () => {
		const resource = randomUUID()
		await service.touchActivity(resource, 'expired', 30)
		await new Promise((resolve) => setTimeout(resolve, 60))
		await service.releaseActivity(resource, 'expired', 3000)
		expect(await service.activityRemainingMs(resource)).toBe(0)
		await expect(service.releaseActivity(resource, 'owner', -1)).rejects.toThrow()
		await expect(service.releaseActivity(resource, 'owner', 86400001)).rejects.toThrow()
		await expect(service.releaseActivity(resource, '\0idle')).rejects.toThrow()
		await expect(service.touchActivity(resource, '\0idle', 3000)).rejects.toThrow()
	})
})
