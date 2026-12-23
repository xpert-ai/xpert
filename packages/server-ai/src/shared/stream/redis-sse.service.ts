import { Inject, Injectable, Logger } from '@nestjs/common'
import { ChatMessageEventTypeEnum, ChatMessageTypeEnum } from '@xpert-ai/contracts'
import { REDIS_CLIENT } from '@xpert-ai/server-core'
import type { RedisClientType } from 'redis'
import { randomUUID } from 'crypto'
import { Observable } from 'rxjs'
import { share } from 'rxjs/operators'
import { APPEND_EVENT_SCRIPT, OPEN_SEGMENT_SCRIPT, producerKey, runStreamKey } from './redis-sse-segment'
import { serializeRunStreamPayload } from './run-stream-payload'
import { replyProof } from './display-snapshot/durable-reply'
import { DisplaySnapshotCapture } from './display-snapshot/display-snapshot.capture'
import {
    DisplaySnapshotScope,
    DisplaySnapshotWriter,
    RunDisplaySnapshotStore
} from './display-snapshot/display-snapshot.store'

const SSE_COMPLETE_EVENT = 'complete'

interface StreamEntry {
    id: string
    data: unknown
}

export interface SseMessageEvent {
    data: unknown
    id?: string
    type?: string
    retry?: number
}

interface CreateSseStreamOptions {
    threadId: string
    runId: string
    lastEventId?: string
    mode: 'create' | 'join'
    owner?: SseConnectionOwnerCandidate
    requireReplayStart?: boolean
    isRunFinished?: () => Promise<boolean>
    snapshotScope?: DisplaySnapshotScope
}

export interface RedisStreamPersistenceTarget {
    transport: 'redis-stream'
    snapshotOwner?: string
    snapshotScope?: DisplaySnapshotScope
    threadId?: string | null
    runId?: string | null
}

export interface ChatStreamPersistenceOptions {
    target?: RedisStreamPersistenceTarget | null
    threadId?: string | null
    runId?: string | null
}

export interface SseConnectionOwnerCandidate {
    mode: 'create' | 'join'
    requestId?: string | null
    userId?: string | null
    ip?: string | null
    forwardedFor?: string | null
    userAgent?: string | null
    origin?: string | null
    referer?: string | null
    method?: string | null
    endpoint?: string | null
    lastEventId?: string | null
}

export interface SseConnectionOwner extends SseConnectionOwnerCandidate {
    connectionId: string
    connectedAt: string
}

@Injectable()
export class RedisSseStreamService {
    readonly #logger = new Logger(RedisSseStreamService.name)

    constructor(
        @Inject(REDIS_CLIENT) private readonly redis: RedisClientType,
        private readonly snapshots: RunDisplaySnapshotStore
    ) {}

    getStreamKey(threadId: string, runId: string) {
        return runStreamKey(threadId, runId)
    }

    getConnectionSetKey(threadId: string, runId: string) {
        return `ai:sse:connections:thread:${threadId}:run:${runId}`
    }

    getConnectionOwnerKey(threadId: string, runId: string, connectionId: string) {
        return `ai:sse:connection:thread:${threadId}:run:${runId}:${connectionId}`
    }

    private segmentKey(threadId: string, runId: string) {
        return `ai:sse:segment:thread:${threadId}:run:${runId}`
    }

    async appendEvent(
        threadId: string,
        runId: string,
        data: unknown,
        protectedTail = false,
        producerId?: string,
        proof?: string,
        previous?: string
    ) {
        const maxLen = this.getStreamMaxLen() * (protectedTail ? 4 : 1)
        const ttlSeconds = this.getStreamTtlSeconds()

        try {
            const persistedData = serializeRunStreamPayload(data)
            const payload = JSON.stringify(persistedData ?? null)
            const args = [String(maxLen), payload, String(ttlSeconds)]
            if (producerId) args.push(producerId, this.isCompletePayload(data) ? SSE_COMPLETE_EVENT : '')
            if (proof) {
                if (!producerId) args.push('', '')
                args.push(proof, previous ?? '')
            }
            const script = !producerId && isStreamStart(data) ? OPEN_SEGMENT_SCRIPT : APPEND_EVENT_SCRIPT
            const id = await this.redis.eval(script, {
                keys: [
                    this.getStreamKey(threadId, runId),
                    this.segmentKey(threadId, runId),
                    producerKey(threadId, runId)
                ],
                arguments: args
            })
            return typeof id === 'string' ? id : null
        } catch (error) {
            this.#logger.warn(`Failed to append SSE event: ${error}`)
            return null
        }
    }

