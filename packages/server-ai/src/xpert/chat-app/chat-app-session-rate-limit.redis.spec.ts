import { randomUUID } from 'node:crypto'
import { createClient } from 'redis'
import { ChatAppSessionRateLimitService } from './chat-app-session-rate-limit.service'

const integration = process.env.XPERT_PUBLIC_CHAT_TEST_REDIS_URL ? describe : describe.skip

integration('public session limits on shared Redis', () => {
    const redis = createClient({ url: process.env.XPERT_PUBLIC_CHAT_TEST_REDIS_URL })
    const replica = redis.duplicate()
    beforeAll(async () => {
        await Promise.all([redis.connect(), replica.connect()])
    })
    afterAll(async () => {
        await Promise.all([redis.quit(), replica.quit()])
    })

    it('atomically admits only 20 concurrent requests across replicas and different Assistants', async () => {
        const ip = `test-${randomUUID()}`
        const services = [new ChatAppSessionRateLimitService(redis), new ChatAppSessionRateLimitService(replica)]
        const outcomes = await Promise.allSettled(
            Array.from({ length: 50 }, async (_, i) => {
                await services[i % 2].assertIpAllowed(ip)
                await services[i % 2].assertAssistantAllowed('tenant', `assistant-${i}`)
            })
        )
        expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(20)
        for (const outcome of outcomes) if (outcome.status === 'rejected') expect(outcome.reason.status).toBe(429)
    })

    it('caps the same Assistant at 120 across replicas and changing IPs', async () => {
        const services = [new ChatAppSessionRateLimitService(redis), new ChatAppSessionRateLimitService(replica)]
        const assistant = randomUUID()
        const outcomes = await Promise.allSettled(
            Array.from({ length: 150 }, async (_, i) => {
                await services[i % 2].assertIpAllowed(`${assistant}:ip-${i}`)
                await services[i % 2].assertAssistantAllowed('tenant', assistant)
            })
        )
        expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(120)
        for (const outcome of outcomes) if (outcome.status === 'rejected') expect(outcome.reason.status).toBe(429)
    })

    it('expires counters and allows a fresh window without making other tenants share an Assistant bucket', async () => {
        const assistant = randomUUID()
        const service = new ChatAppSessionRateLimitService(redis)
        for (let i = 0; i < 120; i++) await service.assertAssistantAllowed('a', assistant)
        await expect(service.assertAssistantAllowed('a', assistant)).rejects.toMatchObject({ status: 429 })
        await expect(service.assertAssistantAllowed('b', assistant)).resolves.toBeUndefined()
        const key = `xpert:public-chat-session:assistant:a:${assistant}`
        expect(await redis.pTTL(key)).toBeGreaterThan(0)
        expect(await redis.pTTL(key)).toBeLessThanOrEqual(60000)
        await redis.pExpire(key, 1)
        await new Promise((resolve) => setTimeout(resolve, 20))
        await expect(service.assertAssistantAllowed('a', assistant)).resolves.toBeUndefined()
        expect(await redis.get(key)).toBe('1')
        expect(await redis.pTTL(key)).toBeGreaterThan(0)
    })
})
