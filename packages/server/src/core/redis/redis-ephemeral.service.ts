// Invariants: tickets are consumed once across API replicas; leases are owned.
// Redis failures propagate so security-sensitive callers fail closed.
import { Inject, Injectable } from '@nestjs/common'
import { createHash, randomBytes } from 'node:crypto'
import type { RedisClientType } from 'redis'
import { REDIS_CLIENT } from './types'

const CONSUME = `local v = redis.call('GET', KEYS[1]); if v then redis.call('DEL', KEYS[1]) end; return v`
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end; return 0`
const RENEW = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end; return 0`
const TRANSFER = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end; redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]); return 1`
const IDLE_ACTIVITY_OWNER = '\0idle'
// Replace a live owner's activity atomically. Replayed cleanup cannot renew idle time.
const RELEASE_ACTIVITY_WITH_IDLE = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if redis.call('ZREM', KEYS[1], ARGV[1]) == 0 then return 0 end
local deadline = now + tonumber(ARGV[2])
local previous = redis.call('ZSCORE', KEYS[1], ARGV[3])
if not previous or tonumber(previous) < deadline then
  redis.call('ZADD', KEYS[1], deadline, ARGV[3])
end
local latest = redis.call('ZREVRANGE', KEYS[1], 0, 0, 'WITHSCORES')
redis.call('PEXPIRE', KEYS[1], math.ceil(tonumber(latest[2]) - now))
return 1`
const UPDATE_ACTIVITY = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
redis.call('ZADD', KEYS[1], now + tonumber(ARGV[2]), ARGV[1])
local latest = redis.call('ZREVRANGE', KEYS[1], 0, 0, 'WITHSCORES')
redis.call('PEXPIRE', KEYS[1], math.ceil(tonumber(latest[2]) - now))
return 1`
const TOUCH_ACTIVITY = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
${UPDATE_ACTIVITY}`
const RENEW_WITH_ACTIVITY = `
if redis.call('EXISTS', KEYS[3]) == 1 then return 0 end
if redis.call('GET', KEYS[2]) ~= ARGV[3] then return 0 end
redis.call('PEXPIRE', KEYS[2], ARGV[2])
${UPDATE_ACTIVITY}`
const ACTIVITY_REMAINING = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
local latest = redis.call('ZREVRANGE', KEYS[1], 0, 0, 'WITHSCORES')
if #latest == 0 then return 0 end
return math.max(0, math.ceil(tonumber(latest[2]) - now))`
const FENCE_ACTIVITY = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if ARGV[3] == '1' and redis.call('ZCARD', KEYS[1]) > 0 then return 0 end
return redis.call('SET', KEYS[2], ARGV[1], 'NX', 'PX', ARGV[2]) and 1 or 0`

export class ActivityFenceError extends Error {
	constructor() {
		super('Resource activity is busy or its maintenance ownership was lost')
	}
}

@Injectable()
export class RedisEphemeralService {
	constructor(@Inject(REDIS_CLIENT) private readonly redis: Pick<RedisClientType, 'set' | 'get' | 'eval' | 'zRem'>) {}

	async issueTicket(namespace: string, payload: string, ttlMs = 30_000): Promise<string> {
		assertTtl(ttlMs, 300_000)
		if (Buffer.byteLength(payload) > 64 * 1024) throw new Error('Ticket payload exceeds 64 KiB')
		const ticket = randomBytes(32).toString('hex')
		const stored = await this.redis.set(this.ticketKey(namespace, ticket), payload, { PX: ttlMs, NX: true })
		if (stored !== 'OK') throw new Error('Unable to issue connection ticket')
		return ticket
	}

	async consumeTicket(namespace: string, ticket: string): Promise<string | null> {
		if (!/^[a-f0-9]{64}$/.test(ticket)) return null
		const value = await this.redis.eval(CONSUME, { keys: [this.ticketKey(namespace, ticket)], arguments: [] })
		return typeof value === 'string' ? value : null
	}

	async acquireLease(resource: string, owner: string, ttlMs: number): Promise<boolean> {
		assertTtl(ttlMs)
		assertOwner(owner)
		return (await this.redis.set(this.key('lease', resource), owner, { NX: true, PX: ttlMs })) === 'OK'
	}

	async leaseOwner(resource: string): Promise<string | null> {
		return this.redis.get(this.key('lease', resource))
	}

	async renewLease(resource: string, owner: string, ttlMs: number): Promise<boolean> {
		assertTtl(ttlMs)
		assertOwner(owner)
		return (
			(await this.redis.eval(RENEW, {
				keys: [this.key('lease', resource)],
				arguments: [owner, String(ttlMs)]
			})) === 1
		)
	}