    async appendCompleteEvent(threadId: string, runId: string, payload?: Record<string, unknown>) {
        return this.appendEvent(threadId, runId, { ...(payload ?? {}), type: SSE_COMPLETE_EVENT })
    }

    wrapChatStream(
        stream: Observable<MessageEvent>,
        options?: ChatStreamPersistenceOptions | null
    ): Observable<MessageEvent> {
        const target = options?.target
        if (target?.transport !== 'redis-stream') {
            return stream
        }

        const threadId = this.normalizeId(target.threadId) ?? this.normalizeId(options?.threadId)
        const runId = this.normalizeId(target.runId) ?? this.normalizeId(options?.runId)
        if (!threadId || !runId) {
            this.#logger.warn('Skip chat stream persistence because threadId or runId is missing')
            return stream
        }

        // One producer, ordered durable writes, completion only after the last write.
        // Observers can leave without cancelling the admitted model execution.
        return new Observable<MessageEvent>((subscriber) => {
            let failed = false
            let writer: DisplaySnapshotWriter | null = null
            let revision = 0
            let lastWrittenId: string | null = null
            let savedRevision = 0
            let retryClaimAt = 0
            let flushPending = false
            const protectedTail = Boolean(target.snapshotOwner && target.snapshotScope)
            const proof = protectedTail
                ? replyProof(target.snapshotScope, threadId, runId, target.snapshotOwner)
                : undefined
            const interval = 5000
            const capture = new DisplaySnapshotCapture(interval)
            let deliveryClosed = false
            let producerId: string | null = null
            const append = (data: unknown) => {
                if (!producerId) return null
                return proof
                    ? this.appendEvent(threadId, runId, data, protectedTail, producerId, proof)
                    : this.appendEvent(threadId, runId, data, protectedTail, producerId)
            }
            const claimWriter = async () => {
                if (!producerId || !protectedTail || writer || Date.now() < retryClaimAt) return
                retryClaimAt = Infinity
                try {
                    writer = await this.snapshots.begin(
                        target.snapshotScope,
                        threadId,
                        runId,
                        target.snapshotOwner,
                        producerId
                    )
                } catch {
                    retryClaimAt = Date.now() + 1000
                    this.#logger.warn('Display snapshot initialization failed; retaining the bounded uncovered tail')
                }
            }
            const saveDisplay = async (
                display: ReturnType<DisplaySnapshotCapture['capture']>,
                version: number,
                id: string | null
            ) => {
                if (deliveryClosed || !display || !id || failed || version <= savedRevision) return
                await claimWriter()
                if (!writer) return
                try {
                    const saved = await this.snapshots.save(writer, version, id, display)
                    if (saved) {
                        savedRevision = version
                        await this.trimCoveredEvents(threadId, runId, id)
                    }
                } catch {
                    this.#logger.warn('Display snapshot persistence failed; retaining the bounded uncovered tail')
                }
            }
            let writes = (async () => {
                const start = { type: 'stream_start' }
                if (proof) {
                    const previous = await this.redis.get(producerKey(threadId, runId))
                    if (!(await this.snapshots.canOpen(target.snapshotScope, threadId, runId, target.snapshotOwner))) {
                        failed = true
                        return
                    }
                    producerId = await this.appendEvent(threadId, runId, start, true, undefined, proof, previous)
                } else {
                    producerId = await this.appendEvent(threadId, runId, start, protectedTail)
                }
                failed ||= !producerId
                await claimWriter()
                // If begin returned no row, the owner changed during admission.
                // A failed optional projection can still be recovered from stream_start.
                if (proof && !writer && retryClaimAt === Infinity) failed = true
            })().catch(() => {
                failed = true
                this.#logger.warn('SSE segment admission failed')
            })
            const closeDelivery = async () => {
                if (deliveryClosed) return
                deliveryClosed = true
                if (flushTimer) clearInterval(flushTimer)
                await append({ type: 'stream_resync' })
                await append({ type: SSE_COMPLETE_EVENT })
                // A transport outage is not a graph-end receipt. Keep the admission
                // subscriber attached until the original execution actually finishes.
            }
            const enqueue = (data: unknown, event?: MessageEvent) => {
                if (deliveryClosed) return
                let snapshot: unknown
                let display: ReturnType<DisplaySnapshotCapture['capture']> = null
                const eventRevision = ++revision
                try {
                    snapshot = JSON.parse(JSON.stringify(serializeRunStreamPayload(data) ?? null))
                    display = protectedTail ? capture.capture(snapshot) : null
                } catch {
                    failed = true
                    this.#logger.warn('SSE event could not be serialized; readers will reconcile committed messages')
                    writes = writes.then(() => {
                        if (proof || !producerId) return closeDelivery()
                        if (event) subscriber.next(event)
                    })
                    return
                }
                writes = writes.then(async () => {
                    if (deliveryClosed) return
                    if (!producerId || (proof && failed)) return closeDelivery()
                    const id = await append(snapshot)
                    if (proof && !id) {
                        this.#logger.warn('Redis reply append failed or producer fenced. Closing delivery.')
                        return closeDelivery()
                    }
                    failed ||= !id
                    lastWrittenId = id
                    await saveDisplay(display, eventRevision, id)
                    if (event) subscriber.next(event)
                })
            }
            // A quiet long-running tool still gets its last display saved after a transient DB outage.
            // Capture now, then queue the write after exactly the events represented by this projection.
            const flushTimer = protectedTail
                ? setInterval(() => {
                      if (flushPending || revision <= savedRevision) return
                      let display: ReturnType<DisplaySnapshotCapture['capture']>
                      try {
                          display = capture.capture({ type: 'complete' })
                      } catch {
                          return
                      }
                      const version = revision
                      flushPending = true
                      writes = writes
                          .then(() => saveDisplay(display, version, lastWrittenId))
                          .finally(() => {
                              flushPending = false
                          })
                  }, interval)
                : null
            flushTimer?.unref()
            const finish = (error?: unknown) => {
                if (flushTimer) clearInterval(flushTimer)
                // Completion is also a synchronous boundary; drain the final coalesced text before closing the transport.
                let finalDisplay: ReturnType<DisplaySnapshotCapture['capture']> = null
                try {
                    finalDisplay = protectedTail ? capture.capture({ type: 'complete' }) : null
                } catch {
                    failed = true
                }
                const finalRevision = ++revision
                writes = writes
                    .then(async () => {
                        if (!producerId || (proof && failed)) await closeDelivery()
                        if (deliveryClosed) {
                            subscriber.error(error ?? new Error('Unable to confirm durable reply delivery'))
                            return
                        }
                        await saveDisplay(finalDisplay, finalRevision, lastWrittenId)
                        if (failed) await append({ type: 'stream_resync' })
                        await append({ type: SSE_COMPLETE_EVENT })
                        if (error) subscriber.error(error)
                        else subscriber.complete()
                    })
                    .catch((error) => subscriber.error(error))
            }
            stream.subscribe({
                next: (event) => enqueue(event.data, event),
                error: (error) => {
                    enqueue({
                        type: ChatMessageTypeEnum.EVENT,
                        event: ChatMessageEventTypeEnum.ON_ERROR,
                        data: { error: this.getErrorMessage(error) }
                    })
                    finish(error)
                },
                complete: () => finish()
            })
        }).pipe(share({ resetOnComplete: false, resetOnError: false, resetOnRefCountZero: false }))
    }

