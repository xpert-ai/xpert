import { DataSource } from 'typeorm'
import { RunDisplaySnapshotStore } from './display-snapshot/display-snapshot.store'
import { DisplaySnapshotCapture } from './display-snapshot/display-snapshot.capture'
import { ChatMessageEventTypeEnum, ChatMessageTypeEnum, filterMessageText } from '@xpert-ai/contracts'
import { lastValueFrom, of, Subject, tap, throwError, toArray } from 'rxjs'
import { RedisSseStreamService } from './redis-sse.service'

describe('RedisSseStreamService', () => {
    const streamKeys = [
        'ai:sse:thread:thread-1:run:run-1',
        'ai:sse:segment:thread:thread-1:run:run-1',
        'ai:sse:producer:thread:thread-1:run:run-1'
    ]

    it('does not accumulate frozen timer snapshots behind a slow database write', async () => {
        jest.useFakeTimers()
        const source = new Subject<MessageEvent>()
        let release!: () => void
        const blocked = new Promise<void>((resolve) => {
            release = resolve
        })
        const store = new RunDisplaySnapshotStore(new DataSource({ type: 'postgres' }))
        jest.spyOn(store, 'canOpen').mockResolvedValue(true)
        jest.spyOn(store, 'begin').mockResolvedValue({
            tenantId: 'tenant',
            threadId: 'thread',
            runId: 'run',
            segmentId: 'segment',
            owner: 'v2.owner.claim',
            startedAt: 'now'
        })
        const save = jest.spyOn(store, 'save').mockImplementation(async () => {
            await blocked
            return null
        })
        const capture = jest.spyOn(DisplaySnapshotCapture.prototype, 'capture')
        const service = new RedisSseStreamService(createRedisMock() as never, store)
        jest.spyOn(service, 'appendEvent').mockResolvedValue('1-0')
        const done = lastValueFrom(
            service
                .wrapChatStream(source, {
                    target: {
                        transport: 'redis-stream',
                        threadId: 'thread',
                        runId: 'run',
                        snapshotOwner: 'v2.owner.claim',
                        snapshotScope: { tenantId: 'tenant' }
                    }
                })
                .pipe(toArray())
        )
        try {
            source.next({
                data: {
                    type: 'event',
                    event: 'on_message_start',
                    data: { id: 'ai', role: 'ai', executionId: 'run', content: 'saved prefix' }
                }
            } as MessageEvent)
            await jest.advanceTimersByTimeAsync(0)
            expect(save).toHaveBeenCalledTimes(1)
            await jest.advanceTimersByTimeAsync(5000)
            expect(capture).toHaveBeenCalledTimes(2)
            source.next({ data: { type: 'message', data: ' tail' } } as MessageEvent)
            source.complete()
            release()
            await done
            expect(filterMessageText(save.mock.calls.at(-1)?.[3].messages[0].content)).toBe('saved prefix tail')
        } finally {
            release()
            source.complete()
            jest.restoreAllMocks()
            jest.useRealTimers()
        }
    })

    it('removes provider costs when reconnecting to a stream recorded before the public DTO changed', async () => {
        const redis = createRedisMock()
        const entries = [
            {
                type: ChatMessageTypeEnum.EVENT,
                event: ChatMessageEventTypeEnum.ON_AGENT_END,
                data: { id: 'old', currency: 'USD', totalPrice: 2, chargedPoints: 0 }
            },
            {
                type: ChatMessageTypeEnum.EVENT,
                event: ChatMessageEventTypeEnum.ON_CHAT_EVENT,
                data: { type: 'thread_context_usage', usage: { inputTokens: 18, totalPrice: 2, currency: 'USD' } }
            },
            { type: 'complete' }
        ]
        redis.sendCommand.mockImplementation(async (args: string[]) =>
            args[0] === 'XRANGE' ? entries.map((entry, i) => [`${i + 1}-0`, ['data', JSON.stringify(entry)]]) : []
        )
        const service = new RedisSseStreamService(redis as never, undefined as never)
        const replay = await service.createSseStream({ threadId: 'thread', runId: 'old', mode: 'join' })
        const events = await lastValueFrom(replay.stream.pipe(toArray()))
        expect(events[0].data).toMatchObject({ data: { id: 'old', chargedPoints: 0 } })
        expect(events[1].data).toMatchObject({ data: { usage: { inputTokens: 18 } } })
        expect(JSON.stringify(events)).not.toMatch(/totalPrice|currency/)
    })

    it.each([0, 3 * 60 * 60 * 1000])(
        'starts a resumed stream after old completion markers following a %s ms pause',
        async (pauseMs) => {
            const redis = createRedisMock()
            const oldId = `${Date.now() - pauseMs}-0`
            const offset = (n: number) => `${Number(oldId.split('-')[0]) + n}-0`
            const startId = offset(2)
            const nextId = offset(3)
            const endId = offset(4)
            const entries: Array<[string, string[]]> = [[oldId, ['data', JSON.stringify({ type: 'complete' })]]]
            redis.sendCommand.mockImplementation(async (args: string[]) => {
                if (args[0] === 'XREVRANGE') return entries.slice(-1)
                if (args[0] === 'XRANGE') {
                    const cursor = Number(args[2].slice(1).split('-')[0])
                    return entries.filter(([id]) => Number(id.split('-')[0]) > cursor)
                }
                return 1
            })
            // New events arrive after the cursor is captured, before the reader subscribes.
            redis.set.mockImplementation(async (key: string) => {
                if (key.includes(':connection:')) {
                    entries.push([offset(1), ['data', JSON.stringify({ type: 'complete' })]])
                    entries.push([startId, ['data', JSON.stringify({ type: 'stream_start' })]])
                    entries.push([nextId, ['data', JSON.stringify({ type: 'message', data: 'resumed output' })]])
                    entries.push([endId, ['data', JSON.stringify({ type: 'complete' })]])
                    entries.push([offset(5), ['data', JSON.stringify({ type: 'stream_start' })]])
                    redis.get.mockResolvedValue(endId)
                }
                return 'OK'
            })
            const service = new RedisSseStreamService(redis as never, undefined as never)
            const resumed = await service.createSseStream({
                threadId: 'thread',
                runId: 'same-run',
                mode: 'create',
                lastEventId: '0-0'
            })
            const events = await lastValueFrom(resumed.stream.pipe(toArray()))
            expect(events.map((e) => e.id)).toEqual([startId, nextId, endId])
            expect(events[1].data).toEqual({ type: 'message', data: 'resumed output' })
            expect(redis.set.mock.calls.map(([key]) => key)).not.toContain('ai:sse:segment:thread:thread:run:same-run')
            expect(redis.sendCommand).toHaveBeenCalledWith([
                'XRANGE',
                service.getStreamKey('thread', 'same-run'),
                `(${oldId}`,
                '+',
                'COUNT',
                '500'
            ])
        }
    )

    it('captures 0-0 for a new run without dropping its first event', async () => {
        const redis = createRedisMock()
        redis.sendCommand.mockImplementation(async (args: string[]) => {
            if (args[0] === 'XREVRANGE') return []
            if (args[0] === 'XRANGE')
                return [
                    ['1-0', ['data', JSON.stringify({ type: 'stream_start' })]],
                    ['2-0', ['data', JSON.stringify({ type: 'complete' })]]
                ]
            return 1
        })
        const service = new RedisSseStreamService(redis as never, undefined as never)
        const created = await service.createSseStream({ threadId: 'thread', runId: 'new-run', mode: 'create' })
        expect((await lastValueFrom(created.stream.pipe(toArray()))).map((e) => e.id)).toEqual(['1-0', '2-0'])
        expect(redis.sendCommand).toHaveBeenCalledWith([
            'XRANGE',
            service.getStreamKey('thread', 'new-run'),
            '(0-0',
            '+',
            'COUNT',
            '500'
        ])
    })

    it.each([undefined, '1-0', '5-1', '6-0'])(
        'reconnects within the latest segment for cursor %s',
        async (requested) => {
            const redis = createRedisMock()
            redis.get.mockResolvedValue('5-1')
            redis.sendCommand.mockImplementation(async (args: string[]) => {
                if (args[0] === 'XRANGE') return [['7-0', ['data', JSON.stringify({ type: 'complete' })]]]
                return 1
            })
            const service = new RedisSseStreamService(redis as never, undefined as never)
            const joined = await service.createSseStream({
                threadId: 'thread',
                runId: 'run',
                mode: 'join',
                lastEventId: requested
            })
            await lastValueFrom(joined.stream.pipe(toArray()))
            expect(redis.get).toHaveBeenCalledWith('ai:sse:segment:thread:thread:run:run')
            expect(redis.sendCommand).toHaveBeenCalledWith([
                'XRANGE',
                service.getStreamKey('thread', 'run'),
                `(${requested === '6-0' ? '6-0' : '5-1'}`,
                '+',
                'COUNT',
                '500'
            ])
        }
    )

    it('waits for the newly admitted producer when discovery precedes the second stream_start', async () => {
        const redis = createRedisMock()
        const row = (id: string, type: string) => [id, ['data', JSON.stringify({ type })]]
        const previous = [row('1-0', 'stream_start'), row('2-0', 'complete')]
        const resumed = [row('3-0', 'stream_start'), row('4-0', 'message'), row('5-0', 'complete')]
        redis.get.mockResolvedValue('0-0')
        redis.sendCommand.mockImplementation(async ([command, key, low]: string[]) => {
            if (command === 'XREVRANGE') return previous.slice(-1)
            if (command === 'XREAD') {
                redis.get.mockResolvedValue('2-0')
                return [[key, resumed.slice(0, 1)]]
            }
            if (command === 'XRANGE') return low === '(2-0' ? resumed : previous
            return 1
        })
        const service = new RedisSseStreamService(redis as never, undefined as never)
        const reader = await service.createSseStream({
            mode: 'join',
            requireReplayStart: true,
            threadId: 'thread',
            runId: 'run',
            isRunFinished: async () => false
        })
        const events = await lastValueFrom(reader.stream.pipe(toArray()))
        expect(events.map((entry) => entry.id)).toEqual(['3-0', '4-0', '5-0'])
        expect(redis.set.mock.calls.map(([key]) => key)).not.toContain('ai:sse:segment:thread:thread:run:run')
    })

    it('restarts a join if the segment changes during the first range read', async () => {
        const redis = createRedisMock()
        const row = (id: string, type: string) => [id, ['data', JSON.stringify({ type })]]
        const previous = [row('1-0', 'stream_start'), row('2-0', 'complete')]
        const resumed = [row('3-0', 'stream_start'), row('4-0', 'complete')]
        redis.get.mockResolvedValue('0-0')
        redis.sendCommand.mockImplementation(async ([command, , low, , , count]: string[]) => {
            if (command !== 'XRANGE') return []
            if (count === '1') return previous.slice(0, 1)
            redis.get.mockResolvedValue('2-0')
            return low === '(2-0' ? resumed : previous
        })
        const service = new RedisSseStreamService(redis as never, undefined as never)
        const reader = await service.createSseStream({
            mode: 'join',
            requireReplayStart: true,
            threadId: 'thread',
            runId: 'run'
        })
        const events = await lastValueFrom(reader.stream.pipe(toArray()))
        expect(events.map((entry) => entry.id)).toEqual(['3-0', '4-0'])
    })

    it('drains the final POST event when a blocking read times out just before completion', async () => {
        const redis = createRedisMock()
        let timedOut = false
        redis.sendCommand.mockImplementation(async ([command]: string[]) => {
            if (command === 'XREAD') timedOut = true
            if (command !== 'XRANGE') return []
            return timedOut
                ? [['2-0', ['data', '{"type":"complete"}']]]
                : [['1-0', ['data', '{"type":"stream_start"}']]]
        })
        const service = new RedisSseStreamService(redis as never, undefined as never)
        const reader = await service.createSseStream({
            mode: 'create',
            threadId: 'thread',
            runId: 'run',
            isRunFinished: async () => true
        })
        const events = await lastValueFrom(reader.stream.pipe(toArray()))
        expect(events.map((entry) => entry.id)).toEqual(['1-0', '2-0'])
    })

    it('does not fall back to unguarded writes or leave POST waiting when opening Redis fails', async () => {
        const redis = createRedisMock()
        redis.sendCommand.mockResolvedValue([])
        redis.eval.mockRejectedValueOnce(new Error('Redis unavailable')).mockResolvedValue(1)
        const service = new RedisSseStreamService(redis as never, undefined as never)
        const reader = await service.createSseStream({
            mode: 'create',
            threadId: 'thread',
            runId: 'run',
            isRunFinished: async () => true
        })
        const event = new MessageEvent('message', { data: { type: 'message', data: 'locally observed' } })
        const source = service.wrapChatStream(of(event), {
            target: { transport: 'redis-stream', threadId: 'thread', runId: 'run' }
        })
        const delivered = jest.fn()
        await expect(lastValueFrom(source.pipe(tap(delivered)))).rejects.toThrow(
            'Unable to confirm durable reply delivery'
        )
        expect(delivered).not.toHaveBeenCalled()
        expect(redis.eval).toHaveBeenCalledTimes(1)
        const events = await lastValueFrom(reader.stream.pipe(toArray()))
        expect(events.map((entry) => entry.data)).toEqual([{ type: 'stream_resync' }, { type: 'complete' }])
    })

    it('stores per-connection owner metadata when creating stream readers', async () => {
        const redis = createRedisMock()
        redis.set.mockResolvedValue('OK')
        redis.sendCommand.mockResolvedValue(1)

        const service = new RedisSseStreamService(redis as never, undefined as never)
        const first = await service.createSseStream({
            threadId: 'thread-1',
            runId: 'run-1',
            mode: 'join',
            owner: {
                mode: 'join',
                requestId: 'req-1',
                userId: 'user-1',
                userAgent: 'chatkit'
            }
        })
        const second = await service.createSseStream({
            threadId: 'thread-1',
            runId: 'run-1',
            mode: 'join',
            owner: {
                mode: 'join',
                requestId: 'req-2',
                userId: 'user-2',
                userAgent: 'chatkit'
            }
        })

        expect(first.connectionId).toBeTruthy()
        expect(second.connectionId).toBeTruthy()
        expect(first.connectionId).not.toBe(second.connectionId)
        expect(redis.set).toHaveBeenCalledWith(
            `ai:sse:connection:thread:thread-1:run:run-1:${first.connectionId}`,
            expect.stringContaining('"userAgent":"chatkit"'),
            { PX: 30000 }
        )
        expect(redis.set).toHaveBeenCalledWith(
            `ai:sse:connection:thread:thread-1:run:run-1:${second.connectionId}`,
            expect.stringContaining('"requestId":"req-2"'),
            { PX: 30000 }
        )
        expect(redis.sendCommand).toHaveBeenCalledWith([
            'SADD',
            'ai:sse:connections:thread:thread-1:run:run-1',
            first.connectionId
        ])
        expect(redis.sendCommand).toHaveBeenCalledWith([
            'SADD',
            'ai:sse:connections:thread:thread-1:run:run-1',
            second.connectionId
        ])
    })

    it('allows two readers on the same stream to replay the same run events independently', async () => {
        const redis = createRedisMock()
        redis.set.mockResolvedValue('OK')
        redis.sendCommand.mockImplementation(async (args: string[]) => {
            if (args[0] === 'SADD') {
                return 1
            }
            if (args[0] === 'XRANGE') {
                return [
                    [
                        '2-0',
                        [
                            'data',
                            JSON.stringify({
                                type: ChatMessageTypeEnum.MESSAGE,
                                data: 'hello'
                            })
                        ]
                    ],
                    [
                        '3-0',
                        [
                            'data',
                            JSON.stringify({
                                type: 'complete'
                            })
                        ]
                    ]
                ]
            }
            return null
        })
        redis.eval.mockResolvedValue(1)

        const service = new RedisSseStreamService(redis as never, undefined as never)
        const first = await service.createSseStream({
            threadId: 'thread-1',
            runId: 'run-1',
            mode: 'join',
            owner: {
                mode: 'join',
                requestId: 'req-new'
            }
        })
        const second = await service.createSseStream({
            threadId: 'thread-1',
            runId: 'run-1',
            lastEventId: '1-0',
            mode: 'join',
            owner: {
                mode: 'join',
                requestId: 'req-newer'
            }
        })

        const [firstEvents, secondEvents] = await Promise.all([
            lastValueFrom(first.stream.pipe(toArray())),
            lastValueFrom(second.stream.pipe(toArray()))
        ])

        expect(first.connectionId).not.toBe(second.connectionId)
        expect(firstEvents.map((event) => event.id)).toEqual(['2-0', '3-0'])
        expect(secondEvents.map((event) => event.id)).toEqual(['2-0', '3-0'])
        expect(firstEvents.at(-1)?.type).toBe('complete')
        expect(secondEvents.at(-1)?.type).toBe('complete')
        expect(redis.eval).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                keys: [
                    `ai:sse:connection:thread:thread-1:run:run-1:${first.connectionId}`,
                    'ai:sse:connections:thread:thread-1:run:run-1'
                ],
                arguments: [first.connectionId]
            })
        )
        expect(redis.eval).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                keys: [
                    `ai:sse:connection:thread:thread-1:run:run-1:${second.connectionId}`,
                    'ai:sse:connections:thread:thread-1:run:run-1'
                ],
                arguments: [second.connectionId]
            })
        )
    })

    it('persists chat stream events and a complete marker when enabled', async () => {
        const service = new RedisSseStreamService(createRedisMock() as never, undefined as never)
        const appendEvent = jest.spyOn(service, 'appendEvent').mockResolvedValue('1-0')
        const event = {
            data: {
                type: ChatMessageTypeEnum.MESSAGE,
                data: 'hello'
            }
        } as MessageEvent

        await lastValueFrom(
            service.wrapChatStream(of(event), {
                target: {
                    transport: 'redis-stream',
                    threadId: ' ',
                    runId: null
                },
                threadId: 'thread-1',
                runId: 'run-1'
            })
        )

        expect(appendEvent).toHaveBeenCalledWith('thread-1', 'run-1', event.data, false, '1-0')
        expect(appendEvent).toHaveBeenLastCalledWith('thread-1', 'run-1', { type: 'complete' }, false, '1-0')
    })

    it('serializes ON_AGENT_END events before appending them to Redis', async () => {
        const redis = createRedisMock()
        redis.eval.mockResolvedValue('1-0')
        const service = new RedisSseStreamService(redis as never, undefined as never)
        const usageSummary = { lastInputTokens: 12, costs: [{ currency: 'USD', amount: 0.1, tokens: 42 }] }
        const data = {
            type: ChatMessageTypeEnum.EVENT,
            event: ChatMessageEventTypeEnum.ON_AGENT_END,
            data: {
                id: 'execution-1',
                agentKey: 'agent-1',
                title: 'Middleware Name',
                status: 'success',
                elapsedTime: 123,
                tokens: 42,
                totalTokens: 64,
                inputTokens: 40,
                outputTokens: 21,
                usageSummary,
                totalPrice: '0.1000000',
                currency: 'USD',
                chargedPoints: 0.75,
                metadata: {
                    provider: 'openai',
                    model: 'gpt-test'
                },
                responseLatency: 1.25,
                parentId: 'parent-execution-1',
                xpertId: 'xpert-1',
                outputs: {
                    output: 'large answer'
                },
                messages: [{ type: 'human', data: { content: 'large message' } }],
                subExecutions: [{ id: 'sub-1', messages: [{ type: 'ai', data: { content: 'nested' } }] }],
                createdBy: {
                    id: 'user-1'
                },
                xpert: {
                    id: 'xpert-1'
                },
                agent: {
                    key: 'agent-1'
                }
            }
        }
        const persistedData = {
            type: ChatMessageTypeEnum.EVENT,
            event: ChatMessageEventTypeEnum.ON_AGENT_END,
            data: {
                id: 'execution-1',
                agentKey: 'agent-1',
                title: 'Middleware Name',
                status: 'success',
                elapsedTime: 123,
                tokens: 42,
                totalTokens: 64,
                inputTokens: 40,
                outputTokens: 21,
                chargedPoints: 0.75,
                metadata: {
                    provider: 'openai',
                    model: 'gpt-test'
                },
                responseLatency: 1.25,
                parentId: 'parent-execution-1',
                xpertId: 'xpert-1'
            }
        }

        await service.appendEvent('thread-1', 'run-1', data)

        const payload = JSON.stringify(persistedData)
        expect(redis.eval).toHaveBeenCalledWith(expect.any(String), {
            keys: streamKeys,
            arguments: ['10000', payload, '86400']
        })
    })

    it('serializes ON_MESSAGE_END events before appending them to Redis', async () => {
        const redis = createRedisMock()
        redis.eval.mockResolvedValue('1-0')
        const service = new RedisSseStreamService(redis as never, undefined as never)
        const data = {
            type: ChatMessageTypeEnum.EVENT,
            event: ChatMessageEventTypeEnum.ON_MESSAGE_END,
            data: {
                id: 'message-1',
                conversationId: 'conversation-1',
                executionId: 'execution-1',
                role: 'ai',
                status: 'error',
                error: 'tool failed',
                content: [{ type: 'text', text: 'large content' }],
                parent: {
                    id: 'parent-message-1',
                    content: 'large prompt'
                },
                tenant: {
                    id: 'tenant-1'
                },
                organization: {
                    id: 'organization-1'
                },
                createdBy: {
                    id: 'user-1'
                },
                updatedAt: '2026-05-16T11:09:13.047Z',
                optional: null
            }
        }
        const persistedData = {
            type: ChatMessageTypeEnum.EVENT,
            event: ChatMessageEventTypeEnum.ON_MESSAGE_END,
            data: {
                id: 'message-1',
                conversationId: 'conversation-1',
                executionId: 'execution-1',
                role: 'ai',
                status: 'error',
                error: 'tool failed'
            }
        }

        await service.appendEvent('thread-1', 'run-1', data)

        const payload = JSON.stringify(persistedData)
        expect(redis.eval).toHaveBeenCalledWith(expect.any(String), {
            keys: streamKeys,
            arguments: ['10000', payload, '86400']
        })
    })

    it('atomically appends an event and refreshes the stream TTL', async () => {
        const redis = createRedisMock()
        redis.eval.mockResolvedValue('1-0')
        const service = new RedisSseStreamService(redis as never, undefined as never)

        const id = await service.appendEvent('thread-1', 'run-1', { type: 'message' })

        expect(id).toBe('1-0')
        expect(redis.eval).toHaveBeenCalledTimes(1)
        expect(redis.eval).toHaveBeenCalledWith(expect.stringContaining("redis.call('XADD'"), {
            keys: streamKeys,
            arguments: ['10000', JSON.stringify({ type: 'message' }), '86400']
        })
        expect(redis.eval.mock.calls[0][0]).toContain("redis.call('EXPIRE', KEYS[1], ttl)")
        expect(redis.sendCommand).not.toHaveBeenCalled()
    })

    it('persists a chat error event and complete marker when the stream errors', async () => {
        const service = new RedisSseStreamService(createRedisMock() as never, undefined as never)
        const appendEvent = jest.spyOn(service, 'appendEvent').mockResolvedValue('1-0')

        await expect(
            lastValueFrom(
                service.wrapChatStream(
                    throwError(() => new Error('boom')),
                    {
                        target: {
                            transport: 'redis-stream',
                            threadId: 'thread-1',
                            runId: 'run-1'
                        }
                    }
                )
            )
        ).rejects.toThrow('boom')

        expect(appendEvent).toHaveBeenCalledWith(
            'thread-1',
            'run-1',
            expect.objectContaining({
                type: ChatMessageTypeEnum.EVENT,
                event: ChatMessageEventTypeEnum.ON_ERROR,
                data: {
                    error: 'boom'
                }
            }),
            false,
            '1-0'
        )
        expect(appendEvent).toHaveBeenLastCalledWith('thread-1', 'run-1', { type: 'complete' }, false, '1-0')
    })

    it('serializes writes before completion and runs a shared producer once', async () => {
        const service = new RedisSseStreamService(createRedisMock() as never, undefined as never)
        const writes: unknown[] = []
        let release: () => void
        const blocked = new Promise<void>((done) => {
            release = done
        })
        jest.spyOn(service, 'appendEvent').mockImplementation(async (_thread, _run, data) => {
            if (writes.length === 1) await blocked
            writes.push(data)
            return `${writes.length}-0`
        })
        let calls = 0
        const { Observable } = jest.requireActual<typeof import('rxjs')>('rxjs')
        const source = new Observable<MessageEvent>((subscriber) => {
            calls++
            subscriber.next({ data: { type: 'message', data: 'a' } } as MessageEvent)
            subscriber.next({ data: { type: 'message', data: 'b' } } as MessageEvent)
            subscriber.complete()
        })
        const shared = service.wrapChatStream(source, {
            target: { transport: 'redis-stream', threadId: 'thread', runId: 'run' }
        })
        const a = lastValueFrom(shared.pipe(toArray())),
            b = lastValueFrom(shared.pipe(toArray()))
        await Promise.resolve()
        await Promise.resolve()
        expect(writes).toEqual([{ type: 'stream_start' }])
        release()
        await Promise.all([a, b])
        expect(calls).toBe(1)
        expect(writes).toEqual([
            { type: 'stream_start' },
            { type: 'message', data: 'a' },
            { type: 'message', data: 'b' },
            { type: 'complete' }
        ])
    })

    it('signals reconciliation when one event cannot be serialized without losing completion', async () => {
        const service = new RedisSseStreamService(createRedisMock() as never, undefined as never)
        const append = jest.spyOn(service, 'appendEvent').mockResolvedValue('1-0')
        const { of } = jest.requireActual<typeof import('rxjs')>('rxjs')
        const payload: { type: string; data?: unknown } = { type: 'message' }
        payload.data = payload
        const stream = service.wrapChatStream(of({ data: payload } as MessageEvent), {
            target: { transport: 'redis-stream', threadId: 'thread', runId: 'run' }
        })
        await lastValueFrom(stream)
        expect(append.mock.calls.map((call) => call[2])).toEqual([
            { type: 'stream_start' },
            { type: 'stream_resync' },
            { type: 'complete' }
        ])
    })

    it('requests snapshot recovery for a trimmed replay instead of emitting partial deltas', async () => {
        const redis = createRedisMock()
        redis.sendCommand.mockImplementation(async (args: string[]) =>
            args[0] === 'XRANGE' ? [['20-0', ['data', JSON.stringify({ type: 'message', data: 'tail' })]]] : 1
        )
        const service = new RedisSseStreamService(redis as never, undefined as never)
        const { stream } = await service.createSseStream({
            threadId: 'thread',
            runId: 'run',
            mode: 'join',
            requireReplayStart: true,
            lastEventId: '10-0'
        })
        const events = await lastValueFrom(stream.pipe(toArray()))
        expect(events.map((event) => event.data)).toEqual([{ type: 'stream_resync' }, { type: 'complete' }])
    })

    it('finishes an expired terminal run with an explicit resync instead of waiting forever', async () => {
        const redis = createRedisMock()
        redis.sendCommand.mockImplementation(async (args: string[]) => (args[0] === 'XRANGE' ? [] : 1))
        const service = new RedisSseStreamService(redis as never, undefined as never)
        const { stream } = await service.createSseStream({
            threadId: 'thread',
            runId: 'run',
            mode: 'join',
            requireReplayStart: true,
            isRunFinished: async () => true
        })
        const events = await lastValueFrom(stream.pipe(toArray()))
        expect(events[0].data).toEqual({ type: 'stream_resync' })
    })

    it('leaves chat streams untouched when persistence is not enabled', async () => {
        const service = new RedisSseStreamService(createRedisMock() as never, undefined as never)
        const appendEvent = jest.spyOn(service, 'appendEvent')
        const appendCompleteEvent = jest.spyOn(service, 'appendCompleteEvent')
        const stream = of({ data: 'hello' } as MessageEvent)

        expect(service.wrapChatStream(stream)).toBe(stream)
        await lastValueFrom(service.wrapChatStream(stream))

        expect(appendEvent).not.toHaveBeenCalled()
        expect(appendCompleteEvent).not.toHaveBeenCalled()
    })
})

function createRedisMock() {
    return {
        set: jest.fn(),
        get: jest.fn(),
        pTTL: jest.fn(),
        pExpire: jest.fn(),
        eval: jest.fn(),
        sendCommand: jest.fn()
    }
}