	async transferLease(resource: string, owner: string, nextOwner: string, ttlMs: number): Promise<boolean> {
		assertTtl(ttlMs)
		assertOwner(owner)
		assertOwner(nextOwner)
		return (
			(await this.redis.eval(TRANSFER, {
				keys: [this.key('lease', resource)],
				arguments: [owner, nextOwner, String(ttlMs)]
			})) === 1
		)
	}

	async releaseLease(resource: string, owner: string): Promise<boolean> {
		assertOwner(owner)
		return (
			(await this.redis.eval(RELEASE, {
				keys: [this.key('lease', resource)],
				arguments: [owner]
			})) === 1
		)
	}

	/** An expired, released or rebound lease cannot recreate the owner's activity. */
	async renewLeaseWithActivity(
		resource: string,
		owner: string,
		activity: string,
		activityOwner: string,
		ttlMs: number
	) {
		assertOwner(owner)
		assertOwner(activityOwner)
		assertTtl(ttlMs)
		return (
			(await this.redis.eval(RENEW_WITH_ACTIVITY, {
				keys: [
					this.key('activity', activity),
					this.key('lease', resource),
					this.key('lease', `activity-fence:${activity}`)
				],
				arguments: [activityOwner, String(ttlMs), owner]
			})) === 1
		)
	}

	async touchActivity(resource: string, owner: string, ttlMs: number): Promise<void> {
		assertTtl(ttlMs)
		assertOwner(owner)
		const touched = await this.redis.eval(TOUCH_ACTIVITY, {
			keys: [this.key('activity', resource), this.key('lease', `activity-fence:${resource}`)],
			arguments: [owner, String(ttlMs)]
		})
		if (touched !== 1) throw new ActivityFenceError()
	}

	/** Requires no live activity and excludes new activity until maintenance completes. */
	async withIdleActivityFence<T>(
		resource: string,
		action: (assertFence: () => Promise<void>) => Promise<T>
	): Promise<T> {
		return this.runActivityFence(resource, action, true)
	}

	/** Excludes new activity and competing maintenance without requiring existing activity to finish. */
	async withActivityFence<T>(resource: string, action: (assertFence: () => Promise<void>) => Promise<T>): Promise<T> {
		return this.runActivityFence(resource, action, false)
	}

	private async runActivityFence<T>(
		resource: string,
		action: (assertFence: () => Promise<void>) => Promise<T>,
		requireIdle: boolean
	): Promise<T> {
		const fence = `activity-fence:${resource}`
		const owner = randomBytes(32).toString('hex')
		const ttl = 60_000
		const acquired = await this.redis.eval(FENCE_ACTIVITY, {
			keys: [this.key('activity', resource), this.key('lease', fence)],
			arguments: [owner, String(ttl), requireIdle ? '1' : '0']
		})
		if (acquired !== 1) throw new ActivityFenceError()
		let lost = false
		const assertFence = async () => {
			if (lost || !(await this.renewLease(fence, owner, ttl))) {
				lost = true
				throw new ActivityFenceError()
			}
		}
		const timer = setInterval(
			() =>
				void assertFence().catch(() => {
					lost = true
				}),
			ttl / 3
		)
		timer.unref()
		try {
			await assertFence()
			return await action(assertFence)
		} finally {
			clearInterval(timer)
			await this.releaseLease(fence, owner)
		}
	}

	/** An optional bounded idle window retains the resource, never execution authority. */
	async releaseActivity(resource: string, owner: string, idleMs = 0): Promise<void> {
		assertOwner(owner)
		if (idleMs !== 0) {
			assertTtl(idleMs)
			await this.redis.eval(RELEASE_ACTIVITY_WITH_IDLE, {
				keys: [this.key('activity', resource)],
				arguments: [owner, String(idleMs), IDLE_ACTIVITY_OWNER]
			})
			return
		}
		await this.redis.zRem(this.key('activity', resource), owner)
	}

	async activityRemainingMs(resource: string): Promise<number> {
		const value = await this.redis.eval(ACTIVITY_REMAINING, {
			keys: [this.key('activity', resource)],
			arguments: []
		})
		if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid activity lease response')
		return Math.max(0, value)
	}

	private ticketKey(namespace: string, ticket: string): string {
		return this.key('ticket', `${namespace}:${ticket}`)
	}

	private key(kind: string, resource: string): string {
		if (!resource || resource.length > 4096) throw new Error('Invalid ephemeral resource')
		return `xpert:ephemeral:${kind}:${createHash('sha256').update(resource).digest('hex')}`
	}
}

function assertOwner(owner: string): void {
	if (!owner || owner.length > 4096 || owner.includes('\0')) throw new Error('Invalid lease owner')
}

function assertTtl(ttlMs: number, maximum = 24 * 60 * 60 * 1000): void {
	if (!Number.isInteger(ttlMs) || ttlMs < 1 || ttlMs > maximum) throw new Error('Invalid lease lifetime')
}