    async createSseStream(options: CreateSseStreamOptions) {
        const { threadId, runId } = options
        const streamKey = this.getStreamKey(threadId, runId)
        // POST registers before subscribing. Its private lower bound must not move any other reader.
        const beforeCreate = options.mode === 'create' ? ((await this.readTail(streamKey))?.id ?? '0-0') : undefined
        const connectionSetKey = this.getConnectionSetKey(threadId, runId)
        const connectionTtl = this.getConnectionTtlMs()
        const connectionId = randomUUID()
        const ownerKey = this.getConnectionOwnerKey(threadId, runId, connectionId)
        const owner = this.buildConnectionOwner(connectionId, options)
        await this.persistConnectionOwner(connectionSetKey, ownerKey, owner, connectionTtl)

        const stream = new Observable<SseMessageEvent>((subscriber) => {
            let active = true
            let readClient: RedisClientType | null = null
            let lastId: string
            let awaitingStart = options.mode === 'create'
            const readBlockMs = this.getReadBlockMs()
            const readCount = this.getReadCount()

            const emitEntry = (entry: StreamEntry) => {
                if (!active) return true
                // A previous writer may drain (or be closed atomically) between POST registration
                // and our start. Bind to the first new marker, even if another resume is already queued.
                lastId = entry.id
                if (awaitingStart) {
                    if (!isStreamStart(entry.data)) return false
                    awaitingStart = false
                }
                const isComplete = this.isCompletePayload(entry.data)
                const message: SseMessageEvent = {
                    id: entry.id,
                    data: entry.data,
                    ...(isComplete ? { type: SSE_COMPLETE_EVENT } : {})
                }
                subscriber.next(message)
                if (isComplete) {
                    active = false
                    subscriber.complete()
                    return true
                }
                return false
            }

            const refreshInterval = setInterval(
                () => {
                    this.refreshConnectionOwner(ownerKey, connectionSetKey, connectionTtl).catch((err) => {
                        this.#logger.warn(`Failed to refresh SSE connection metadata: ${err}`)
                    })
                },
                Math.max(Math.floor(connectionTtl / 2), 1000)
            )

            const run = async () => {
                try {
                    readClient = await this.createReadClient()
                    if (!active) {
                        this.closeReadClient(readClient)
                        readClient = null
                        return
                    }
                    const client = readClient ?? this.redis
                    let checkedAt = 0
                    let finished = false
                    const checkAccess = async () => {
                        if (options.isRunFinished && Date.now() - checkedAt >= 2000) {
                            finished = await options.isRunFinished()
                            checkedAt = Date.now()
                        }
                        return finished
                    }
                    await checkAccess()
                    // Discovery can expose a running resume while Redis still ends at the previous
                    // completion. Wait for the handover or a confirmed terminal state before replay.
                    if (options.mode === 'join' && options.requireReplayStart && options.isRunFinished && !finished) {
                        const tail = await this.readTail(streamKey)
                        if (tail && this.isCompletePayload(tail.data)) {
                            while (active && !(await checkAccess())) {
                                if ((await this.readNewEntries(client, streamKey, tail.id, 1, readBlockMs)).length)
                                    break
                            }
                            if (!active) return
                        }
                    }
                    const readJoinCursor = async () =>
                        this.joinCursor(
                            options.lastEventId,
                            (await this.redis.get(this.segmentKey(threadId, runId))) ?? '0-0'
                        )
                    let startId = beforeCreate ?? (await readJoinCursor())
                    lastId = startId
                    const resync = () => {
                        subscriber.next({
                            data: { type: 'stream_resync', ...(options.snapshotScope ? { retryable: !finished } : {}) }
                        })
                        subscriber.next({ type: SSE_COMPLETE_EVENT, data: { type: SSE_COMPLETE_EVENT } })
                        subscriber.complete()
                        active = false
                    }
                    const repairGap = async (): Promise<boolean> => {
                        const first = (await this.readRange(client, streamKey, '0-0', 1))[0]
                        const missing = first
                            ? lastId !== '0-0'
                                ? compareStreamIds(first.id, lastId) > 0
                                : !isStreamStart(first.data)
                            : true
                        if (!missing) return true
                        if (options.snapshotScope) {
                            const saved = await this.snapshots.read(options.snapshotScope, threadId, runId)
                            if (saved && compareStreamIds(saved.cursor, startId) >= 0) {
                                // Retain the cursor entry itself as the continuity anchor; never infer adjacent Redis ids.
                                const anchor = (await client.sendCommand([
                                    'XRANGE',
                                    streamKey,
                                    saved.cursor,
                                    saved.cursor,
                                    'COUNT',
                                    '1'
                                ])) as unknown[]
                                const continuous = Boolean(anchor?.length)
                                subscriber.next({
                                    id: saved.cursor,
                                    data: { type: 'stream_snapshot', snapshot: saved, continuous }
                                })
                                lastId = saved.cursor
                                if (continuous) return true
                            }
                        }
                        // Discovery can observe admission before the producer writes stream_start.
                        // An initial reader waits on XREAD; a lost cursor still requires resync.
                        if (first || finished || (options.snapshotScope && lastId !== '0-0')) {
                            resync()
                            return false
                        }
                        return true
                    }
                    while (active && lastId !== '$') {
                        const replayEntries = await this.readRange(client, streamKey, lastId, readCount)
                        // A handover during the initial XRANGE can leave a complete old batch in memory.
                        // Once delivery starts the reader stays on its segment until its own completion.
                        if (options.mode === 'join' && options.requireReplayStart) {
                            const current = await readJoinCursor()
                            if (current !== startId) {
                                startId = lastId = current
                                await checkAccess()
                                continue
                            }
                        }
                        if (options.requireReplayStart && !(await repairGap())) return
                        for (const entry of replayEntries) {
                            if (!active) return
                            if (compareStreamIds(entry.id, lastId) <= 0) continue
                            if (emitEntry(entry)) {
                                return
                            }
                        }
                        break
                    }

                    while (active) {
                        await checkAccess()
                        if (options.requireReplayStart && !(await repairGap())) return
                        let entries = await this.readNewEntries(client, streamKey, lastId, readCount, readBlockMs)
                        if (!entries.length) {
                            if (!(await checkAccess())) continue
                            // The final write can race the XREAD timeout or the terminal status read.
                            entries = await this.readRange(client, streamKey, lastId, readCount)
                            if (!entries.length) {
                                resync()
                                return
                            }
                        }
                        if (options.requireReplayStart && !(await repairGap())) return
                        for (const entry of entries) {
                            if (!active) return
                            if (compareStreamIds(entry.id, lastId) <= 0) continue
                            if (emitEntry(entry)) {
                                return
                            }
                        }
                    }
                } catch (error) {
                    if (active) {
                        subscriber.error(error)
                    }
                }
            }

            run()

            return () => {
                active = false
                clearInterval(refreshInterval)
                this.closeReadClient(readClient)
                this.releaseConnection(threadId, runId, connectionId).catch((err) => {
                    this.#logger.warn(`Failed to release SSE connection metadata: ${err}`)
                })
            }
        })

        return { connectionId, owner, ttlMs: connectionTtl, stream }
    }

