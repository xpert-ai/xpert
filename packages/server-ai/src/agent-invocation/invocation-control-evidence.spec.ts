jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { DiscoveryService, Reflector } from '@nestjs/core'
import { randomUUID } from 'node:crypto'
import { AgentInvocationRuntime } from './invocation-runtime'
import { MemoryInvocationStore } from './invocation-test-store'
import {
    AgentRuntimeRegistry,
    DefaultRuntimeCapabilityRegistry,
    IAgentRuntimeStrategy,
    AgentRuntimeContext,
    AgentRuntimeObservation,
    AgentInvocationRequest
} from '@xpert-ai/plugin-sdk'
import { ExecutionControlEvidence, ExecutionRuntimeTarget } from '@xpert-ai/contracts'
import { checkedControlObservation, invocationCanRelease } from './invocation-control-evidence'

function fixture(supported = true) {
    const store = new MemoryInvocationStore()
    const registry = new AgentRuntimeRegistry({} as DiscoveryService, new Reflector())
    const start = jest.fn(async () => ({
        status: 'running' as const,
        handle: { sessionId: 'session', runId: 'original' }
    }))
    const inspect = jest
        .fn<Promise<AgentRuntimeObservation>, [unknown, AgentRuntimeContext]>()
        .mockResolvedValue({ status: 'running' })
    const cancel = jest
        .fn<Promise<AgentRuntimeObservation>, [unknown, AgentRuntimeContext]>()
        .mockResolvedValue({ status: 'cancelled' })
    const strategy: IAgentRuntimeStrategy = {
        capabilities: {
            recovery: 'session',
            interactions: false,
            cancellation: true,
            background: true,
            ...(supported ? { completionEvidence: 1 } : {})
        },
        start,
        inspect,
        cancel
    }
    registry.register('test', strategy, { kind: 'builtin', scopeKey: 'builtin:global' })
    const runtime = new AgentInvocationRuntime(store, registry)
    const access = {
        scope: {
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'user',
            parentExecutionId: 'parent',
            callerAgentKey: 'main'
        },
        capabilities: new DefaultRuntimeCapabilityRegistry(),
        authorize: async () => undefined
    }
    const request: AgentInvocationRequest = {
        callId: 'once',
        target: { bindingId: 'binding', provider: 'test', revision: '1', reference: 'r', configuration: {} },
        input: { prompt: 'work' }
    }
    return { store, registry, runtime, access, request, strategy, start, inspect, cancel, api: runtime.scoped(access) }
}
function receipt(
    id: string,
    outcome: 'cancelled' | 'succeeded' | 'failed' = 'cancelled',
    target?: ExecutionRuntimeTarget
): ExecutionControlEvidence {
    return {
        version: 1,
        source: 'provider',
        subject: { kind: 'invocation', id },
        scope: 'operation',
        state: 'settled',
        outcome,
        sessionId: 'session',
        runId: 'original',
        ...(target ? { target } : {}),
        receiptKey: 'original-exited',
        observedAt: new Date().toISOString()
    }
}

async function savedOutcomeFixture(status: 'succeeded' | 'failed' | 'cancelled') {
    const f = fixture()
    f.strategy.capabilities.completionEvidence = 2
    f.strategy.capabilities.idempotentCancellation = true
    const started = await f.api.start(f.request)
    const saved: NonNullable<AgentRuntimeContext['settlement']> = {
        status,
        result: { text: 'saved result', export: { mode: 'none', status: 'not_requested' } },
        ...(status === 'failed' ? { error: 'saved failure' } : {})
    }
    f.inspect.mockResolvedValueOnce(saved)
    const pending = await f.api.inspect(started.id)
    expect(pending.reportedOutcome).toBe(status)
    expect(invocationCanRelease(pending)).toBe(false)
    f.inspect.mockReset()
    return { ...f, started, saved }
}

