jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { DiscoveryService, Reflector } from '@nestjs/core'
import {
    AgentRuntimeRegistry,
    DefaultRuntimeCapabilityRegistry,
    type IAgentRuntimeStrategy,
    type AgentRuntimeObservation,
    type AgentRuntimeCapabilities
} from '@xpert-ai/plugin-sdk'
import { AgentInvocationRuntime } from './invocation-runtime'
import { MemoryInvocationStore } from './invocation-test-store'

async function fixture(capabilities: Partial<AgentRuntimeCapabilities> = {}) {
    const store = new MemoryInvocationStore()
    const registry = new AgentRuntimeRegistry({} as DiscoveryService, new Reflector())
    const start = jest.fn().mockRejectedValue(new Error('admission failed'))
    const inspect = jest.fn().mockResolvedValue({ status: 'running' })
    const strategy: IAgentRuntimeStrategy = {
        capabilities: {
            recovery: 'session',
            background: true,
            cancellation: true,
            interactions: false,
            completionEvidence: 1,
            ...capabilities
        },
        start,
        inspect
    }
    registry.register('test', strategy, { kind: 'builtin', scopeKey: 'builtin:global' })
    const access = {
        scope: {
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'user',
            parentExecutionId: 'parent',
            callerAgentKey: 'main'
        },
        capabilities: new DefaultRuntimeCapabilityRegistry(),
        authorize: jest.fn().mockResolvedValue(undefined)
    }
    const runtime = new AgentInvocationRuntime(store, registry),
        api = runtime.scoped(access)
    const request = {
        callId: 'original',
        input: { prompt: 'private business input' },
        target: {
            bindingId: 'binding',
            provider: 'test',
            revision: '1',
            reference: 'profile',
            configuration: {}
        }
    }
    await expect(api.start(request)).rejects.toThrow('admission failed')
    const record = [...store.rows.values()][0],
        id = record.invocation.id
    const proof = (outcome: 'failed' | 'cancelled' = 'failed'): AgentRuntimeObservation => ({
        status: outcome,
        error: 'Launch rejected',
        handle: { sessionId: 'admission', runId: id },
        controlEvidence: {
            version: 1,
            source: 'provider',
            subject: { kind: 'invocation', id },
            scope: 'operation',
            state: 'settled',
            outcome,
            sessionId: 'admission',
            runId: id,
            receiptKey: 'rejected',
            observedAt: new Date().toISOString()
        }
    })
    return { store, registry, strategy, access, api, request, record, id, proof, start, inspect }
}