    private async trimCoveredEvents(threadId: string, runId: string, cursor: string) {
        await this.redis.eval(
            `
            if redis.call('XLEN', KEYS[1]) > tonumber(ARGV[1]) then
                return redis.call('XTRIM', KEYS[1], 'MINID', '=', ARGV[2])
            end
            return 0`,
            { keys: [this.getStreamKey(threadId, runId)], arguments: [String(this.getStreamMaxLen()), cursor] }
        )
    }

    async releaseConnection(threadId: string, runId: string, connectionId: string) {
        const connectionSetKey = this.getConnectionSetKey(threadId, runId)
        const ownerKey = this.getConnectionOwnerKey(threadId, runId, connectionId)
        return this.releaseConnectionByKey(ownerKey, connectionSetKey, connectionId)
    }

    private async createReadClient(): Promise<RedisClientType | null> {
        if (typeof this.redis.duplicate !== 'function') {
            return null
        }

        try {
            const client = this.redis.duplicate()
            await client.connect()
            return client
        } catch (error) {
            this.#logger.warn(`Failed to create dedicated SSE read client: ${error}`)
            return null
        }
    }

    private closeReadClient(client: RedisClientType | null) {
        if (!client) {
            return
        }
        client.quit().catch((error) => {
            this.#logger.warn(`Failed to close dedicated SSE read client: ${error}`)
        })
    }

