import { PublicSessionRateLimitService } from './public-session-rate-limit.service'

describe('public session rate enforcement', () => {
    it('keeps project issuance independent from public Assistant limits', async () => {
        const redis = { eval: jest.fn().mockResolvedValue([1, 60000]) }
        const service = new PublicSessionRateLimitService(redis)
        await service.assertIpAllowed('192.0.2.1', 'assistant')
        await service.assertIpAllowed('192.0.2.1', 'project')
        await service.assertResourceAllowed('assistant', 'tenant', 'id')
        await service.assertResourceAllowed('project', 'tenant', 'id')
        expect(new Set(redis.eval.mock.calls.map((call) => call[1].keys[0])).size).toBe(4)
    })
    it('bounds a stalled Redis operation and never replays an uncertain increment', async () => {
        jest.useFakeTimers()
        try {
            const redis = { eval: jest.fn(() => new Promise<never>(() => undefined)) }
            const result = new PublicSessionRateLimitService(redis).assertIpAllowed('192.0.2.1', 'assistant')
            const rejected = expect(result).rejects.toMatchObject({ status: 503 })
            await jest.advanceTimersByTimeAsync(2000)
            await rejected
            expect(redis.eval).toHaveBeenCalledTimes(1)
        } finally {
            jest.useRealTimers()
        }
    })
    it.each([new Error('Redis unavailable'), null, [1], [1, -1], ['1', 1000]])(
        'fails closed on an unavailable or invalid shared counter: %s',
        async (result) => {
            const redis = {
                eval: jest.fn(async () => {
                    if (result instanceof Error) throw result
                    return result
                })
            }
            const service = new PublicSessionRateLimitService(redis as never)
            await expect(service.assertIpAllowed('127.0.0.1', 'assistant')).rejects.toMatchObject({ status: 503 })
        }
    )

    it('uses a stable, non-plaintext IP key across replicas and IPv4-mapped addresses', async () => {
        const redis = { eval: jest.fn().mockResolvedValue([1, 60000]) }
        await new PublicSessionRateLimitService(redis).assertIpAllowed('192.0.2.10', 'assistant')
        await new PublicSessionRateLimitService(redis).assertIpAllowed('::ffff:192.0.2.10', 'assistant')
        const first = redis.eval.mock.calls[0][1].keys[0]
        expect(redis.eval.mock.calls[1][1].keys[0]).toBe(first)
        expect(first).not.toContain('192.0.2.10')
    })

    it('returns remaining bucket lifetime as Retry-After without retrying an uncertain Redis operation', async () => {
        const redis = { eval: jest.fn().mockResolvedValue([21, 1001]) }
        await expect(
            new PublicSessionRateLimitService(redis).assertIpAllowed('192.0.2.1', 'assistant')
        ).rejects.toMatchObject({
            status: 429,
            retryAfterSeconds: 2
        })
        expect(redis.eval).toHaveBeenCalledTimes(1)
    })
})
