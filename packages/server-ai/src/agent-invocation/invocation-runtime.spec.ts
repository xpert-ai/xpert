jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { DiscoveryService, Reflector } from '@nestjs/core'
import { DataSource } from 'typeorm'
import { ExecutionTaskControl, TaskControlStore } from '@xpert-ai/server-core'
import {
    AgentInvocationRequest,
    AgentInvocationScope,
    AgentRuntimeRegistry,
    DefaultRuntimeCapabilityRegistry,
    IAgentRuntimeStrategy,
    BUILTIN_GLOBAL_SCOPE,
    AgentRuntimeObservation
} from '@xpert-ai/plugin-sdk'
import { AgentInvocationRuntime } from './invocation-runtime'
import { AgentInvocationNotStartedError } from './invocation-errors'
import { MemoryInvocationStore } from './invocation-test-store'

function fixture() {
    const store = new MemoryInvocationStore()
    const registry = new AgentRuntimeRegistry({} as DiscoveryService, new Reflector())
    const start = jest
        .fn<Promise<AgentRuntimeObservation>, Parameters<IAgentRuntimeStrategy['start']>>()
        .mockResolvedValue({ status: 'succeeded', result: { text: 'done' } })
    const strategy: IAgentRuntimeStrategy = {
        capabilities: { recovery: 'checkpoint', interactions: true, cancellation: true, background: true },
        start,
        inspect: jest.fn().mockResolvedValue({ status: 'running' }),
        cancel: jest.fn().mockResolvedValue({ status: 'cancelling' }),
        respond: jest.fn().mockResolvedValue({ status: 'running' })
    }
    registry.register('test', strategy, { kind: 'builtin', scopeKey: BUILTIN_GLOBAL_SCOPE })
    const runtime = new AgentInvocationRuntime(store, registry)
    const scope: AgentInvocationScope = {
        tenantId: 'tenant',
        organizationId: 'org',
        userId: 'user',
        parentExecutionId: 'parent',
        callerAgentKey: 'leader'
    }
    const access = {
        scope,
        capabilities: new DefaultRuntimeCapabilityRegistry(),
        authorize: jest.fn().mockResolvedValue(undefined),
        isSuspension: (error: unknown) => error instanceof Error && error.message === 'checkpoint'
    }
    const request: AgentInvocationRequest = {
        callId: 'call-1',
        target: { bindingId: 'binding', provider: 'test', reference: 'agent', revision: '1', configuration: {} },
        input: { prompt: 'task' }
    }
    return { store, registry, runtime, scope, access, request, strategy, start, api: runtime.scoped(access) }
}