describe('Invocation completion evidence', () => {
    it.each(['succeeded', 'failed', 'cancelled'] as const)(
        'reconciles saved %s through the pinned inspector when cancellation is requested',
        async (status) => {
            const f = await savedOutcomeFixture(status)
            f.inspect.mockImplementation(async (handle, context) => {
                expect(handle).toEqual(f.started.handle)
                expect(context.settlement).toEqual(f.saved)
                expect(context.executionTarget).toEqual(f.started.executionTarget)
                return { ...f.saved, controlEvidence: receipt(f.started.id, status, context.executionTarget) }
            })
            const result = await f.api.cancel(f.started.id)
            expect(result).toMatchObject({ ...f.saved, control: { intent: 'terminated' } })
            expect(result.controlEvidence).toMatchObject({ outcome: status, target: f.started.executionTarget })
            expect(invocationCanRelease(result)).toBe(true)
            expect(f.inspect).toHaveBeenCalledTimes(1)
            expect(f.cancel).not.toHaveBeenCalled()
            expect(f.start).toHaveBeenCalledTimes(1)
        }
    )

    it.each(['succeeded', 'failed', 'cancelled'] as const)(
        'retains saved %s and cancellation intent until inspection supplies completion proof',
        async (status) => {
            const f = await savedOutcomeFixture(status)
            f.inspect.mockResolvedValue(f.saved)
            for (const action of [() => f.api.cancel(f.started.id), () => f.api.inspect(f.started.id)]) {
                const pending = await action()
                expect(pending).toMatchObject({
                    status: 'cancelling',
                    reportedOutcome: status,
                    result: f.saved.result,
                    control: { intent: 'terminated' }
                })
                expect(invocationCanRelease(pending)).toBe(false)
            }
            f.inspect.mockResolvedValue({
                ...f.saved,
                controlEvidence: receipt(f.started.id, status, f.started.executionTarget)
            })
            expect(invocationCanRelease(await f.api.inspect(f.started.id))).toBe(true)
            expect(f.cancel).not.toHaveBeenCalled()
            expect(f.start).toHaveBeenCalledTimes(1)
        }
    )

    it('still sends cancellation when no outcome has been saved', async () => {
        const f = fixture()
        f.strategy.capabilities.completionEvidence = 2
        f.strategy.capabilities.idempotentCancellation = true
        const started = await f.api.start(f.request)
        expect(started.reportedOutcome).toBeUndefined()
        expect((await f.api.cancel(started.id)).status).toBe('cancelling')
        expect(f.cancel).toHaveBeenCalledTimes(1)
        expect(f.inspect).not.toHaveBeenCalled()
    })

    it.each(['outcome', 'run', 'target'] as const)(
        'rejects mismatched %s proof while reconciling a saved result',
        async (kind) => {
            const f = await savedOutcomeFixture('succeeded')
            const target = f.started.executionTarget
            if (!target) throw new Error('Fixture execution target required')
            const proof = receipt(f.started.id, 'succeeded', target)
            if (proof.source !== 'provider') throw new Error('Fixture provider proof required')
            const controlEvidence: ExecutionControlEvidence = {
                ...proof,
                ...(kind === 'outcome' ? { outcome: 'cancelled' as const } : {}),
                ...(kind === 'run' ? { runId: 'replacement' } : {}),
                ...(kind === 'target' ? { target: { ...target, generation: randomUUID() } } : {})
            }
            f.inspect.mockResolvedValue({ ...f.saved, controlEvidence })
            await expect(f.api.cancel(f.started.id)).rejects.toMatchObject({ code: 'InvalidRequest' })
            const current = f.store.rows.get(f.started.id).invocation
            expect(current).toMatchObject({
                status: 'cancelling',
                reportedOutcome: 'succeeded',
                result: f.saved.result
            })
            expect(invocationCanRelease(current)).toBe(false)
            expect(f.cancel).not.toHaveBeenCalled()
        }
    )

    it('rejects settlement when the persisted execution target changes during inspection', async () => {
        const f = await savedOutcomeFixture('succeeded')
        const target = f.started.executionTarget
        if (!target) throw new Error('Fixture execution target required')
        f.inspect.mockImplementation(async () => {
            const current = f.store.rows.get(f.started.id).invocation
            current.executionTarget = { ...target, generation: randomUUID() }
            current.revision++
            return { ...f.saved, controlEvidence: receipt(f.started.id, 'succeeded', target) }
        })
        await expect(f.api.cancel(f.started.id)).rejects.toMatchObject({ code: 'CallConflict' })
        expect(invocationCanRelease(f.store.rows.get(f.started.id).invocation)).toBe(false)
        expect(f.cancel).not.toHaveBeenCalled()
    })

    it('does not accept a provider-supplied host termination intent', async () => {
        const f = fixture(),
            started = await f.api.start(f.request)
        const observation = {
            status: 'running' as const,
            runnerTermination: {
                reason: 'authorization_revoked' as const,
                requestedAt: new Date().toISOString()
            }
        }
        f.inspect.mockResolvedValueOnce(observation)
        expect((await f.api.inspect(started.id)).runnerTermination).toBeUndefined()
    })

    it('keeps a supervisor stop pending without bypassing ordinary read authorization', async () => {
        const f = fixture(),
            started = await f.api.start(f.request)
        const current = f.store.rows.get(started.id).invocation
        current.runnerTermination = { reason: 'authorization_revoked', requestedAt: new Date().toISOString() }
        current.status = 'cancelling'
        expect((await f.api.inspect(started.id)).status).toBe('cancelling')
        expect(f.inspect).not.toHaveBeenCalled()
        const denied = f.runtime.scoped({
            ...f.access,
            authorize: async () => {
                throw new Error('access revoked')
            }
        })
        await expect(denied.inspect(started.id)).rejects.toThrow()
    })

    it('does not let an in-flight provider result overwrite a newer supervisor stop', async () => {
        const f = fixture(),
            started = await f.api.start(f.request)
        f.inspect.mockImplementationOnce(async () => {
            const current = f.store.rows.get(started.id).invocation
            current.runnerTermination = { reason: 'authorization_revoked', requestedAt: new Date().toISOString() }
            current.status = 'cancelling'
            current.revision++
            return { status: 'succeeded', result: { text: 'late result' } }
        })
        const result = await f.api.inspect(started.id)
        expect(result.status).toBe('cancelling')
        expect(result.result).toBeUndefined()
        expect(result.runnerTermination.reason).toBe('authorization_revoked')
    })

    it('does not accept v2 provider evidence when both generation targets are absent', async () => {
        const f = fixture(),
            started = await f.api.start(f.request)
        const invocation = {
            ...started,
            status: 'cancelled' as const,
            completionEvidence: 2 as const,
            executionTarget: undefined,
            controlEvidence: receipt(started.id)
        }
        expect(invocationCanRelease(invocation)).toBe(false)
        expect(() =>
            checkedControlObservation(
                invocation,
                { status: 'cancelled', controlEvidence: invocation.controlEvidence },
                f.strategy,
                true
            )
        ).toThrow()
    })

    it('waits after acceptance, then reconciles an actual exit across replicas without relaunching', async () => {
        const f = fixture()
        const started = await f.api.start(f.request)
        expect((await f.api.cancel(started.id)).status).toBe('cancelling')
        const other = new AgentInvocationRuntime(f.store, f.registry).scoped(f.access)
        f.inspect.mockResolvedValue({ status: 'cancelled' })
        expect(invocationCanRelease(await other.inspect(started.id))).toBe(false)
        f.inspect.mockResolvedValue({ status: 'cancelled', controlEvidence: receipt(started.id) })
        const results = await Promise.all([
            other.inspect(started.id),
            f.api.inspect(started.id),
            f.api.start(f.request)
        ])
        expect(invocationCanRelease(await other.inspect(started.id))).toBe(true)
        expect(results.every((item) => item.id === started.id)).toBe(true)
        expect(f.start).toHaveBeenCalledTimes(1)
        expect(f.cancel).toHaveBeenCalledTimes(1)
    })

    it('does not grant legacy providers completion support from a cancelled string', async () => {
        const f = fixture(false),
            started = await f.api.start(f.request)
        expect(await f.api.cancel(started.id)).toMatchObject({
            status: 'cancelling',
            controlEvidence: { source: 'unavailable', reason: 'unsupported' }
        })
        f.inspect.mockResolvedValue({ status: 'cancelled', controlEvidence: receipt(started.id) })
        await expect(f.api.inspect(started.id)).rejects.toMatchObject({ code: 'InvalidRequest' })
        expect(invocationCanRelease(f.store.rows.get(started.id).invocation)).toBe(false)
    })

    it.each(['invocation', 'run', 'session', 'outcome', 'host'] as const)(
        'rejects mismatched or forged %s evidence',
        async (kind) => {
            const f = fixture(),
                started = await f.api.start(f.request)
            await f.api.cancel(started.id)
            const proof = receipt(started.id)
            if (proof.source !== 'provider') throw Error('Fixture type')
            const controlEvidence: ExecutionControlEvidence =
                kind === 'host'
                    ? {
                          version: 1,
                          source: 'host_admission',
                          subject: proof.subject,
                          scope: 'operation',
                          state: 'settled',
                          outcome: 'cancelled',
                          reason: 'not_started',
                          observedAt: proof.observedAt
                      }
                    : {
                          ...proof,
                          ...(kind === 'invocation' ? { subject: { kind: 'invocation', id: 'other' } } : {}),
                          ...(kind === 'run' ? { runId: 'other' } : {}),
                          ...(kind === 'session' ? { sessionId: 'other' } : {}),
                          ...(kind === 'outcome' ? { outcome: 'succeeded' } : {})
                      }
            f.inspect.mockResolvedValue({ status: 'cancelled', controlEvidence })
            await expect(f.api.inspect(started.id)).rejects.toMatchObject({ code: 'InvalidRequest' })
            expect(invocationCanRelease(f.store.rows.get(started.id).invocation)).toBe(false)
        }
    )

    it('does not let a later observation replace the pinned operation before supplying proof', async () => {
        const f = fixture(),
            started = await f.api.start(f.request)
        await f.api.cancel(started.id)
        f.inspect.mockResolvedValue({ status: 'running', handle: { sessionId: 'session', runId: 'another-turn' } })
        await expect(f.api.inspect(started.id)).rejects.toMatchObject({ code: 'InvalidRequest' })
        expect(f.store.rows.get(started.id).invocation.handle.runId).toBe('original')
    })

    it('keeps the original outcome while waiting for its completion evidence after cancellation', async () => {
        const f = fixture(),
            started = await f.api.start(f.request)
        await f.api.cancel(started.id)
        f.inspect.mockResolvedValue({ status: 'succeeded', result: { text: 'saved once' } })
        expect(await f.api.inspect(started.id)).toMatchObject({ status: 'cancelling', result: { text: 'saved once' } })
        f.inspect.mockResolvedValue({
            status: 'succeeded',
            result: { text: 'saved once' },
            controlEvidence: receipt(started.id, 'succeeded')
        })
        expect(await f.api.inspect(started.id)).toMatchObject({ status: 'succeeded', result: { text: 'saved once' } })
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('reconciles legacy terminal cancellation without allowing start to replay it', async () => {
        const f = fixture(),
            started = await f.api.start(f.request)
        const old = f.store.rows.get(started.id).invocation
        old.status = 'cancelled'
        expect(invocationCanRelease(old)).toBe(false)
        await f.api.start(f.request)
        f.inspect.mockResolvedValue({ status: 'cancelled' })
        expect((await f.api.inspect(started.id)).status).toBe('cancelling')
        f.inspect.mockResolvedValue({ status: 'cancelled', controlEvidence: receipt(started.id) })
        expect(invocationCanRelease(await f.api.inspect(started.id))).toBe(true)
        expect(f.start).toHaveBeenCalledTimes(1)
    })
    it('does not fabricate unstarted proof when a queued cancellation loses the launch CAS', async () => {
        const f = fixture(),
            started = await f.api.start(f.request)
        // Reconstruct a reserved row; the competing launch wins exactly before cancellation's CAS.
        const reserved = f.store.rows.get(started.id).invocation
        reserved.status = 'queued'
        reserved.handle = undefined
        const replace = f.store.replace.bind(f.store)
        jest.spyOn(f.store, 'replace').mockImplementationOnce(async (record, revision) => {
            expect(record.invocation.controlEvidence).toMatchObject({ source: 'host_admission' })
            const row = f.store.rows.get(started.id).invocation
            row.status = 'running'
            row.handle = { sessionId: 'session', runId: 'original' }
            row.revision++
            return replace(record, revision)
        })
        const result = await f.api.cancel(started.id)
        expect(result.status).toBe('cancelling')
        expect(result.controlEvidence?.source).not.toBe('host_admission')
        expect(f.cancel).toHaveBeenCalledTimes(1)
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it.each([1, 2] as const)('confirms v%s unclaimed cancellation without invoking the provider', async (version) => {
        const f = fixture(),
            started = await f.api.start(f.request)
        const reserved = f.store.rows.get(started.id).invocation
        reserved.status = 'queued'
        reserved.handle = undefined
        reserved.completionEvidence = version
        reserved.executionTarget = undefined
        expect(await f.api.cancel(started.id)).toMatchObject({
            status: 'cancelled',
            controlEvidence: { source: 'host_admission' }
        })
        expect(f.cancel).not.toHaveBeenCalled()
        await f.api.start(f.request)
        expect(f.start).toHaveBeenCalledTimes(1)
    })
})
