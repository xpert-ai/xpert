import type { RunWriter } from '../thread-run-writer'
import { XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { writeProducerMessages } from '../../chat-message/producer-write'
import { replyProof } from '../../shared/stream/display-snapshot/durable-reply'
import { RedisSseStreamService } from '../../shared/stream/redis-sse.service'
import { lastValueFrom, Subject, tap } from 'rxjs'
import { InstanceRegistryService } from '@xpert-ai/server-core'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { createClient, type RedisDefaultModules } from 'redis'
import { ChatConversationThread } from '../conversation-thread.entity'
import { viewFixture } from '../control-view/testing/view.test-fixture'
import { ThreadRunControlService } from '../thread-run-control.service'
import { withRunWriter, guardProducerWrite } from '../thread-run-writer'
import { RunDisplaySnapshotStore } from '../../shared/stream/display-snapshot/display-snapshot.store'

interface ReplyFixtures {
    peer: (id?: string) => Promise<ThreadRunControlService>
    redis: ReturnType<typeof createClient<RedisDefaultModules, Record<string, never>, Record<string, never>>>
    row: () => Promise<ChatConversationThread>
    writer: () => RunWriter
    graceMs: number
}

/** Share the producer fixture with the real child-process crash test in the parent suite. */
export function replyRecoveryCases(
    current: () => { f: Awaited<ReturnType<typeof viewFixture>>; boot: InstanceRegistryService },
    { peer, redis, row, writer, graceMs }: ReplyFixtures
) {
    // Use the real Redis stream. A lifecycle event can flush a projection without a business save.
    const partial = '已生成 3 个报表，剩余步骤还未完成。'
    async function streamReply(
        plain = false,
        content = '',
        text = partial,
        mode: 'projection' | 'outage' | 'oversize' | 'tail' = 'projection'
    ) {
        const { f } = current()
        const id = randomUUID()
        const { tenant, threadId, executionId, conversation } = f
        const reply = {
            id,
            ...tenant,
            executionId,
            conversationId: conversation.id,
            createdInThreadId: threadId,
            role: 'ai' as const,
            status: 'thinking' as const,
            content
        }
        await f.db.manager.insert(ChatMessage, reply)
        const input = new Subject<MessageEvent>()
        const store = new RunDisplaySnapshotStore(f.db)
        if (mode === 'outage') jest.spyOn(store, 'save').mockRejectedValue(new Error('snapshot write failed'))
        const service = new RedisSseStreamService(redis, store)
        const output = service.wrapChatStream(input, {
            target: {
                transport: 'redis-stream',
                threadId,
                runId: executionId,
                snapshotOwner: f.control.displaySnapshotOwner(threadId, executionId),
                snapshotScope: tenant
            }
        })
        let received = 0
        const completed = lastValueFrom(output.pipe(tap(() => received++)))
        const close = async () => {
            input.complete()
            await completed
        }
        const send = (data: object) => input.next(new MessageEvent('message', { data }))
        send({ type: 'event', event: 'on_message_start', data: reply })
        send({ type: 'message', data: plain ? text : { type: 'text', executionId, text } })
        if (mode === 'projection') send({ type: 'event', event: 'on_message_end', data: { id } })
        const until = Date.now() + 8000
        while (Date.now() < until) {
            if (mode !== 'projection' && received === 2) return { id, close, send, service, delivered: () => received }
            const saved = await store.interruptedText({ ...tenant, id: conversation.id }, threadId, executionId, id)
            if (saved?.includes(partial) && received === 3)
                return { id, close, send, service, delivered: () => received }
            await wait(50)
        }
        await close()
        throw new Error('No durable SSE reply')
    }
    const message = (id: string) => current().f.db.manager.findOneByOrFail(ChatMessage, { id })
    it.each([false, true])(
        'stops local delivery when Redis acknowledgement is lost (appended=%s)',
        async (appended) => {
            const { f, boot } = current()
            const { threadId, executionId, tenant, conversation } = f
            const reply = {
                id: randomUUID(),
                ...tenant,
                conversationId: conversation.id,
                createdInThreadId: threadId,
                executionId,
                role: 'ai' as const,
                status: 'thinking' as const,
                content: ''
            }
            await f.db.manager.insert(ChatMessage, reply)
            const service = new RedisSseStreamService(redis, new RunDisplaySnapshotStore(f.db))
            const append = service.appendEvent.bind(service)
            jest.spyOn(service, 'appendEvent').mockImplementation(async (...args) => {
                if (JSON.stringify(args[2]).includes(partial)) {
                    if (appended) await append(...args)
                    return null
                }
                return append(...args)
            })
            const input = new Subject<MessageEvent>()
            const local: string[] = []
            const stream = service.wrapChatStream(input, {
                target: {
                    transport: 'redis-stream',
                    threadId,
                    runId: executionId,
                    snapshotOwner: f.control.displaySnapshotOwner(threadId, executionId),
                    snapshotScope: tenant
                }
            })
            const done = lastValueFrom(
                stream.pipe(
                    tap((ev) => {
                        if (ev.data.type === 'message') local.push(ev.data.data)
                    })
                )
            )
            input.next(new MessageEvent('message', { data: { type: 'event', event: 'on_message_start', data: reply } }))
            input.next(new MessageEvent('message', { data: { type: 'message', data: partial } }))
            input.next(new MessageEvent('message', { data: { type: 'message', data: 'later' } }))
            input.complete()
            await expect(done).rejects.toThrow('durable reply')
            expect(local).toEqual([])
            expect((await message(reply.id)).content).toBe('')
            const other = await peer(boot.instanceId)
            await other.reconcileRuns()
            await other.reconcileRuns()
            expect(await message(reply.id)).toMatchObject({ status: 'aborted', content: appended ? partial : '' })
        }
    )
    it('keeps committed cards and rejects late Redis appends and stale opens after recovery', async () => {
        const { f, boot } = current()
        const { threadId, executionId } = f
        const { id, close, service } = await streamReply(true, '', 'first second', 'tail')
        const root = { type: 'text' as const, text: 'first', executionId }
        const card = { type: 'component' as const, id: 'file', data: { status: 'success' }, executionId }
        await f.db.query('UPDATE chat_message SET content=$1::jsonb WHERE id=$2', [JSON.stringify([root, card]), id])
        const owner = f.control.displaySnapshotOwner(threadId, executionId)
        const key = service.getStreamKey(threadId, executionId)
        const [start] = await redis.xRange(key, '-', '+', { COUNT: 1 })
        const other = await peer(boot.instanceId)
        await other.reconcileRuns()
        await other.reconcileRuns()
        expect((await message(id)).content).toEqual([root, card, { ...root, text: ' second' }])
        const original = await redis.xLen(key)
        await expect(
            service.appendEvent(
                threadId,
                executionId,
                { type: 'message', data: 'late' },
                true,
                start.id,
                replyProof(f.tenant, threadId, executionId, owner)
            )
        ).resolves.toBeNull()
        await expect(new RunDisplaySnapshotStore(f.db).canOpen(f.tenant, threadId, executionId, owner)).resolves.toBe(
            false
        )
        expect(await redis.xLen(key)).toBe(original)
        await close()
    })
    it('replays a paginated Redis-only reply beyond the old length cap when snapshots fail', async () => {
        const { f, boot } = current()
        const previous = process.env.AI_SSE_STREAM_MAXLEN
        process.env.AI_SSE_STREAM_MAXLEN = '8'
        try {
            const { id, close, send, service } = await streamReply(true, '', partial, 'outage')
            const parts = Array.from({ length: 270 }, (_, i) => ' 行' + i)
            for (const data of parts) send({ type: 'message', data })
            await close()
            expect((await message(id)).content).toBe('')
            expect(await redis.xLen(service.getStreamKey(f.threadId, f.executionId))).toBeGreaterThan(270)
            const other = await peer(boot.instanceId)
            await other.reconcileRuns()
            await other.reconcileRuns()
            expect(await message(id)).toMatchObject({ content: partial + parts.join(''), status: 'aborted' })
        } finally {
            if (previous === undefined) delete process.env.AI_SSE_STREAM_MAXLEN
            else process.env.AI_SSE_STREAM_MAXLEN = previous
        }
    })
    it('recovers both answers across a trimmed snapshot anchor without importing child text or replaying a card', async () => {
        const { f, boot } = current()
        const previous = process.env.AI_SSE_STREAM_MAXLEN
        process.env.AI_SSE_STREAM_MAXLEN = '2'
        const { id, close, send, service, delivered } = await streamReply(true)
        try {
            const next = {
                id: randomUUID(),
                ...f.tenant,
                executionId: f.executionId,
                conversationId: f.conversation.id,
                createdInThreadId: f.threadId,
                role: 'ai' as const,
                status: 'thinking' as const,
                content: ''
            }
            await f.db.manager.insert(ChatMessage, next)
            send({ type: 'event', event: 'on_message_start', data: next })
            send({ type: 'message', data: { type: 'text', text: 'child', executionId: randomUUID() } })
            send({ type: 'message', data: { type: 'component', id: 'card', data: { status: 'success' } } })
            send({ type: 'message', data: '末段' })
            const until = Date.now() + 5000
            while (delivered() < 7 && Date.now() < until) await wait(20)
            expect(delivered()).toBe(7)
            expect((await message(id)).content).toBe('')
            expect((await message(next.id)).content).toBe('')
            const [first] = await redis.xRange(service.getStreamKey(f.threadId, f.executionId), '-', '+', { COUNT: 1 })
            expect(first.message.data).not.toContain('stream_start')
            const other = await peer(boot.instanceId)
            await other.reconcileRuns()
            await other.reconcileRuns()
            expect(await message(id)).toMatchObject({ status: 'aborted', content: partial })
            const restored = await message(next.id)
            expect(restored.status).toBe('aborted')
            expect(restored.content).toMatch(/^\s*末段$/)
        } finally {
            if (previous === undefined) delete process.env.AI_SSE_STREAM_MAXLEN
            else process.env.AI_SSE_STREAM_MAXLEN = previous
            await close()
        }
    })
    it('defers settlement during a transient Redis failure without holding a PostgreSQL Thread lock', async () => {
        const { f, boot } = current()
        const { id, close } = await streamReply(true, '', partial, 'tail')
        const other = await peer(boot.instanceId)
        await other.reconcileRuns()
        let unlocked = false
        const read = jest.spyOn(redis, 'xRange').mockImplementationOnce(async () => {
            await f.db.query('SELECT id FROM chat_conversation_thread WHERE "threadId"=$1 FOR UPDATE NOWAIT', [
                f.threadId
            ])
            unlocked = true
            throw new Error('Redis unavailable')
        })
        try {
            await other.reconcileRuns()
            expect(read).toHaveBeenCalled()
            expect(unlocked).toBe(true)
            expect((await row()).status).toBe('busy')
            expect((await message(id)).content).toBe('')
            await other.reconcileRuns()
            expect(await message(id)).toMatchObject({ status: 'aborted', content: partial })
        } finally {
            read.mockRestore()
            await close()
        }
    })
    it.each([false, true])('preserves an acknowledged tail against an unbound open (closed=%s)', async (closed) => {
        const { f, boot } = current()
        const stream = await streamReply(true, '', partial, 'outage')
        const { threadId, executionId: runId } = f
        if (closed) await stream.close()
        const key = stream.service.getStreamKey(threadId, runId)
        const before = await redis.xRange(key, '-', '+')
        const input = new Subject<MessageEvent>()
        const next = jest.fn()
        const result = lastValueFrom(
            stream.service
                .wrapChatStream(input, {
                    target: { transport: 'redis-stream', threadId, runId }
                })
                .pipe(tap(next))
        )
        input.next(new MessageEvent('message', { data: { type: 'message', data: 'foreign' } }))
        input.complete()
        await expect(result).rejects.toThrow('Unable to confirm durable reply delivery')
        expect(next).not.toHaveBeenCalled()
        expect(await redis.xRange(key, '-', '+')).toEqual(before)
        const replacement = await peer(boot.instanceId)
        await replacement.reconcileRuns()
        await replacement.reconcileRuns()
        expect(await message(stream.id)).toMatchObject({ status: 'aborted', content: partial })
        await expect(stream.service.appendEvent(threadId, runId, { type: 'stream_start' })).resolves.toBeNull()
        if (!closed) await stream.close()
    })

    it('allows a draining cursor during admission but never replaces a newer producer', async () => {
        const { f } = current()
        const { threadId, executionId } = f
        const service = new RedisSseStreamService(redis, new RunDisplaySnapshotStore(f.db))
        const proof = replyProof(f.tenant, threadId, executionId, f.control.displaySnapshotOwner(threadId, executionId))
        const open = (previous: string) =>
            service.appendEvent(threadId, executionId, { type: 'stream_start' }, true, undefined, proof, previous)
        const first = await open('')
        const original = await redis.get(`ai:sse:producer:thread:${threadId}:run:${executionId}`)
        expect(
            await service.appendEvent(threadId, executionId, { type: 'message', data: 'tail' }, true, first, proof)
        ).toBeTruthy()
        const second = await open(original)
        expect(second).toBeTruthy()
        expect(second).not.toBe(first)
        expect(await open(original)).toBeNull()
    })
    it('stops at the Redis safety limit without trimming an acknowledged reply', async () => {
        const { f, boot } = current()
        const previous = process.env.AI_SSE_STREAM_MAXLEN
        process.env.AI_SSE_STREAM_MAXLEN = '10'
        try {
            const { id, close, send, service, delivered } = await streamReply(true, '', partial, 'outage')
            const key = service.getStreamKey(f.threadId, f.executionId)
            await redis.eval("for i=1,4096 do redis.call('XADD',KEYS[1],'*','data','{}') end return 1", {
                keys: [key],
                arguments: []
            })
            send({ type: 'message', data: 'beyond limit' })
            await expect(close()).rejects.toThrow('durable reply')
            expect(delivered()).toBe(2)
            const other = await peer(boot.instanceId)
            await other.reconcileRuns()
            await other.reconcileRuns()
            expect(await message(id)).toMatchObject({ status: 'aborted', content: partial })
        } finally {
            if (previous === undefined) delete process.env.AI_SSE_STREAM_MAXLEN
            else process.env.AI_SSE_STREAM_MAXLEN = previous
        }
    })
    it('does not combine a broken chain with a trusted projection', async () => {
        const { f, boot } = current()
        const { id, close, send, service } = await streamReply(true, '', partial, 'outage')
        send({ type: 'message', data: 'after gap' })
        await close()
        const key = service.getStreamKey(f.threadId, f.executionId)
        const entries = await redis.xRange(key, '-', '+')
        await redis.xDel(key, entries[2].id)
        const other = await peer(boot.instanceId)
        await other.reconcileRuns()
        await other.reconcileRuns()
        expect(await message(id)).toMatchObject({ content: '', status: 'aborted' })
    })
    it('keeps replies larger than the display limit after revocation', async () => {
        const { boot } = current()
        const text = '报表'.repeat(360000) + ' END'
        const { id, close } = await streamReply(true, '', text, 'oversize')
        try {
            const other = await peer(boot.instanceId)
            await other.reconcileRuns()
            await other.reconcileRuns()
            const reply = await message(id)
            expect(reply.status).toBe('aborted')
            expect(reply.content.length).toBe(text.length)
            expect(reply.content === text).toBe(true)
        } finally {
            await close()
        }
    })
    it('recovers a visible partial reply on a single API restart without a normal final write', async () => {
        const { f, boot } = current()
        const { id, close } = await streamReply(true, '', partial, 'tail')
        try {
            expect((await message(id)).content).toBe('')
            await boot.onModuleDestroy()
            const replacement = await peer()
            await replacement.reconcileRuns()
            await f.db.query(
                `UPDATE chat_run_owner_session SET "suspectSince"=now()-$1::int*interval '1 second',
                "lastMissAt"=now()-interval '15 seconds' WHERE state='suspect'`,
                [graceMs / 1000 + 1]
            )
            await replacement.reconcileRuns()
            await replacement.reconcileRuns()
            expect(await message(id)).toMatchObject({ status: 'aborted', content: partial })
            expect((await row()).status).toBe('error')
        } finally {
            await close()
        }
    })
    it('recovers a visible partial reply exactly once when competing replicas reclaim it', async () => {
        const { f, boot } = current()
        const { id, close } = await streamReply(false, '', partial, 'tail')
        try {
            expect((await message(id)).content).toBe('')
            const a = await peer(boot.instanceId),
                b = await peer()
            await a.reconcileRuns()
            await Promise.all([a.reconcileRuns(), b.reconcileRuns()])
            expect(await message(id)).toMatchObject({ status: 'aborted', content: partial })
            await expect(f.control.recoverOrphanRun(f.threadId)).resolves.toBe(false)
            expect((await message(id)).content).toBe(partial)
        } finally {
            await close()
        }
    })
    it('only appends the missing suffix to a committed prefix and survives snapshot removal', async () => {
        const { f, boot } = current()
        const prefix = '已保存的前文。'
        const { id, close } = await streamReply(true, prefix)
        try {
            const old = writer()
            const other = await peer(boot.instanceId)
            await other.reconcileRuns()
            await other.reconcileRuns()
            await f.db.query('DELETE FROM chat_run_display_snapshot WHERE "runId"=$1', [f.executionId])
            const late = () =>
                writeProducerMessages(f.db.getRepository(ChatMessage), f.executionId, f.threadId, (repo) =>
                    repo.update(id, { content: 'late reply' })
                )
            await expect(withRunWriter(old, late)).rejects.toThrow('Execution ownership ended')
            await expect(late()).rejects.toThrow('Execution ownership ended')
            // The shared renderer separates the persisted text and the new stream with a newline.
            expect(await message(id)).toMatchObject({ content: prefix + '\n' + partial, status: 'aborted' })
        } finally {
            await close()
        }
    })
    // Model an older writer that persisted only the display projection.
    const projectionOnly = async (id: string) => {
        const { f } = current()
        expect((await message(id)).content).toBe('')
        await redis.del(`ai:sse:producer:thread:${f.threadId}:run:${f.executionId}`)
    }
    it('restores an unstamped first-segment snapshot from independently verified execution history', async () => {
        const { f, boot } = current()
        const { id, close } = await streamReply()
        await close()
        await projectionOnly(id)
        await f.db.query(`UPDATE chat_run_display_snapshot SET snapshot=snapshot-'_producer' WHERE "runId"=$1`, [
            f.executionId
        ])
        const other = await peer(boot.instanceId)
        await other.reconcileRuns()
        await other.reconcileRuns()
        expect(await message(id)).toMatchObject({ content: partial, status: 'aborted' })
    })
    it.each(['unproven legacy owner', 'other conversation', 'completed message', 'invalid owner'])(
        'never promotes a snapshot for %s',
        async (reason) => {
            const { f, boot } = current()
            const { id, close } = await streamReply()
            await close()
            await projectionOnly(id)
            if (reason === 'invalid owner') {
                await f.db.query(
                    `UPDATE chat_run_display_snapshot SET snapshot=jsonb_set(snapshot, '{_producer}', 'null'::jsonb) WHERE "runId"=$1`,
                    [f.executionId]
                )
            } else if (reason === 'unproven legacy owner') {
                await f.db.query(
                    `UPDATE chat_run_display_snapshot SET snapshot=snapshot-'_producer', "savedAt"=now()-interval '1 day' WHERE "runId"=$1`,
                    [f.executionId]
                )
            } else if (reason === 'other conversation') {
                await f.db.query(
                    `UPDATE chat_run_display_snapshot SET snapshot=jsonb_set(snapshot, '{messages,0,conversationId}', to_jsonb($2::text)) WHERE "runId"=$1`,
                    [f.executionId, randomUUID()]
                )
            } else {
                await f.db.manager.update(ChatMessage, id, { status: XpertAgentExecutionStatusEnum.SUCCESS })
            }
            const other = await peer(boot.instanceId)
            await other.reconcileRuns()
            await other.reconcileRuns()
            expect((await row()).status).toBe('error')
            expect(await message(id)).toMatchObject({
                content: '',
                status: reason === 'completed message' ? 'success' : 'aborted'
            })
        }
    )
    it('never borrows a same-ID claim or promotes its previous snapshot after resume', async () => {
        const { f, boot } = current()
        const { id, close } = await streamReply()
        try {
            expect((await message(id)).content).toBe('')
            const proof = writer()
            const { result } = await f.pause()
            await f.control.claimResume(
                f.threadId,
                f.executionId,
                result.pauseId,
                (await row()).runControl.graphRevision
            )
            await f.control.bindResumedExecution(f.threadId, result.pauseId, f.executionId)
            expect(writer().binding.claimId).not.toBe(proof.binding.claimId)
            await expect(f.control.ensureExecution(f.threadId, f.executionId)).rejects.toThrow()
            await expect(f.db.transaction((m) => guardProducerWrite(m, f.executionId, proof))).rejects.toThrow()
            const other = await peer(boot.instanceId)
            await other.reconcileRuns()
            await other.reconcileRuns()
            expect(await message(id)).toMatchObject({ content: '', status: 'aborted' })
            const display = new RunDisplaySnapshotStore(f.db)
            await expect(
                display.interruptedText({ ...f.tenant, id: f.conversation.id }, f.threadId, f.executionId, id)
            ).resolves.toBeUndefined()
        } finally {
            await close()
        }
    })
    it('preserves a newer committed reply and rejects writes without the original producer', async () => {
        const { f, boot } = current()
        const { id, close } = await streamReply()
        try {
            const saved = '更晚已提交的正文'
            await expect(
                f.db.transaction((m) => guardProducerWrite(m, randomUUID(), undefined, f.threadId))
            ).rejects.toThrow('Execution ownership ended')
            await expect(
                f.db.transaction((m) => guardProducerWrite(m, undefined, undefined, f.threadId))
            ).rejects.toThrow('Execution ownership ended')
            await expect(f.db.transaction((m) => guardProducerWrite(m, f.executionId))).rejects.toThrow()
            const proof = writer()
            await withRunWriter(proof, () =>
                f.db.transaction(async (m) => {
                    await guardProducerWrite(m, f.executionId)
                    await m.update(ChatMessage, { id }, { content: saved })
                })
            )
            const other = await peer(boot.instanceId)
            await other.reconcileRuns()
            await other.reconcileRuns()
            expect(await message(id)).toMatchObject({ content: saved, status: 'aborted' })
            await expect(f.db.transaction((m) => guardProducerWrite(m, f.executionId))).rejects.toThrow()
            await expect(f.db.transaction((m) => guardProducerWrite(m, f.executionId, proof))).rejects.toThrow()
        } finally {
            await close()
        }
    })
    it('discards an inconsistent segment and never publishes private snapshot ownership', async () => {
        const { f, boot } = current()
        const { id, close } = await streamReply()
        try {
            const saved = await new RunDisplaySnapshotStore(f.db).read(f.tenant, f.threadId, f.executionId)
            await projectionOnly(id)
            expect(saved).not.toHaveProperty('_producer')
            await f.db.query('UPDATE chat_run_display_snapshot SET "segmentId"=$1 WHERE "runId"=$2', [
                randomUUID(),
                f.executionId
            ])
            const other = await peer(boot.instanceId)
            await other.reconcileRuns()
            await other.reconcileRuns()
            expect(await message(id)).toMatchObject({ content: '', status: 'aborted' })
        } finally {
            await close()
        }
    })
    return { partial, streamReply }
}
