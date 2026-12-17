import { Inject, Injectable, Logger, Optional } from '@nestjs/common'
import { REDIS_CLIENT } from '@xpert-ai/server-core'
import { createHash, randomUUID } from 'node:crypto'
import type { RedisClientType } from 'redis'
import { observeExecution } from './observer'
import { traceEventSchema, type TraceEvent } from './trace.schema'

type TraceRedis = Pick<
    RedisClientType,
    'isReady' | 'get' | 'set' | 'exists' | 'del' | 'eval' | 'lIndex' | 'lRange' | 'lLen'
>
export type TraceScope = {
    tenantId: string
    organizationId?: string | null
    userId: string
    conversationId: string
    threadId: string
}
const digest = (parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
function key(scope: TraceScope) {
    return (
        'xpert:debug:v1:{' +
        digest([scope.tenantId, scope.organizationId ?? '', scope.userId, scope.conversationId, scope.threadId]) +
        '}'
    )
}
// Lua serializes append + quota checks. List offsets are committed cursors, not event times.
// No trimming: a cursor can only fall behind if the entire execution expired.
const append = `
if redis.call('GET',KEYS[4]) ~= ARGV[1] then
  redis.call('SET',KEYS[3],'1','EX',86400)
  return -1
end
local count=redis.call('LLEN',KEYS[1])
local size=tonumber(redis.call('GET',KEYS[2]) or 0)
for i=2,#ARGV do
  local event=ARGV[i]
  if count >= 20000 or size + #event > 8388608 then
    redis.call('SET',KEYS[3],'1','EX',86400)
    break
  end
  count=redis.call('RPUSH',KEYS[1],event)
  size=size+#event
end
redis.call('EXPIRE',KEYS[1],86400)
redis.call('SET',KEYS[2],size,'EX',86400)
return count`

@Injectable()
export class ExecutionTraceStore {
    private readonly logger = new Logger(ExecutionTraceStore.name)
    constructor(@Optional() @Inject(REDIS_CLIENT) private readonly redis?: TraceRedis) {}
    get ready() {
        return !!this.redis?.isReady
    }
    async arm(scope: TraceScope, enabled: boolean) {
        if (!this.redis?.isReady) throw Error('Trace storage unavailable')
        if (enabled) await this.redis.set(key(scope), randomUUID(), { EX: 600 })
        else await this.redis.del(key(scope))
        this.logger.log({ action: enabled ? 'trace.enable' : 'trace.disable', scope: key(scope) })
    }
    async armed(scope: TraceScope) {
        return !!this.redis?.isReady && (await this.redis.exists(key(scope))) === 1
    }
    async observe(scope: TraceScope, root: string, signal?: AbortSignal) {
        const redis = this.redis
        if (!redis?.isReady) return
        let timeout: ReturnType<typeof setTimeout> | undefined
        try {
            const enabled = await Promise.race([
                redis.get(key(scope)),
                new Promise<null>((resolve) => {
                    timeout = setTimeout(() => resolve(null), 50)
                })
            ])
            if (!enabled) return
            const storage = key(scope) + ':' + digest([root])
            let queue: string[] = []
            let flushing = false
            let stopped = false
            let gap = false
            const flush = async () => {
                if (flushing) return
                flushing = true
                try {
                    while (queue.length) {
                        const batch = queue.splice(0, 64)
                        const count = await redis.eval(append, {
                            keys: [storage, storage + ':bytes', storage + ':gap', key(scope)],
                            arguments: [enabled, ...batch]
                        })
                        if (count === -1) {
                            stopped = true
                            queue = []
                            return
                        }
                    }
                    if (gap) await redis.set(storage + ':gap', '1', { EX: 86400 })
                } catch {
                    gap = true
                    this.logger.warn('Execution trace write skipped')
                    void redis.set(storage + ':gap', '1', { EX: 86400 }).catch(() => undefined)
                } finally {
                    flushing = false
                }
            }
            return observeExecution(
                root,
                (event) => {
                    if (stopped) return
                    if (queue.length >= 512) {
                        gap = true
                        return
                    }
                    queue.push(JSON.stringify(event))
                    if (!flushing && queue.length === 1) setTimeout(() => void flush(), 15).unref()
                },
                signal
            )
        } catch {
            return
        } finally {
            clearTimeout(timeout)
        }
    }
    async read(scope: TraceScope, root: string, cursor: number, indices?: number[]) {
        const redis = this.redis
        if (!redis?.isReady) throw Error('Trace storage unavailable')
        const storage = key(scope) + ':' + digest([root])
        const [size, gap] = await Promise.all([redis.lLen(storage), redis.exists(storage + ':gap')])
        const reset = cursor > size
        const start = reset ? 0 : cursor
        const rows = indices
            ? await Promise.all(indices.map((i) => redis.lIndex(storage, i)))
            : size > start
              ? await redis.lRange(storage, start, Math.min(size, start + 128) - 1)
              : []
        const events: TraceEvent[] = []
        for (const row of rows) {
            if (!row) continue
            const event = traceEventSchema.parse(JSON.parse(row))
            if (!indices) delete event.facts
            events.push(event)
        }
        if (indices || !cursor)
            this.logger.log({
                action: indices ? 'trace.detail' : 'trace.read',
                scope: key(scope),
                count: events.length
            })
        return {
            events,
            reset,
            gap: !!gap || events.length !== rows.length,
            cursor: start + rows.length,
            more: !indices && start + rows.length < size
        }
    }
}
