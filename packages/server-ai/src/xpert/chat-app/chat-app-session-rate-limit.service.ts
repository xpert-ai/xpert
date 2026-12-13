// Counters are shared across replicas and expire atomically. Failure to enforce
// a limit must stop issuance before creating visitors or session credentials.
import { HttpException, HttpStatus, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common'
import { REDIS_CLIENT } from '@xpert-ai/server-core'
import { createHash } from 'node:crypto'
import type { RedisClientType } from 'redis'
import { t } from 'i18next'
import { z } from 'zod/v3'

const WINDOW_MS = 60_000
const COUNTER_TIMEOUT_MS = 2_000
const IP_LIMIT = 20
const ASSISTANT_LIMIT = 120
const counterSchema = z.tuple([z.number().int().positive(), z.number().int().nonnegative()])
const CONSUME = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if count == 1 or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`

export class ChatAppSessionRateLimitExceeded extends HttpException {
    constructor(readonly retryAfterSeconds: number) {
        super(
            {
                code: 'public_chat_session_rate_limited',
                message: t('server-ai:Error.PublicChatSessionRateLimited'),
                retryAfterSeconds
            },
            HttpStatus.TOO_MANY_REQUESTS
        )
    }
}

@Injectable()
export class ChatAppSessionRateLimitService {
    constructor(@Inject(REDIS_CLIENT) private readonly redis: Pick<RedisClientType, 'eval'>) {}

    async assertIpAllowed(ip: string) {
        // Express resolves trusted proxies; never trust a raw forwarding header here.
        const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip
        const hash = createHash('sha256').update(normalized).digest('hex')
        await this.consume(`ip:${hash}`, IP_LIMIT)
    }

    async assertAssistantAllowed(tenantId: string, assistantId: string) {
        await this.consume(`assistant:${tenantId}:${assistantId}`, ASSISTANT_LIMIT)
    }

    private async consume(scope: string, limit: number) {
        let result: z.infer<typeof counterSchema>
        let timeout: ReturnType<typeof setTimeout> | undefined
        try {
            result = counterSchema.parse(
                await Promise.race([
                    this.redis.eval(CONSUME, {
                        keys: [`xpert:public-chat-session:${scope}`],
                        arguments: [String(WINDOW_MS)]
                    }),
                    new Promise<never>((_, reject) => {
                        timeout = setTimeout(() => reject(new Error('Counter timeout')), COUNTER_TIMEOUT_MS)
                    })
                ])
            )
        } catch {
            throw new ServiceUnavailableException({
                code: 'public_chat_session_limit_unavailable',
                message: t('server-ai:Error.PublicChatSessionLimitUnavailable')
            })
        } finally {
            clearTimeout(timeout)
        }
        const [count, ttl] = result
        if (count > limit) throw new ChatAppSessionRateLimitExceeded(Math.max(1, Math.ceil(ttl / 1000)))
    }
}