    private async readRange(
        client: RedisClientType,
        streamKey: string,
        lastId: string,
        count: number
    ): Promise<StreamEntry[]> {
        const rangeArgs = ['XRANGE', streamKey, `(${lastId}`, '+', 'COUNT', `${count}`]
        const response = (await client.sendCommand(rangeArgs)) as Array<[string, string[]]> | null
        if (!response || response.length === 0) {
            return []
        }
        return response.map(([id, fields]) => ({ id, data: this.extractData(fields) }))
    }

    private async readNewEntries(
        client: RedisClientType,
        streamKey: string,
        lastId: string,
        count: number,
        blockMs: number
    ): Promise<StreamEntry[]> {
        const args = ['XREAD', 'COUNT', `${count}`, 'BLOCK', `${blockMs}`, 'STREAMS', streamKey, lastId]
        const response = (await client.sendCommand(args)) as Array<[string, Array<[string, string[]]>]> | null
        if (!response || response.length === 0) {
            return []
        }

        const [, entries] = response[0] ?? []
        if (!entries) {
            return []
        }

        return entries.map(([id, fields]) => ({ id, data: this.extractData(fields) }))
    }

    private extractData(fields: string[]) {
        let raw: string | null = null
        for (let i = 0; i < fields.length; i += 2) {
            if (fields[i] === 'data') {
                raw = fields[i + 1]
                break
            }
        }
        if (!raw) {
            return null
        }
        try {
            return serializeRunStreamPayload(JSON.parse(raw))
        } catch (error) {
            return raw
        }
    }

    private isCompletePayload(data: unknown) {
        return typeof data === 'object' && data !== null && (data as { type?: string }).type === SSE_COMPLETE_EVENT
    }