describe('AgentInvocationRuntime', () => {
    function controlledFixture() {
        const f = fixture()
        const parent = Object.assign(new ExecutionTaskControl(), {
            id: 'task',
            tenantId: f.scope.tenantId,
            organizationId: f.scope.organizationId,
            attempts: [f.scope.parentExecutionId],
            currentExecutionId: f.scope.parentExecutionId
        })
        // No database is opened: persistence is stubbed while the Runtime resolves and enforces identity.
        const tasks = new TaskControlStore(new DataSource({ type: 'postgres' }))
        jest.spyOn(tasks, 'execution').mockResolvedValue(parent)
        jest.spyOn(tasks, 'register').mockResolvedValue(Object.assign(new ExecutionTaskControl(), { id: 'child' }))
        jest.spyOn(tasks, 'claim').mockResolvedValue('claim')
        jest.spyOn(tasks, 'receipt').mockResolvedValue(undefined)
        const runtime = new AgentInvocationRuntime(f.store, f.registry, undefined, tasks)
        return { ...f, parent, tasks, runtime }
    }

    it('reuses calls across attempts but admits new calls only from the current execution', async () => {
        const f = controlledFixture()
        const first = await f.runtime.scoped(f.access).start(f.request)
        f.parent.attempts.push('resumed')
        f.parent.currentExecutionId = 'resumed'
        const current = { ...f.scope, parentExecutionId: 'resumed' }
        const resumed = f.runtime.scoped({ ...f.access, scope: current })
        expect((await resumed.start(f.request)).id).toBe(first.id)
        expect(f.start).toHaveBeenCalledTimes(1)
        expect((await resumed.start({ ...f.request, callId: 'next-call' })).scope).toEqual(f.scope)
        expect(current.parentExecutionId).toBe('resumed')
        await expect(f.runtime.scoped(f.access).start({ ...f.request, callId: 'stale-new-call' })).rejects.toThrow()
        expect(f.start).toHaveBeenCalledTimes(2)
    })

    it.each(['tenant', 'organization', 'missing-attempt'] as const)(
        'rejects an invalid task identity before reserving or launching a call (%s)',
        async (invalid) => {
            const f = controlledFixture()
            if (invalid === 'tenant') f.parent.tenantId = 'other'
            if (invalid === 'organization') f.parent.organizationId = 'other'
            if (invalid === 'missing-attempt') f.parent.attempts = []
            await expect(f.runtime.scoped(f.access).start(f.request)).rejects.toThrow()
            expect(f.store.rows.size).toBe(0)
            expect(f.tasks.register).not.toHaveBeenCalled()
            expect(f.start).not.toHaveBeenCalled()
        }
    )

    it('keeps an owned slow startup live across inspections, then clears its fence', async () => {
        jest.useFakeTimers()
        try {
            const f = fixture()
            f.start.mockImplementation(async (_request, context) => {
                await jest.advanceTimersByTimeAsync(270_000)
                const other = new AgentInvocationRuntime(f.store, f.registry).scoped(f.access)
                expect((await other.inspect(context.invocationId)).status).toBe('running')
                expect(f.strategy.inspect).not.toHaveBeenCalled()
                return { status: 'running', handle: { sessionId: 'ready', runId: 'run' } }
            })
            const started = await f.api.start(f.request)
            expect(started.startPendingUntil).toBeUndefined()
            expect(started.startPendingId).toBeUndefined()
            expect(jest.getTimerCount()).toBe(0)
            await f.api.inspect(started.id)
            expect(f.strategy.inspect).toHaveBeenCalledTimes(1)
        } finally {
            jest.useRealTimers()
        }
    })

    it.each(['owner', 'cancel', 'expired'] as const)('never revives a startup after %s changes', async (change) => {
        jest.useFakeTimers()
        try {
            const f = fixture()
            f.start.mockImplementation(async (_request, context) => {
                const row = f.store.rows.get(context.invocationId)
                if (change === 'owner') row.invocation.startPendingId = 'new-owner'
                if (change === 'cancel')
                    row.invocation.control = { intent: 'terminated', requestedAt: new Date().toISOString() }
                if (change === 'expired') row.invocation.startPendingUntil = new Date(0).toISOString()
                const until = row.invocation.startPendingUntil
                await jest.advanceTimersByTimeAsync(180_000)
                expect(f.store.rows.get(context.invocationId).invocation.startPendingUntil).toBe(until)
                return { status: 'running' }
            })
            await f.api.start(f.request)
            expect(jest.getTimerCount()).toBe(0)
        } finally {
            jest.useRealTimers()
        }
    })

    it('fences intermediate launch receipts across runtime instances and inspects immediately after start returns', async () => {
        const f = fixture()
        f.start.mockImplementation(async (_request, context) => {
            await context.checkpoint({ status: 'running', handle: { sessionId: 'pending', runId: 'run' } })
            const other = new AgentInvocationRuntime(f.store, f.registry).scoped(f.access)
            const observed = await other.inspect(context.invocationId)
            expect(observed.status).toBe('running')
            expect(observed.startPendingUntil).toBeDefined()
            expect(f.strategy.inspect).not.toHaveBeenCalled()
            return { status: 'running', handle: { sessionId: 'ready', runId: 'run' } }
        })
        const started = await f.api.start(f.request)
        expect(started.startPendingUntil).toBeUndefined()
        await f.api.inspect(started.id)
        expect(f.strategy.inspect).toHaveBeenCalledTimes(1)
    })

    it('expires an abandoned startup fence without relaunching work', async () => {
        const f = fixture()
        f.start.mockImplementation(async (_request, context) => {
            await context.checkpoint({ status: 'running', handle: { sessionId: 'pending', runId: 'run' } })
            f.store.rows.get(context.invocationId).invocation.startPendingUntil = new Date(0).toISOString()
            jest.mocked(f.strategy.inspect).mockResolvedValue({ status: 'unknown' })
            const other = new AgentInvocationRuntime(f.store, f.registry).scoped(f.access)
            expect((await other.inspect(context.invocationId)).status).toBe('unknown')
            expect((await other.start(f.request)).status).toBe('unknown')
            return { status: 'running' }
        })
        expect((await f.api.start(f.request)).status).toBe('unknown')
        expect(f.strategy.inspect).toHaveBeenCalledTimes(1)
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('marks an expired startup without a receipt unknown and never replays it', async () => {
        const f = fixture()
        f.start.mockImplementation(async (_request, context) => {
            f.store.rows.get(context.invocationId).invocation.startPendingUntil = new Date(0).toISOString()
            expect((await f.api.inspect(context.invocationId)).status).toBe('unknown')
            expect((await f.api.start(f.request)).status).toBe('unknown')
            return { status: 'running' }
        })
        expect((await f.api.start(f.request)).status).toBe('unknown')
        expect(f.strategy.inspect).not.toHaveBeenCalled()
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('allows cancellation during the startup fence and preserves it when start returns', async () => {
        const f = fixture()
        f.start.mockImplementation(async (_request, context) => {
            await context.checkpoint({ status: 'running', handle: { sessionId: 'pending', runId: 'run' } })
            expect((await f.api.cancel(context.invocationId)).status).toBe('cancelling')
            return { status: 'running' }
        })
        expect((await f.api.start(f.request)).status).toBe('cancelling')
        expect(f.strategy.cancel).toHaveBeenCalledTimes(1)
    })

    const dispatch = {
        version: 1 as const,
        requestId: '00000000-0000-4000-8000-000000000001',
        sourceMessageId: 'source-message',
        replyTo: {
            xpertId: '00000000-0000-4000-8000-000000000002',
            agentKey: 'main',
            conversationId: '00000000-0000-4000-8000-000000000003',
            threadId: 'thread'
        }
    }

    it('recovers a queued reservation once and never relaunches a running record without a receipt', async () => {
        const f = fixture()
        const admitted = await f.api.start(f.request)
        const record = f.store.rows.get(admitted.id)
        record.invocation.status = 'queued'
        f.start.mockClear().mockResolvedValue({ status: 'running' })
        const receipts = await Promise.all([f.api.start(f.request), f.api.start(f.request)])
        expect(f.start).toHaveBeenCalledTimes(1)
        expect(receipts.every((receipt) => receipt.id === admitted.id)).toBe(true)
        await f.api.start(f.request)
        expect(f.start).toHaveBeenCalledTimes(1)
    })
    it('pins reply metadata in the existing invocation identity without sending it to the adapter', async () => {
        const f = fixture()
        const request = { ...f.request, dispatch }
        const first = await f.api.start(request)
        expect(first.request.dispatch).toEqual(dispatch)
        expect(await f.api.start(request)).toEqual(first)
        expect(f.start).toHaveBeenCalledTimes(1)
        expect(f.start.mock.calls[0][0]).not.toHaveProperty('dispatch')
        await expect(
            f.api.start({ ...request, dispatch: { ...dispatch, sourceMessageId: 'changed' } })
        ).rejects.toThrow()
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('rejects malformed reply metadata before reservation or launch', async () => {
        const f = fixture()
        await expect(f.api.start({ ...f.request, dispatch: { ...dispatch, requestId: 'invalid' } })).rejects.toThrow()
        expect(f.store.rows.size).toBe(0)
        expect(f.start).not.toHaveBeenCalled()
    })

    it.each(['implementation', 'review'] as const)(
        'passes detached host task context to %s adapters without reply routing',
        async (type) => {
            const f = fixture()
            const id = '00000000-0000-4000-8000-000000000004'
            const digest = 'sha256:' + 'a'.repeat(64)
            const projectTask = {
                projectId: id,
                projectTaskId: id,
                taskExecutionId: id,
                specification: {
                    digest,
                    specification: {
                        version: 1 as const,
                        title: 'Check totals',
                        requirements: ['Totals match'],
                        steps: []
                    }
                },
                purpose:
                    type === 'implementation'
                        ? { type: 'implementation' as const }
                        : {
                              type: 'review' as const,
                              implementationExecutionId: dispatch.requestId,
                              implementationInvocationId: id,
                              specificationDigest: digest,
                              evidence: [{ type: 'invocation_result' as const, invocationId: id, revision: 1 }]
                          }
            }
            f.start.mockImplementation(async (request, context) => {
                expect(context.projectTask).toEqual(projectTask)
                expect(request).not.toHaveProperty('dispatch')
                expect(context).not.toHaveProperty('dispatch')
                expect(context).not.toHaveProperty('replyTo')
                // A plugin can mutate its detached copy without rewriting the persisted task snapshot.
                context.projectTask.specification.specification.title = 'Plugin-local change'
                return { status: 'running', handle: { sessionId: 'session', runId: 'run' } }
            })
            const started = await f.api.start({ ...f.request, dispatch: { ...dispatch, projectTask } })
            expect(started.request.dispatch.projectTask).toEqual(projectTask)
            expect(f.store.rows.get(started.id).invocation.request.dispatch.projectTask).toEqual(projectTask)
            await f.api.inspect(started.id)
            expect(f.strategy.inspect).toHaveBeenCalledWith(started.handle, expect.objectContaining({ projectTask }))
        }
    )

    it('persists reported progress without converting it to a successful result or business completion', async () => {
        const f = fixture()
        const progress = {
            source: 'executor' as const,
            observedAt: '2026-10-06T01:00:00Z',
            phase: 'Testing',
            steps: { completed: 3, total: 5 }
        }
        f.start.mockResolvedValue({ status: 'running', progress, handle: { sessionId: 'session', runId: 'run' } })
        const started = await f.api.start(f.request)
        expect(started.progress).toEqual(progress)
        expect(started.status).toBe('running')
        expect(started.result).toBeUndefined()
        expect((await f.api.inspect(started.id)).progress).toEqual(progress)
    })

    it('records a verified preflight failure as terminal, without replaying the same request', async () => {
        const f = fixture()
        f.start.mockRejectedValue(new AgentInvocationNotStartedError('Coding tool missing'))
        const result = await f.api.start(f.request)
        expect(result.status).toBe('failed')
        expect(result.error).toBe('Coding tool missing')
        expect(await f.api.start(f.request)).toEqual(result)
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('never treats a saved launch receipt as a preflight failure', async () => {
        const f = fixture()
        f.start.mockImplementation(async (_request, context) => {
            await context.checkpoint({ status: 'running', handle: { sessionId: 'session', runId: 'run' } })
            throw new AgentInvocationNotStartedError('Too late to assert preflight')
        })
        await expect(f.api.start(f.request)).rejects.toThrow()
        expect([...f.store.rows.values()][0].invocation.status).toBe('unknown')
    })

    it('does not accept an impossible progress count from an adapter', async () => {
        const f = fixture()
        f.start.mockResolvedValue({
            status: 'running',
            progress: {
                source: 'executor',
                observedAt: '2026-10-06T01:00:00Z',
                steps: { completed: 6, total: 5 }
            }
        })
        await expect(f.api.start(f.request)).rejects.toThrow()
        expect([...f.store.rows.values()][0].invocation.progress).toBeUndefined()
        expect([...f.store.rows.values()][0].invocation.status).toBe('unknown')
    })

    it('rejects invalid delivery paths before reserving or starting a task', async () => {
        const f = fixture()
        await expect(
            f.api.start({
                ...f.request,
                input: { prompt: 'task', delivery: { mode: 'archive', paths: ['../secret'] } }
            })
        ).rejects.toThrow()
        expect(f.store.rows.size).toBe(0)
        expect(f.start).not.toHaveBeenCalled()
    })

    it('persists typed findings and an export failure without changing task success', async () => {
        const f = fixture()
        const result = {
            text: 'Tests passed; export failed',
            items: [
                { type: 'tests' as const, id: 'tests', title: 'Tests', summary: 'Passed', status: 'passed' as const }
            ],
            export: { mode: 'archive' as const, status: 'failed' as const, error: 'Collection failed' }
        }
        f.start.mockResolvedValue({ status: 'succeeded', result })
        const run = await f.api.start({
            ...f.request,
            input: { prompt: 'task', delivery: { mode: 'archive', paths: ['report.txt'] } }
        })
        expect(run.status).toBe('succeeded')
        expect(run.completedAt).toBe(run.updatedAt)
        expect((await f.api.inspect(run.id)).result).toEqual(result)
    })
    it('reserves before dispatch and replays a completed result without restarting', async () => {
        const f = fixture()
        f.start.mockImplementation(async (request) => {
            expect(f.store.rows.get(request.operationId)?.invocation.status).toBe('running')
            return { status: 'succeeded', result: { text: 'done' } }
        })
        const first = await f.api.start(f.request)
        expect(await f.api.start(f.request)).toEqual(first)
        expect(f.start).toHaveBeenCalledTimes(1)
        expect(f.access.authorize).toHaveBeenCalledTimes(2)
    })

    it('does not launch twice for concurrent calls', async () => {
        const f = fixture()
        const results = await Promise.all([f.api.start(f.request), f.api.start(f.request)])
        expect(new Set(results.map((value) => value.id)).size).toBe(1)
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('rejects reuse with a changed target revision or input', async () => {
        const f = fixture()
        await f.api.start(f.request)
        await expect(f.api.start({ ...f.request, target: { ...f.request.target, revision: '2' } })).rejects.toThrow()
        await expect(f.api.start({ ...f.request, input: { prompt: 'different' } })).rejects.toThrow()
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('persists receipt before an ambiguous error and never blindly restarts', async () => {
        const f = fixture()
        f.start.mockImplementation(async (_, context) => {
            await context.checkpoint({ status: 'running', handle: { sessionId: 'session', runId: 'run' } })
            throw new Error('connection lost')
        })
        await expect(f.api.start(f.request)).rejects.toThrow('connection lost')
        const run = await f.api.start(f.request)
        expect(run.status).toBe('unknown')
        expect(run.handle?.runId).toBe('run')
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('reuses the invocation identity on checkpoint resume', async () => {
        const f = fixture()
        f.start.mockRejectedValueOnce(new Error('checkpoint'))
        await expect(f.api.start(f.request)).rejects.toThrow('checkpoint')
        const invocationId = [...f.store.rows.keys()][0]
        expect((await f.api.start(f.request)).id).toBe(invocationId)
        expect(f.start).toHaveBeenCalledTimes(2)
    })

    it('does not turn session continuation into checkpoint replay', async () => {
        const f = fixture()
        f.strategy.capabilities.recovery = 'session'
        f.start.mockResolvedValue({ status: 'waiting', interaction: { id: 'approval', kind: 'approval', prompt: '?' } })
        await f.api.start(f.request)
        await f.api.start(f.request)
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('rejects access after revocation, including cached results', async () => {
        const f = fixture()
        const run = await f.api.start(f.request)
        f.access.authorize.mockRejectedValue(new Error('revoked'))
        await expect(f.api.start(f.request)).rejects.toThrow('revoked')
        await expect(f.api.inspect(run.id)).rejects.toThrow('revoked')
    })

    it('rejects guessed invocation ids from another actor or caller', async () => {
        const f = fixture()
        const run = await f.api.start(f.request)
        for (const override of [{ userId: 'other' }, { organizationId: 'other' }, { parentExecutionId: 'other' }]) {
            const api = f.runtime.scoped({ ...f.access, scope: { ...f.scope, ...override } })
            await expect(api.inspect(run.id)).rejects.toThrow()
        }
    })

    it('pins strategy provenance without silently falling back', async () => {
        const f = fixture()
        f.start.mockResolvedValue({ status: 'running', handle: { sessionId: 's', runId: 'r' } })
        f.registry.register('test', f.strategy, {
            kind: 'plugin',
            pluginName: 'driver',
            pluginVersion: '1',
            scopeKey: 'org'
        })
        const run = await f.api.start(f.request)
        f.registry.unregister('test', { kind: 'plugin', pluginName: 'driver', pluginVersion: '1', scopeKey: 'org' })
        await expect(f.api.inspect(run.id)).rejects.toThrow()
    })

    it.each(['removed', 'upgraded'] as const)(
        'reads settled receipts after the provider is %s without relaxing authorization or control pinning',
        async (change) => {
            const f = fixture()
            const source = { kind: 'plugin' as const, pluginName: 'driver', pluginVersion: '1', scopeKey: 'org' }
            f.registry.register('test', f.strategy, source)
            const run = await f.api.start(f.request)
            f.registry.unregister('test', source)
            if (change === 'upgraded') f.registry.register('test', f.strategy, { ...source, pluginVersion: '2' })
            const result = await f.api.inspect(run.id)
            expect(result.status).toBe('succeeded')
            expect(result.result.text).toBe('done')
            expect(f.strategy.inspect).not.toHaveBeenCalled()
            await expect(f.api.cancel(run.id)).rejects.toMatchObject({ code: 'ProviderChanged' })
            await expect(f.api.respond(run.id, 'historical', true)).rejects.toMatchObject({
                code: 'ProviderChanged'
            })
            expect(f.strategy.cancel).not.toHaveBeenCalled()
            expect(f.strategy.respond).not.toHaveBeenCalled()
            expect(f.start).toHaveBeenCalledTimes(1)
            f.access.authorize.mockRejectedValueOnce(new Error('Forbidden'))
            await expect(f.api.inspect(run.id)).rejects.toThrow('Forbidden')
        }
    )

    it('claims an interaction once and rejects stale answers', async () => {
        const f = fixture()
        f.start.mockResolvedValue({
            status: 'waiting',
            handle: { sessionId: 's', runId: 'r' },
            interaction: { id: 'approve', kind: 'approval', prompt: 'Proceed?' }
        })
        const run = await f.api.start(f.request)
        expect((await f.api.respond(run.id, 'approve', true)).status).toBe('running')
        await expect(f.api.respond(run.id, 'approve', true)).rejects.toThrow()
        expect(f.strategy.respond).toHaveBeenCalledTimes(1)
    })

    it('keeps cancellation pending until the provider confirms it', async () => {
        const f = fixture()
        f.start.mockResolvedValue({ status: 'running', handle: { sessionId: 's', runId: 'r' } })
        const run = await f.api.start(f.request)
        expect((await f.api.cancel(run.id)).status).toBe('cancelling')
    })

    it('preserves an unavailable runner observation and stop intent without relaunching it', async () => {
        const f = fixture()
        f.start.mockResolvedValue({ status: 'running', handle: { sessionId: 's', runId: 'r' } })
        f.strategy.cancel = jest.fn().mockResolvedValue({
            status: 'unknown',
            error: 'Runner is unavailable; do not replay this operation'
        })
        f.strategy.inspect = jest.fn().mockResolvedValue({ status: 'unknown' })
        const run = await f.api.start(f.request)
        const cancelled = await f.api.cancel(run.id)
        expect(cancelled).toMatchObject({
            status: 'unknown',
            error: 'Runner is unavailable; do not replay this operation',
            control: { intent: 'terminated' }
        })
        expect(cancelled.completedAt).toBeUndefined()
        expect((await f.api.inspect(run.id)).status).toBe('unknown')
        expect((await f.api.start(f.request)).id).toBe(run.id)
        expect(f.start).toHaveBeenCalledTimes(1)
        expect(f.strategy.cancel).toHaveBeenCalledTimes(1)
    })

    it('retains a checkpointed launch diagnostic instead of replacing it with a generic error', async () => {
        const f = fixture()
        f.start.mockImplementation(async (_request, context) => {
            await context.checkpoint({
                status: 'unknown',
                handle: { sessionId: 'session', runId: 'run' },
                error: 'Agent transport disconnected; outcome is unconfirmed'
            })
            throw new Error('Private transport exception')
        })
        await expect(f.api.start(f.request)).rejects.toThrow('Private transport exception')
        expect([...f.store.rows.values()][0].invocation).toMatchObject({
            status: 'unknown',
            error: 'Agent transport disconnected; outcome is unconfirmed'
        })
        expect(f.start).toHaveBeenCalledTimes(1)
    })
    it('does not let a start receipt overwrite a newer approval checkpoint', async () => {
        const f = fixture()
        f.start.mockImplementation(async (_, context) => {
            await context.checkpoint({
                status: 'waiting',
                handle: { sessionId: 's', runId: 'r' },
                interaction: { id: 'approve', kind: 'approval', prompt: 'Proceed?' }
            })
            return { status: 'running', handle: { sessionId: 's', runId: 'r' } }
        })
        expect((await f.api.start(f.request)).status).toBe('waiting')
    })

    it('preserves cancellation intent through a late running observation', async () => {
        const f = fixture()
        f.start.mockResolvedValue({ status: 'running', handle: { sessionId: 's', runId: 'r' } })
        const run = await f.api.start(f.request)
        await f.api.cancel(run.id)
        expect((await f.api.inspect(run.id)).status).toBe('cancelling')
    })
    it.each([false, true])(
        'reconciles a lost cancel response without replaying business start (idempotent=%s)',
        async (idempotent) => {
            const f = fixture()
            f.strategy.capabilities.idempotentCancellation = idempotent
            f.strategy.capabilities.completionEvidence = 1
            f.start.mockResolvedValue({ status: 'running', handle: { sessionId: 'session', runId: 'same-run' } })
            const cancel = jest
                .fn()
                .mockRejectedValueOnce(new Error('Response lost'))
                .mockImplementation(async (handle, context) => ({
                    status: 'cancelled',
                    controlEvidence: {
                        version: 1,
                        source: 'provider',
                        subject: { kind: 'invocation', id: context.invocationId },
                        scope: 'operation',
                        state: 'settled',
                        outcome: 'cancelled',
                        sessionId: handle.sessionId,
                        runId: handle.runId,
                        receiptKey: 'exit-1',
                        observedAt: new Date().toISOString()
                    }
                }))
            f.strategy.cancel = cancel
            const invocation = await f.api.start(f.request)
            await expect(f.api.cancel(invocation.id)).rejects.toThrow('Response lost')
            const other = new AgentInvocationRuntime(f.store, f.registry).scoped(f.access)
            const result = await other.inspect(invocation.id)
            expect(cancel).toHaveBeenCalledTimes(idempotent ? 2 : 1)
            expect(result.status).toBe(idempotent ? 'cancelled' : 'cancelling')
            expect(f.start).toHaveBeenCalledTimes(1)
        }
    )

    it('leases concurrent cancellation and uses a control signal independent of the stopped business signal', async () => {
        const f = fixture(),
            business = new AbortController()
        f.start.mockResolvedValue({ status: 'running', handle: { sessionId: 'session', runId: 'same-run' } })
        f.strategy.capabilities.idempotentCancellation = true
        let release!: () => void, started!: () => void
        const gate = new Promise<void>((done) => {
                release = done
            }),
            entered = new Promise<void>((done) => {
                started = done
            })
        const cancel = jest.fn(async (_handle, context) => {
            expect(context.signal.aborted).toBe(false)
            started()
            await gate
            return { status: 'cancelled' as const }
        })
        f.strategy.cancel = cancel
        const api = f.runtime.scoped({ ...f.access, signal: business.signal })
        const invocation = await api.start(f.request)
        business.abort()
        const first = api.cancel(invocation.id)
        await entered
        await new AgentInvocationRuntime(f.store, f.registry).scoped(f.access).cancel(invocation.id)
        release()
        await first
        expect(cancel).toHaveBeenCalledTimes(1)
    })
})
