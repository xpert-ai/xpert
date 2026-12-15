import { randomUUID } from 'node:crypto'
import { createClient } from 'redis'
import { PublicSessionRateLimitService } from './public-session-rate-limit.service'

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
        const services = [new PublicSessionRateLimitService(redis), new PublicSessionRateLimitService(replica)]
        const outcomes = await Promise.allSettled(
            Array.from({ length: 50 }, async (_, i) => {
                await services[i % 2].assertIpAllowed(ip, 'assistant')
                await services[i % 2].assertResourceAllowed('assistant', 'tenant', `assistant-${i}`)
            })
        )
        expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(20)
        for (const outcome of outcomes) if (outcome.status === 'rejected') expect(outcome.reason.status).toBe(429)
    })

    it('caps the same Assistant at 120 across replicas and changing IPs', async () => {
        const services = [new PublicSessionRateLimitService(redis), new PublicSessionRateLimitService(replica)]
        const assistant = randomUUID()
        const outcomes = await Promise.allSettled(
            Array.from({ length: 150 }, async (_, i) => {
                await services[i % 2].assertIpAllowed(`${assistant}:ip-${i}`, 'assistant')
                await services[i % 2].assertResourceAllowed('assistant', 'tenant', assistant)
            })
        )
        expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(120)
        for (const outcome of outcomes) if (outcome.status === 'rejected') expect(outcome.reason.status).toBe(429)
    })

    it('shares project quotas across replicas without consuming Assistant quotas for the same IDs', async () => {
        const target = randomUUID()
        const services = [new PublicSessionRateLimitService(redis), new PublicSessionRateLimitService(replica)]
        const outcomes = await Promise.allSettled(
            Array.from({ length: 130 }, (_, i) => services[i % 2].assertResourceAllowed('project', 'tenant', target))
        )
        expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(120)
        for (const outcome of outcomes) if (outcome.status === 'rejected') expect(outcome.reason.status).toBe(429)
        await expect(services[0].assertResourceAllowed('assistant', 'tenant', target)).resolves.toBeUndefined()
        const ip = 'test-' + randomUUID()
        for (let i = 0; i < 20; i++) await services[i % 2].assertIpAllowed(ip, 'project')
        await expect(services[1].assertIpAllowed(ip, 'project')).rejects.toMatchObject({ status: 429 })
        await expect(services[0].assertIpAllowed(ip, 'assistant')).resolves.toBeUndefined()
    })

    it('expires counters and allows a fresh window without making other tenants share an Assistant bucket', async () => {
        const assistant = randomUUID()
        const service = new PublicSessionRateLimitService(redis)
        for (let i = 0; i < 120; i++) await service.assertResourceAllowed('assistant', 'a', assistant)
        await expect(service.assertResourceAllowed('assistant', 'a', assistant)).rejects.toMatchObject({ status: 429 })
        await expect(service.assertResourceAllowed('assistant', 'b', assistant)).resolves.toBeUndefined()
        const key = `xpert:public-chat-session:assistant:a:${assistant}`
        expect(await redis.pTTL(key)).toBeGreaterThan(0)
        expect(await redis.pTTL(key)).toBeLessThanOrEqual(60000)
        await redis.pExpire(key, 1)
        await new Promise((resolve) => setTimeout(resolve, 20))
        await expect(service.assertResourceAllowed('assistant', 'a', assistant)).resolves.toBeUndefined()
        expect(await redis.get(key)).toBe('1')
        expect(await redis.pTTL(key)).toBeGreaterThan(0)
    })
})