    private async readTail(streamKey: string): Promise<StreamEntry | undefined> {
        const entries = (await this.redis.sendCommand(['XREVRANGE', streamKey, '+', '-', 'COUNT', '1'])) as Array<
            [string, string[]]
        > | null
        const entry = entries?.[0]
        return entry ? { id: entry[0], data: this.extractData(entry[1]) } : undefined
    }

    private joinCursor(lastEventId: string | undefined, segmentStart: string): string {
        const requested = lastEventId?.trim()
        if (!requested) return segmentStart
        if (!/^\d+-\d+$/.test(requested)) return requested
        const [requestedMs, requestedSeq] = requested.split('-').map(BigInt)
        const [startMs, startSeq] = segmentStart.split('-').map(BigInt)
        return requestedMs < startMs || (requestedMs === startMs && requestedSeq < startSeq) ? segmentStart : requested
    }

    private normalizeId(value: string | null | undefined) {
        const normalized = value?.trim()
        return normalized ? normalized : null
    }

    private getErrorMessage(error: unknown) {
        if (error instanceof Error) {
            return error.message
        }
        if (typeof error === 'string') {
            return error
        }
        return 'Unknown chat stream persistence error'
    }

    private buildConnectionOwner(connectionId: string, options: CreateSseStreamOptions): SseConnectionOwner {
        const owner = options.owner ?? { mode: options.mode }
        return {
            connectionId,
            connectedAt: new Date().toISOString(),
            mode: owner.mode ?? options.mode,
            requestId: this.normalizeOwnerValue(owner.requestId),
            userId: this.normalizeOwnerValue(owner.userId),
            ip: this.normalizeOwnerValue(owner.ip),
            forwardedFor: this.normalizeOwnerValue(owner.forwardedFor),
            userAgent: this.normalizeOwnerValue(owner.userAgent),
            origin: this.normalizeOwnerValue(owner.origin),
            referer: this.normalizeOwnerValue(owner.referer),
            method: this.normalizeOwnerValue(owner.method),
            endpoint: this.normalizeOwnerValue(owner.endpoint),
            lastEventId: this.normalizeOwnerValue(owner.lastEventId)
        }
    }

    private normalizeOwnerValue(value?: string | null) {
        const normalized = value?.trim()
        return normalized ? normalized : null
    }

    private async persistConnectionOwner(
        connectionSetKey: string,
        ownerKey: string,
        owner: SseConnectionOwner,
        ttl: number
    ) {
        try {
            await this.redis.set(ownerKey, JSON.stringify(owner), { PX: ttl })
            await this.redis.sendCommand(['SADD', connectionSetKey, owner.connectionId])
            await this.redis.pExpire(connectionSetKey, ttl)
        } catch (error) {
            this.#logger.warn(`Failed to persist SSE connection metadata: ${error}`)
        }
    }

    private async refreshConnectionOwner(ownerKey: string, connectionSetKey: string, ttl: number) {
        await this.redis.pExpire(ownerKey, ttl)
        await this.redis.pExpire(connectionSetKey, ttl)
    }

    private async releaseConnectionByKey(ownerKey: string, connectionSetKey: string, connectionId: string) {
        const script = `
			redis.call("del", KEYS[1])
			redis.call("srem", KEYS[2], ARGV[1])
			return 1
		`
        const result = await this.redis.eval(script, { keys: [ownerKey, connectionSetKey], arguments: [connectionId] })
        return result === 1
    }

    private getStreamMaxLen() {
        return Number(process.env.AI_SSE_STREAM_MAXLEN ?? 10000)
    }

    private getStreamTtlSeconds() {
        return Number(process.env.AI_SSE_STREAM_TTL_SECONDS ?? 86400)
    }

    private getConnectionTtlMs() {
        return Number(process.env.AI_SSE_LOCK_TTL_MS ?? 30000)
    }

    private getReadBlockMs() {
        return Number(process.env.AI_SSE_READ_BLOCK_MS ?? 200)
    }

    private getReadCount() {
        return Number(process.env.AI_SSE_READ_COUNT ?? 500)
    }
}

function isStreamStart(value: unknown) {
    return !!value && typeof value === 'object' && 'type' in value && value.type === 'stream_start'
}
function compareStreamIds(a: string, b: string) {
    const [aTime, aSeq] = a.split('-').map(BigInt),
        [bTime, bSeq] = b.split('-').map(BigInt)
    return aTime === bTime ? (aSeq > bSeq ? 1 : aSeq < bSeq ? -1 : 0) : aTime > bTime ? 1 : -1
}