describe('passive admission recovery without a startup handle', () => {
    it.each(['succeeded', 'failed', 'cancelled'] as const)(
        'does not replace an already reported %s outcome with admission rejection',
        async (outcome) => {
            const f = await fixture({ completionEvidence: 2 })
            f.record.invocation.reportedOutcome = outcome
            f.record.invocation.result = { text: 'original provider result' }
            const observe = jest.fn().mockResolvedValue({
                ...f.proof(),
                controlEvidence: {
                    ...f.proof().controlEvidence!,
                    target: f.record.invocation.executionTarget
                }
            })
            f.strategy.inspectUnstarted = observe
            expect(await f.api.inspect(f.id)).toMatchObject({
                status: 'unknown',
                reportedOutcome: outcome,
                result: { text: 'original provider result' }
            })
            expect(observe).not.toHaveBeenCalled()
        }
    )

    it('isolates inspection scope from the host scope used to read a competing revision', async () => {
        const f = await fixture()
        f.strategy.inspectUnstarted = async (request, context) => {
            Reflect.set(context.scope, 'userId', 'provider-mutation')
            Reflect.set(request.target.configuration, 'changed', true)
            const current = f.store.rows.get(f.id)!
            current.invocation.revision++
            current.invocation.status = 'running'
            current.invocation.startPendingUntil = new Date(Date.now() + 60_000).toISOString()
            return f.proof()
        }
        expect(await f.api.inspect(f.id)).toMatchObject({
            status: 'running',
            scope: f.access.scope,
            request: f.request
        })
        expect(f.record.invocation.request.target.configuration).toEqual({})
    })

    it('leaves host-owned work with its original host and skips response delivery', async () => {
        const f = await fixture({ hostAffinity: 1 }),
            observe = jest.fn().mockResolvedValue(f.proof())
        f.strategy.inspectUnstarted = observe
        const other = new AgentInvocationRuntime(f.store, f.registry).scoped(f.access)
        expect((await other.inspect(f.id)).status).toBe('unknown')
        await f.api.respond(f.id, 'interaction', { approved: true })
        expect(observe).not.toHaveBeenCalled()
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('requires the original attempt target for version 2 completion proof', async () => {
        const f = await fixture({ completionEvidence: 2 })
        f.strategy.inspectUnstarted = jest.fn().mockResolvedValue(f.proof())
        await expect(f.api.inspect(f.id)).rejects.toMatchObject({ code: 'InvalidRequest' })
        f.strategy.inspectUnstarted = jest.fn().mockResolvedValue({
            ...f.proof(),
            controlEvidence: {
                ...f.proof().controlEvidence!,
                target: f.record.invocation.executionTarget
            }
        })
        expect(await f.api.inspect(f.id)).toMatchObject({
            status: 'failed',
            reportedOutcome: 'failed',
            completedAt: expect.any(String)
        })
    })

    it('preserves state after an inspection error and never falls back to start', async () => {
        const f = await fixture()
        f.strategy.inspectUnstarted = jest.fn().mockRejectedValue(new Error('provider unavailable'))
        await expect(f.api.inspect(f.id)).rejects.toThrow('provider unavailable')
        expect(f.store.rows.get(f.id)?.invocation.status).toBe('unknown')
        expect(f.start).toHaveBeenCalledTimes(1)
    })
    it('keeps unknown when the pinned provider has no proof', async () => {
        const f = await fixture()
        expect((await f.api.inspect(f.id)).status).toBe('unknown')
        f.strategy.inspectUnstarted = jest.fn().mockResolvedValue(undefined)
        expect((await f.api.inspect(f.id)).status).toBe('unknown')
        f.strategy.inspectUnstarted = jest.fn().mockResolvedValue({ status: 'unknown' })
        expect((await f.api.inspect(f.id)).status).toBe('unknown')
        expect(f.start).toHaveBeenCalledTimes(1)
        expect(f.inspect).not.toHaveBeenCalled()
    })

    it('persists evidence through the original CAS and exposes no launch capabilities or business input', async () => {
        const f = await fixture(),
            observe = jest.fn().mockResolvedValue(f.proof())
        f.strategy.inspectUnstarted = observe
        const result = await f.api.inspect(f.id)
        expect(result).toMatchObject({
            id: f.id,
            status: 'failed',
            request: f.request,
            controlEvidence: { state: 'settled', outcome: 'failed' }
        })
        expect(result.revision).toBe(f.record.invocation.revision + 1)
        const [request, context] = observe.mock.calls[0]
        expect(request).toEqual({ target: f.request.target, operationId: f.id, cancellationRequested: false })
        expect(Object.keys(context.capabilities)).toEqual(['has'])
        expect(context.checkpoint).toBeUndefined()
        expect((await f.api.inspect(f.id)).status).toBe('failed')
        expect(observe).toHaveBeenCalledTimes(1)
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it('settles cancellation only with proof tied to the same invocation', async () => {
        const f = await fixture(),
            observe = jest.fn().mockResolvedValue(f.proof('cancelled'))
        f.strategy.inspectUnstarted = observe
        expect(await f.api.cancel(f.id)).toMatchObject({
            status: 'cancelled',
            control: { intent: 'terminated' },
            controlEvidence: { outcome: 'cancelled', subject: { id: f.id } }
        })
        expect(observe.mock.calls[0][0].cancellationRequested).toBe(true)
        expect(f.start).toHaveBeenCalledTimes(1)
    })

    it.each(['unknown', 'running', 'cancelling'] as const)(
        'does not inspect %s with a live startup lease',
        async (status) => {
            const f = await fixture(),
                observe = jest.fn().mockResolvedValue(f.proof())
            f.strategy.inspectUnstarted = observe
            f.record.invocation.status = status
            f.record.invocation.startPendingUntil = new Date(Date.now() + 60_000).toISOString()
            await f.api.inspect(f.id)
            expect(observe).not.toHaveBeenCalled()
        }
    )

    it.each(['invalid', ''])('does not interpret an invalid startup lease as expired: %j', async (lease) => {
        const f = await fixture(),
            observe = jest.fn().mockResolvedValue(f.proof())
        f.strategy.inspectUnstarted = observe
        f.record.invocation.startPendingUntil = lease
        expect((await f.api.inspect(f.id)).status).toBe('unknown')
        expect(observe).not.toHaveBeenCalled()
    })

    it('uses ordinary observation when a handle already exists', async () => {
        const f = await fixture(),
            observe = jest.fn().mockResolvedValue(f.proof())
        f.strategy.inspectUnstarted = observe
        f.record.invocation.handle = { sessionId: 'session', runId: 'process' }
        await f.api.inspect(f.id)
        expect(f.inspect).toHaveBeenCalledTimes(1)
        expect(observe).not.toHaveBeenCalled()
    })

    it.each(['handle', 'lease'] as const)('discards proof after a concurrent %s update', async (change) => {
        const f = await fixture()
        f.strategy.inspectUnstarted = async () => {
            const current = f.store.rows.get(f.id)!
            current.invocation.revision++
            current.invocation.status = 'running'
            if (change === 'handle') current.invocation.handle = { sessionId: 'actual', runId: 'actual' }
            else current.invocation.startPendingUntil = new Date(Date.now() + 60_000).toISOString()
            return f.proof()
        }
        const result = await f.api.inspect(f.id)
        expect(result.status).toBe('running')
        expect(result.controlEvidence).toBeUndefined()
        if (change === 'handle') expect(result.handle?.sessionId).toBe('actual')
    })

    it('does not accept missing proof, foreign proof or success from admission inspection', async () => {
        const f = await fixture()
        for (const observation of [
            { status: 'failed' as const },
            {
                ...f.proof(),
                controlEvidence: {
                    ...f.proof().controlEvidence!,
                    subject: { kind: 'invocation' as const, id: 'foreign' }
                }
            },
            { ...f.proof(), status: 'succeeded' as const }
        ]) {
            f.strategy.inspectUnstarted = jest.fn().mockResolvedValue(observation)
            await expect(f.api.inspect(f.id)).rejects.toThrow()
            expect(f.store.rows.get(f.id)?.invocation.status).toBe('unknown')
        }
    })

    it('authorizes the original target and requires the original provider version', async () => {
        const f = await fixture(),
            observe = jest.fn().mockResolvedValue(f.proof())
        f.strategy.inspectUnstarted = observe
        f.access.authorize.mockRejectedValueOnce(new Error('target changed or permission denied'))
        await expect(f.api.inspect(f.id)).rejects.toThrow()
        f.record.providerSource = {
            kind: 'plugin',
            scopeKey: 'system:global',
            pluginName: 'missing',
            pluginVersion: 'old'
        }
        await expect(f.api.inspect(f.id)).rejects.toThrow()
        expect(observe).not.toHaveBeenCalled()
    })
})
