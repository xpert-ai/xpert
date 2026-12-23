// Run only against disposable PostgreSQL and Redis. Real registry keys are unique per boot.
import { replyRecoveryCases } from './testing/thread-reply-recovery.cases'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { NotFoundException } from '@nestjs/common'
import { ThreadRunWriterRegistry } from './thread-run-writer-registry'
import { XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { ChatMessage } from '../chat-message/chat-message.entity'
import { RedisSseStreamService } from '../shared/stream/redis-sse.service'
import { lastValueFrom, defer } from 'rxjs'
import { ChatExecutionAdmissionService } from './chat-execution-admission.service'
import { ChatConversation } from './conversation.entity'
import { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { emptyCheckpoint } from '@langchain/langgraph-checkpoint'
import { CopilotCheckpointSaver } from '../copilot-checkpoint/checkpoint-saver'
import { CopilotCheckpoint } from '../copilot-checkpoint/copilot-checkpoint.entity'
import { CopilotCheckpointWrites } from '../copilot-checkpoint/writes/writes.entity'
import { executionToolReceipts } from '../execution-control/adapters/execution-tool-receipts'
import { getConfig, setConfig } from '@xpert-ai/server-config'
import { InstanceRegistryService } from '@xpert-ai/server-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { createClient, type RedisDefaultModules } from 'redis'
import { ChatConversationThread } from './conversation-thread.entity'
import { viewFixture } from './control-view/testing/view.test-fixture'
import { ThreadRunControlService } from './thread-run-control.service'
import { readRunOwner, RUN_OWNER_KEY } from './thread-run-owner'
import { agentEventSource } from './thread-run-context'
import { withRunWriter, guardProducerWrite } from './thread-run-writer'
import { ExecutionControl } from '../execution-control/execution-control.entity'
import { RunDisplaySnapshotStore } from '../shared/stream/display-snapshot/display-snapshot.store'

jest.mock('i18next', () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }))
const url = process.env.XPERT_PAUSE_TEST_DATABASE_URL
const redisUrl = process.env.XPERT_CONTROL_TEST_REDIS_URL
const integration = url && redisUrl ? describe : describe.skip
jest.setTimeout(30000)
integration('process-owned thread writers / PostgreSQL + Redis', () => {
    const graceMs = Math.max(45, getConfig().threadOwnerGraceSeconds ?? 120) * 1000
    const redis = createClient<RedisDefaultModules, Record<string, never>, Record<string, never>>({ url: redisUrl })
    const boots: InstanceRegistryService[] = []
    const startBoot = async (id: string = randomUUID()) => {
        const previous = process.env.XPERT_INSTANCE_ID
        process.env.XPERT_INSTANCE_ID = id
        const registry = new InstanceRegistryService({
            get: (key) => redis.get(key),
            hGetAll: (key) => redis.hGetAll(key),
            eval: (script, options) => redis.eval(script, options)
        })
        if (previous === undefined) delete process.env.XPERT_INSTANCE_ID
        else process.env.XPERT_INSTANCE_ID = previous
        boots.push(registry)
        await registry.onModuleInit()
        return registry
    }
    let boot: InstanceRegistryService
    let f: Awaited<ReturnType<typeof viewFixture>>
    const peers: ThreadRunControlService[] = []
    const peer = async (instanceId?: string) => {
        const service = new ThreadRunControlService(
            f.db.getRepository(ChatConversationThread),
            f.db,
            f.execution,
            undefined,
            await startBoot(instanceId),
            redis
        )
        peers.push(service)
        return service
    }
    const row = () => f.db.manager.findOneByOrFail(ChatConversationThread, { threadId: f.threadId })
    const versions = () => f.db.query('SELECT id,xmin::text FROM chat_conversation_thread ORDER BY id')
    const writer = () => f.control.captureWriter(f.threadId, f.executionId)!
    const session = async () =>
        (await f.db.query('SELECT * FROM chat_run_owner_session WHERE "bootId"=$1', [boot.bootId]))[0]
    const finish = () => f.control.finish(f.threadId, f.executionId, 'idle', undefined, undefined, writer())
    beforeAll(async () => {
        await redis.connect()
    })
    afterAll(async () => {
        await redis.quit()
    })
    beforeEach(async () => {
        boot = await startBoot()
        f = await viewFixture(url, [], boot, process.env.XPERT_OWNER_PEER_SCHEMA, redis)
    })
    afterEach(async () => {
        jest.restoreAllMocks()
        for (const p of peers.splice(0)) await p.onModuleDestroy()
        await f?.close()
        for (const b of boots.splice(0)) await b.onModuleDestroy()
    })
    const { partial, streamReply } = replyRecoveryCases(() => ({ f, boot }), { peer, redis, row, writer, graceMs })

    it('does not renew or lock the thread even if each maintenance tick collides with a writer', async () => {
        const before = await row()
        const beforeVersions = await versions()
        const owner = readRunOwner(before.metadata)
        expect(owner).toEqual(writer().binding)
        expect(owner).not.toHaveProperty('expiresAt')
        for (let i = 0; i < 6; i++) {
            await f.db.transaction(async (manager) => {
                await manager.findOneOrFail(ChatConversationThread, {
                    where: { threadId: f.threadId },
                    lock: { mode: 'pessimistic_write' }
                })
                await f.control.reconcileRuns()
            })
            await withRunWriter(writer(), () => f.execution.admit(f.executionId, 'step-' + i))
            await f.execution.settle(f.executionId, 'step-' + i)
        }
        expect(await versions()).toEqual(beforeVersions)
        expect((await row()).metadata).toEqual(before.metadata)
        expect((await session()).revision).toBe('1')
        expect(await finish()).toBe('idle')
        expect(readRunOwner((await row()).metadata)).toBeNull()
    })
    it('ignores readiness and failed observations, resets a broken sequence, and verifies a returning boot', async () => {
        const other = await peer()
        const registry = boots[1]
        await boot.setReady(false)
        await other.reconcileRuns()
        expect((await session()).state).toBe('active')
        await redis.del('managed-connection:instance:' + boot.instanceId)
        await other.reconcileRuns()
        expect((await session()).state).toBe('suspect')
        await expect(withRunWriter(writer(), () => f.execution.admit(f.executionId, 'no'))).rejects.toThrow()
        jest.spyOn(registry, 'observeBoots').mockImplementationOnce(async (expected) =>
            expected.map((b) => ({ ...b, status: b.bootId === registry.bootId ? 'matching' : 'unknown' }))
        )
        await other.reconcileRuns()
        expect((await session()).suspectSince).toBeNull()
        await boot.setReady(true)
        await f.control.reconcileRuns()
        expect((await session()).state).toBe('active')
        expect(await finish()).toBe('idle')
    })
    it.each([
        { configured: undefined, seconds: graceMs / 1000 },
        { configured: 90, seconds: 90 },
        { configured: 180, seconds: 180 },
        { configured: 10, seconds: 45 }
    ])('requires $seconds seconds of confirmed absence with override $configured', async ({ configured, seconds }) => {
        const old = getConfig().threadOwnerGraceSeconds
        setConfig({ threadOwnerGraceSeconds: configured })
        try {
            const observer = await peer()
            await redis.del('managed-connection:instance:' + boot.instanceId)
            await observer.reconcileRuns()
            const age = async (elapsed: number) =>
                f.db.query(
                    `UPDATE chat_run_owner_session SET "suspectSince"=now()-$1::int*interval '1 second',
                       "lastMissAt"=now()-interval '15 seconds' WHERE "bootId"=$2`,
                    [elapsed, boot.bootId]
                )
            await age(seconds - 5)
            await observer.reconcileRuns()
            expect((await session()).state).toBe('suspect')
            expect((await row()).status).toBe('busy')
            await age(seconds + 1)
            await observer.reconcileRuns()
            expect((await session()).state).toBe('revoked')
        } finally {
            setConfig({ threadOwnerGraceSeconds: old })
        }
    })
    it('reconfirms one continuous boot after a local stall, without issuing a heartbeat per thread', async () => {
        const original = writer()
        const epoch = boot.getLeaseEpoch()
        await redis.del('managed-connection:instance:' + boot.instanceId)
        const heartbeat = jest.spyOn(redis, 'eval')
        const time = Date.now()
        const now = jest.spyOn(Date, 'now').mockReturnValue(time + 46000)
        try {
            await Promise.all(Array.from({ length: 20 }, () => original.reconfirm()))
            expect(heartbeat).toHaveBeenCalledTimes(1)
            expect(boot.getLeaseEpoch()).toBeGreaterThan(epoch)
            expect((await session()).id).toBe(original.binding.ownerId)
            expect((await session()).revision).toBe('2')
            await withRunWriter(original, () => f.execution.admit(f.executionId, 'after-stall'))
            await f.execution.settle(f.executionId, 'after-stall')
            expect(await finish()).toBe('idle')
        } finally {
            now.mockRestore()
        }
    })
    it('reconciles a missing boot only after the confirmed grace window; competing peers cannot repeat it', async () => {
        const a = await peer()
        const b = await peer()
        await redis.del('managed-connection:instance:' + boot.instanceId)
        await Promise.all([a.reconcileRuns(), b.reconcileRuns()])
        const suspected = await session()
        expect(suspected.state).toBe('suspect')
        expect(suspected.revision).toBe('2')
        await f.db.query(
            `UPDATE chat_run_owner_session SET "suspectSince"=now()-$2::int*interval '1 second',
            "lastMissAt"=now()-interval '15 seconds' WHERE id=$1`,
            [suspected.id, graceMs / 1000 + 5]
        )
        await Promise.all([a.reconcileRuns(), b.reconcileRuns()])
        expect((await session()).state).toBe('revoked')
        await Promise.all([a.reconcileRuns(), b.reconcileRuns()])
        expect((await row()).status).toBe('error')
        const control = await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })
        expect(control.terminationCause).toBe('owner_lost')
        expect(await a.recoverOrphanRun(f.threadId)).toBe(false)
    })
    it('fences a replaced boot before batch cleanup, including late tool, snapshot and finish', async () => {
        const store = new RunDisplaySnapshotStore(f.db)
        const handle = f.control.displaySnapshotOwner(f.threadId, f.executionId)!
        const snapshot = await store.begin(f.tenant, f.threadId, f.executionId, handle, '1-0')
        expect(snapshot).not.toBeNull()
        const display = { activeMessageId: 'one', messages: [] }
        expect(await store.save(snapshot, 1, '2-0', display)).not.toBeNull()
        const old = writer()
        const replacement = await peer(boot.instanceId)
        await replacement.reconcileRuns()
        expect((await session()).state).toBe('revoked')
        await expect(withRunWriter(old, () => f.execution.admit(f.executionId, 'late'))).rejects.toThrow()
        expect(await store.save(snapshot, 2, '3-0', display)).toBeNull()
        expect(await store.begin(f.tenant, f.threadId, f.executionId, handle, '4-0')).toBeNull()
        expect(await finish()).not.toBe('idle')
        await replacement.reconcileRuns()
        expect((await row()).status).toBe('error')
        await replacement.start(f.threadId, randomUUID())
        await f.control.finish(f.threadId, f.executionId, 'idle', undefined, undefined, old)
        expect((await row()).status).toBe('busy')
    })
    it('keeps per-segment identity across async graph turns and fences old callbacks on same-ID resume', async () => {
        const old = writer()
        const events = withRunWriter(old, () =>
            agentEventSource(undefined, async function* () {
                await f.execution.admit(f.executionId, 'admitted')
                yield 'ok'
                await f.execution.settle(f.executionId, 'admitted')
            })
        )()
        const iterator = (await events)[Symbol.asyncIterator]()
        expect((await iterator.next()).value).toBe('ok')
        await iterator.next()
        const { result } = await f.pause()
        expect(readRunOwner((await row()).metadata)).toBeNull()
        await f.control.claimResume(f.threadId, f.executionId, result.pauseId, (await row()).runControl.graphRevision)
        await f.control.bindResumedExecution(f.threadId, result.pauseId, f.executionId)
        expect(writer().binding.claimId).not.toBe(old.binding.claimId)
        await expect(withRunWriter(old, () => f.execution.admit(f.executionId, 'late'))).rejects.toThrow()
        expect(await f.control.finish(f.threadId, f.executionId, 'idle', undefined, undefined, old)).toBe('busy')
        expect(await finish()).toBe('idle')
    })
    it('never falls back to an unguarded legacy path on unknown ownership or a missing session', async () => {
        const current = writer()
        await f.db.query('DELETE FROM chat_run_owner_session')
        await expect(withRunWriter(current, () => f.execution.admit(f.executionId, 'lost'))).rejects.toThrow()
        await f.db.manager.update(
            ChatConversationThread,
            { threadId: f.threadId },
            { metadata: { [RUN_OWNER_KEY]: { version: 3 } } }
        )
        await expect(f.execution.admit(f.executionId, 'invalid')).rejects.toThrow()
        expect(await f.control.recoverOrphanRun(f.threadId)).toBe(false)
        expect(await finish()).toBe('busy')
    })
    it('executes a controlled LangGraph stream, then rejects late checkpoints, tool starts and message writes', async () => {
        const proof = writer()
        const saver = new CopilotCheckpointSaver(
            f.db.getRepository(CopilotCheckpoint),
            f.db.getRepository(CopilotCheckpointWrites)
        )
        const config = {
            configurable: {
                ...f.tenant,
                thread_id: f.threadId,
                rootExecutionId: f.executionId,
                executionId: f.executionId,
                xpertGraphRevision: (await row()).runControl.graphRevision,
                checkpoint_ns: ''
            }
        }
        const task = await f.tasks.execution(f.executionId)
        const callbacks = withRunWriter(proof, () => executionToolReceipts(f.execution, f.executionId))
        const begin = (run: string) =>
            callbacks.handleToolStart?.({ lc: 1, type: 'not_implemented', id: ['local'] }, '', run)
        const graph = new StateGraph(Annotation.Root({ result: Annotation<string>() }))
            .addNode('work', async () => {
                expect(await f.control.shouldPause(f.threadId, f.executionId)).toBe(false)
                await begin('real')
                await callbacks.handleToolEnd?.('ok', 'real')
                return { result: 'done' }
            })
            .addEdge(START, 'work')
            .addEdge('work', END)
            .compile({ checkpointer: saver })
        const stream = withRunWriter(proof, () =>
            agentEventSource(
                { version: 2, targetId: task.id },
                () => graph.stream({ result: '' }, { ...config, durability: 'sync' }),
                () => f.executionId
            )
        )
        const results = []
        for await (const item of await stream()) results.push(item)
        expect(results.length).toBeGreaterThan(0)
        const count = () => f.db.manager.countBy(CopilotCheckpoint, { thread_id: f.threadId })
        await expect(saver.putWrites(config, [['result', 'missing']], 'task')).rejects.toThrow()
        const before = await count()
        expect(before).toBeGreaterThan(0)
        const other = await peer(boot.instanceId)
        await other.reconcileRuns()
        await expect(begin('late')).rejects.toThrow()
        await expect(
            withRunWriter(proof, () => saver.put(config, emptyCheckpoint(), { source: 'input', step: -1, parents: {} }))
        ).rejects.toThrow()
        await expect(
            withRunWriter(proof, () => saver.putWrites(config, [['result', 'late']], 'task'))
        ).rejects.toThrow()
        await expect(f.db.transaction((manager) => guardProducerWrite(manager, f.executionId, proof))).rejects.toThrow()
        expect(await count()).toBe(before)
    })
    it.each([false, true])(
        'releases the deleted Thread writer without retrying forever (queued=%s)',
        async (queued) => {
            const original = writer()
            const complete = () => f.control.finish(f.threadId, f.executionId, 'idle', undefined, undefined, original)
            const end = jest.spyOn(f.execution, 'end')
            if (queued) {
                end.mockRejectedValueOnce(new Error('rollback'))
                await expect(complete()).rejects.toThrow('rollback')
                expect(writer()).toBe(original)
            }
            await f.db.manager.delete(ChatConversationThread, { threadId: f.threadId })
            if (queued) await f.control.reconcileRuns()
            else await expect(complete()).rejects.toBeInstanceOf(NotFoundException)
            expect(writer()).toBeUndefined()
            const retry = jest.spyOn(ThreadRunWriterRegistry.prototype, 'transition')
            await f.control.reconcileRuns()
            await f.control.reconcileRuns()
            expect(end).toHaveBeenCalledTimes(queued ? 1 : 0)
            expect(retry).not.toHaveBeenCalled()
        }
    )

    it('retries only the completed producer after a failed commit without revoking its boot', async () => {
        const end = jest.spyOn(f.execution, 'end').mockRejectedValueOnce(new Error('rollback'))
        await expect(finish()).rejects.toThrow('rollback')
        expect((await row()).status).toBe('busy')
        await f.control.reconcileRuns()
        expect((await row()).status).toBe('idle')
        expect((await session()).revision).toBe('1')
        expect(end).toHaveBeenCalledTimes(2)
    })
    it('fences a durable reservation even if the process never enters start', async () => {
        await finish()
        const id = randomUUID()
        const reserved = await f.control.prepareWriter(f.threadId, id)
        await f.db.transaction(async (manager) => {
            const thread = await manager.findOneOrFail(ChatConversationThread, {
                where: { threadId: f.threadId },
                lock: { mode: 'pessimistic_write' }
            })
            await f.control.reservation(reserved)(manager, thread)
            thread.status = 'busy'
            await manager.save(thread)
        })
        expect(readRunOwner((await row()).metadata)).toEqual(reserved.binding)
        const replacement = await peer(boot.instanceId)
        await replacement.reconcileRuns()
        await replacement.reconcileRuns()
        expect((await row()).status).toBe('error')
        await expect(f.control.start(f.threadId, id, undefined, false, reserved)).rejects.toThrow()
    })
    it('protects a terminating run with an unsettled tool and preserves explicit user intent on loss', async () => {
        const proof = writer()
        await withRunWriter(proof, () => f.execution.admit(f.executionId, 'pending'))
        const parent = await f.tasks.execution(f.executionId)
        const external = await f.tasks.register({
            ...f.tenant,
            kind: 'mcp-operation',
            resourceId: randomUUID(),
            parent: { version: 2, targetId: parent.id }
        })
        await f.tasks.receipt(external.id, 'unknown')
        await f.control.cancel(f.threadId, [f.executionId])
        const replacement = await peer(boot.instanceId)
        await replacement.reconcileRuns()
        await replacement.reconcileRuns()
        expect((await row()).runControl.state).toBe('terminating')
        await f.tasks.receipt(external.id, 'completed')
        await f.execution.settle(f.executionId, 'pending')
        await replacement.reconcileRuns()
        expect((await row()).runControl).toBeNull()
        expect((await row()).status).toBe('interrupted')
        expect(
            (await f.db.manager.findOneByOrFail(ExecutionControl, { executionId: f.executionId })).terminationCause
        ).toBe('stopped')
    })
    it('keeps pending finish authoritative through revocation and never replays attached work', async () => {
        const parent = await f.tasks.execution(f.executionId)
        const child = await f.tasks.register({
            ...f.tenant,
            kind: 'mcp-operation',
            resourceId: randomUUID(),
            parent: { version: 2, targetId: parent.id }
        })
        await f.tasks.receipt(child.id, 'running')
        expect(await finish()).toBe('busy')
        expect((await row()).runControl.pendingFinish.status).toBe('idle')
        const replacement = await peer(boot.instanceId)
        await replacement.reconcileRuns()
        expect((await row()).runControl.state).toBe('settling')
        await f.tasks.receipt(child.id, 'completed')
        await replacement.reconcileRuns()
        expect((await row()).status).toBe('idle')
        expect(readRunOwner((await row()).metadata)).toBeNull()
    })
    it('resumes the same execution after an input wait on a different boot', async () => {
        const old = writer()
        const operation = { tasks: [] }
        await f.control.finish(f.threadId, f.executionId, 'interrupted', undefined, operation, old)
        expect((await row()).runControl.state).toBe('input_wait')
        expect(readRunOwner((await row()).metadata)).toBeNull()
        const replacement = await peer(boot.instanceId)
        await replacement.reconcileRuns()
        await replacement.reconcileRuns()
        expect((await row()).status).toBe('interrupted')
        await replacement.start(f.threadId, f.executionId, undefined, true)
        const fresh = replacement.captureWriter(f.threadId, f.executionId)
        expect(fresh.binding.claimId).not.toBe(old.binding.claimId)
        const before = await versions()
        await f.control.finishAdmission(old, 'late callback')
        expect(await versions()).toEqual(before)
        expect(readRunOwner((await row()).metadata)).toEqual(fresh.binding)
        await expect(f.db.transaction((m) => guardProducerWrite(m, f.executionId, old))).rejects.toThrow()
        expect(await replacement.finish(f.threadId, f.executionId, 'idle', undefined, undefined, fresh)).toBe('idle')
    })
    it.each([null, { owner: 'obsolete', expiresAt: '2000-01-01T00:00:00.000Z' }])(
        'refuses malformed and obsolete ownership without time-based recovery %j',
        async (value) => {
            const metadata = value ? { [RUN_OWNER_KEY]: { ...value, executionId: f.executionId } } : {}
            await f.db.manager.update(ChatConversationThread, { threadId: f.threadId }, { metadata })
            const observer = await peer()
            await observer.reconcileRuns()
            expect(await observer.recoverOrphanRun(f.threadId)).toBe(false)
            await expect(f.db.transaction((m) => guardProducerWrite(m, f.executionId, writer()))).rejects.toThrow()
            await expect(withRunWriter(writer(), () => f.execution.admit(f.executionId, 'bad'))).rejects.toThrow()
            expect(await finish()).toBe('busy')
            expect((await row()).metadata).toEqual(metadata)
        }
    )
    it('rejects a new writer on a missing process table before setting busy', async () => {
        await finish()
        const other = await peer()
        await f.db.query('DROP TABLE chat_run_owner_session')
        await expect(other.start(f.threadId, randomUUID())).rejects.toMatchObject({ response: { reason: 'schema' } })
        expect((await row()).status).toBe('idle')
    })
    it('holds a shared process fence through a producer commit and retries revocation under contention', async () => {
        const proof = writer()
        const replacement = await peer(boot.instanceId)
        await f.db.transaction(async (manager) => {
            await guardProducerWrite(manager, f.executionId, proof)
            await replacement.reconcileRuns()
            expect((await session()).state).toBe('active')
        })
        await replacement.reconcileRuns()
        expect((await session()).state).toBe('revoked')
        await expect(f.db.transaction((manager) => guardProducerWrite(manager, f.executionId, proof))).rejects.toThrow()
    })
    it('keeps the graph revision, encrypted context and row version on a duplicate start', async () => {
        const before = await row()
        const initial = await versions()
        expect(before.runControl.graphRevision).toBeTruthy()
        const duplicate = await f.control.start(f.threadId, f.executionId, { ignored: true })
        expect(duplicate).toBeUndefined()
        expect(writer()).toBe(f.writer)
        expect((await row()).runControl).toEqual(before.runControl)
        expect(await versions()).toEqual(initial)
    })

    async function admissionFixture() {
        const userId = randomUUID()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(userId)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(f.tenant.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(f.tenant.organizationId)
        await f.db.manager.update(ChatConversation, { id: f.conversation.id }, { createdById: userId })
        const admission = new ChatExecutionAdmissionService(f.db, f.control)
        const request = {
            action: 'send' as const,
            conversationId: f.conversation.id,
            message: { input: { input: 'continue' } }
        }
        return { admission, request }
    }

    it.each([false, true])('rejects same-ID reentry without the original writer (automatic=%s)', async (automatic) => {
        const { admission, request } = await admissionFixture()
        const options = { execution: { id: f.executionId }, automatic }
        const run = jest.fn(async () => defer(async () => 'ok'))
        const remote = new ChatExecutionAdmissionService(f.db, await peer())
        const other = await f.control.prepareWriter(f.threadId, f.executionId)
        await expect(admission.run(request, options, run)).rejects.toThrow()
        await expect(withRunWriter(other, () => admission.run(request, options, run))).rejects.toThrow()
        await expect(withRunWriter(f.writer, () => remote.run(request, options, run))).rejects.toThrow()
        expect(run).not.toHaveBeenCalled()
        expect((await row()).status).toBe('busy')
        expect(writer()).toBe(f.writer)
        const stream = await withRunWriter(f.writer, () => admission.run(request, options, run))
        await f.db.manager.update(XpertAgentExecution, f.executionId, { status: XpertAgentExecutionStatusEnum.SUCCESS })
        expect(await lastValueFrom(stream)).toBe('ok')
        expect(run).toHaveBeenCalledTimes(1)
        expect((await row()).status).toBe('idle')
    })

    it.each(['setup', 'stream'])('retries failed %s settlement without replaying the graph', async (phase) => {
        await finish()
        const { admission, request } = await admissionFixture()
        const failure = new Error(phase + ' failed')
        const run = jest.fn(async () => {
            if (phase === 'setup') throw failure
            return defer(async () => {
                throw failure
            })
        })
        await f.db.query("ALTER TABLE xpert_agent_execution ADD CONSTRAINT reject_error CHECK (status != 'error')")
        try {
            await expect(admission.run(request, {}, run).then((stream) => lastValueFrom(stream))).rejects.toBe(failure)
        } finally {
            await f.db.query('ALTER TABLE xpert_agent_execution DROP CONSTRAINT reject_error')
        }
        const reserved = await row()
        const id = reserved.runControl.executionId
        expect(reserved.status).toBe('busy')
        expect(f.control.captureWriter(f.threadId, id)).toBeDefined()
        await f.control.reconcileRuns()
        await f.control.reconcileRuns()
        expect((await session()).state).toBe('active')
        expect(await row()).toMatchObject({ status: 'error', error: failure.message, runControl: null })
        expect(readRunOwner((await row()).metadata)).toBeNull()
        expect(f.control.captureWriter(f.threadId, id)).toBeUndefined()
        expect(await f.db.manager.findOneByOrFail(XpertAgentExecution, { id })).toMatchObject({
            status: XpertAgentExecutionStatusEnum.ERROR,
            error: failure.message,
            completedAt: expect.any(Date)
        })
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('binds real chat admission to the observable producer and rejects a concurrent run', async () => {
        await finish()
        const { admission, request } = await admissionFixture()
        const run = jest.fn(async (executionId: string) =>
            defer(async () => {
                await f.execution.admit(executionId, 'work')
                await f.execution.settle(executionId, 'work')
                await f.db.manager.update(
                    XpertAgentExecution,
                    { id: executionId },
                    { status: XpertAgentExecutionStatusEnum.SUCCESS }
                )
                return 'ok'
            })
        )
        const stream = await admission.run(request, {}, run)
        expect(readRunOwner((await row()).metadata)?.ownerId).toBe((await session()).id)
        const remote = new ChatExecutionAdmissionService(f.db, await peer())
        await expect(remote.run(request, {}, run)).rejects.toThrow('running or paused')
        expect(await lastValueFrom(stream)).toBe('ok')
        expect(run).toHaveBeenCalledTimes(1)
        expect((await row()).status).toBe('idle')
        expect(readRunOwner((await row()).metadata)).toBeNull()
    })
    const scale = process.env.XPERT_OWNER_SCALE === '1' ? it : it.skip
    scale(
        'maintains 1,000 running threads on four boots for 120 scan cycles without touching any thread',
        async () => {
            const services = [f.control, await peer(), await peer(), await peer()]
            const jobs = Array.from({ length: 999 }, (_, i) => ({
                threadId: randomUUID(),
                executionId: randomUUID(),
                control: services[i % 4]
            }))
            await f.db.manager.insert(
                ChatConversationThread,
                jobs.map(({ threadId }) => ({
                    ...f.tenant,
                    id: randomUUID(),
                    threadId,
                    conversationId: f.conversation.id,
                    status: 'idle',
                    metadata: {}
                }))
            )
            for (let i = 0; i < jobs.length; i += 6)
                await Promise.all(jobs.slice(i, i + 6).map((j) => j.control.start(j.threadId, j.executionId)))
            const initial = await versions()
            expect(initial).toHaveLength(1000)
            const reads = jest.spyOn(redis, 'get')
            for (let i = 0; i < 120; i++) await Promise.all(services.map((service) => service.reconcileRuns()))
            expect(reads.mock.calls.length).toBe(4 * 4 * 120)
            expect(await versions()).toEqual(initial)
            expect(
                await f.db.query(
                    'SELECT DISTINCT state,revision,count(*)::int FROM chat_run_owner_session GROUP BY state,revision'
                )
            ).toEqual([{ state: 'active', revision: '1', count: 4 }])
            expect(await finish()).toBe('idle')
        },
        180000
    )

    const childChunks = [
        partial,
        '\n核对订单 🧾 ',
        ...Array.from({ length: 64 }, (_, index) => String(index) + ' / '),
        '最后一段。'
    ]
    // A real peer owns its own Thread, clock, pool and Redis heartbeat. SIGKILL bypasses graceful cleanup.
    if (process.env.XPERT_OWNER_PEER_SCHEMA) {
        it('child boot fixture', async () => {
            f.control.onModuleInit()
            const stream = await streamReply(true, '', childChunks[0], 'outage')
            for (const data of childChunks.slice(1)) stream.send({ type: 'message', data })
            await wait(90000)
        }, 95000)
    }
    const multiprocess = process.env.XPERT_OWNER_MULTIPROCESS === '1' ? it : it.skip
    multiprocess(
        'loses only the killed Node process after real TTL and continuous missing evidence',
        async () => {
            const schema = String(f.db.driver.schema)
            const child = spawn(
                process.execPath,
                [
                    require.resolve('jest/bin/jest'),
                    '--config',
                    'packages/server-ai/jest.config.ts',
                    '--runInBand',
                    '--runTestsByPath',
                    __filename,
                    '-t',
                    'child boot fixture'
                ],
                {
                    env: { ...process.env, XPERT_OWNER_PEER_SCHEMA: schema },
                    stdio: 'ignore'
                }
            )
            const exited = once(child, 'exit')
            try {
                const remote = async () =>
                    f.db.manager
                        .createQueryBuilder(ChatConversationThread, 't')
                        .where('t.threadId <> :local', { local: f.threadId })
                        .getOne()
                const until = Date.now() + 55000
                while (!(await remote())?.runControl?.graphRevision && Date.now() < until && child.exitCode === null)
                    await wait(250)
                const active = await remote()
                expect(active?.runControl?.graphRevision).toBeTruthy()
                const remoteOwnerId = readRunOwner(active.metadata)?.ownerId
                expect(remoteOwnerId).toBeDefined()
                expect(remoteOwnerId).not.toBe(writer().binding.ownerId)
                const runId = active.runControl.executionId
                const reply = async () => f.db.manager.findOneBy(ChatMessage, { executionId: runId })
                const service = new RedisSseStreamService(redis, new RunDisplaySnapshotStore(f.db))
                const delivered = async () => {
                    const [last] = await redis.xRevRange(service.getStreamKey(active.threadId, runId), '+', '-', {
                        COUNT: 1
                    })
                    return last?.message.data === JSON.stringify({ type: 'message', data: childChunks.at(-1) })
                }
                while (!(await delivered()) && Date.now() < until + 10000) await wait(50)
                expect(await delivered()).toBe(true)
                const events = await redis.xRange(service.getStreamKey(active.threadId, runId), '-', '+')
                const sent = events
                    .map(({ message }) => JSON.parse(message.data))
                    .filter((event) => event.type === 'message')
                    .map((event) => event.data)
                expect(sent).toEqual(childChunks)
                expect((await reply()).content).toBe('')
                const killedAt = Date.now()
                child.kill('SIGKILL')
                await exited
                f.control.onModuleInit()
                // The peer's live key still had almost its full 45-second TTL when it exited.
                await wait(graceMs + 31000)
                expect((await remote()).status).toBe('busy')
                while ((await remote())?.status === 'busy' && Date.now() - killedAt < graceMs + 98000) await wait(1000)
                expect((await remote()).status).toBe('error')
                const [revocation] = await f.db.query(
                    `SELECT reason, EXTRACT(EPOCH FROM ("revokedAt" - "suspectSince")) * 1000 AS elapsed
                     FROM chat_run_owner_session WHERE id = $1 AND state = 'revoked'`,
                    [remoteOwnerId]
                )
                expect(revocation.reason).toBe('missing')
                expect(await reply()).toMatchObject({ status: 'aborted', content: sent.join('') })
                await f.control.reconcileRuns()
                expect(await f.db.manager.countBy(ChatMessage, { executionId: runId })).toBe(1)
                expect((await reply()).content).toBe(childChunks.join(''))
                expect(Number(revocation.elapsed)).toBeGreaterThanOrEqual(graceMs)
                expect(
                    (
                        await f.db.manager.findOneByOrFail(ExecutionControl, {
                            executionId: active.runControl.executionId
                        })
                    ).terminationCause
                ).toBe('owner_lost')
                expect((await row()).status).toBe('busy')
                expect(await finish()).toBe('idle')
            } finally {
                if (child.exitCode === null && !child.killed) child.kill('SIGKILL')
                await exited
            }
        },
        graceMs + 165000
    )
    const endurance = process.env.XPERT_OWNER_ENDURANCE === '1' ? it : it.skip
    endurance(
        'survives real 15s scan collisions and a long quiet tool with zero thread heartbeat writes',
        async () => {
            const initial = await row()
            const beforeVersions = await versions()
            const start = Date.now()
            f.control.onModuleInit()
            for (let i = 1; i <= 5; i++) {
                await wait(Math.max(0, start + 15000 * i - 200 - Date.now()))
                await f.db.transaction(async (manager) => {
                    await manager.findOneOrFail(ChatConversationThread, {
                        where: { threadId: f.threadId },
                        lock: { mode: 'pessimistic_write' }
                    })
                    await wait(450)
                })
            }
            await wait(Math.max(0, start + Number(process.env.XPERT_OWNER_QUIET_MS || 88200) - Date.now()))
            await withRunWriter(writer(), () => f.execution.admit(f.executionId, 'active'))
            await wait(6000)
            expect((await row()).status).toBe('busy')
            expect((await row()).metadata).toEqual(initial.metadata)
            expect(await versions()).toEqual(beforeVersions)
            await f.execution.settle(f.executionId, 'active')
            expect(await finish()).toBe('idle')
        },
        Math.max(115000, Number(process.env.XPERT_OWNER_QUIET_MS || 0) + 30000)
    )
})
