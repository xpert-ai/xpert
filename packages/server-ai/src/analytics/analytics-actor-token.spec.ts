import { Test, type TestingModule } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import { SecretTokenBindingType } from '@xpert-ai/contracts'
import {
    ActorTokenRuntimeCapability,
    AnalyticsProviderRegistry,
    XPERT_RUNTIME_CAPABILITIES_TOKEN,
    type RuntimeCapabilityReader,
    RequestContext,
    SYSTEM_GLOBAL_SCOPE,
    type ActorTokenApi,
    type AnalyticsProviderContext,
    type AnalyticsQueryProvider
} from '@xpert-ai/plugin-sdk'
import {
    ActorTokenRuntimeModule,
    ActorTokenRuntimeService,
    pluginCallerOwner,
    withPluginCaller,
    VIEW_RUNTIME_FACTORY,
    type ViewRuntimeFactory
} from '@xpert-ai/server-core'
import { withAnalyticsActorToken } from '../../../server/src/analytics/analytics-actor-token'
import { recordProviderOrigin } from '../../../server/src/plugin/provider-origin'
import { RuntimeCapabilityModule } from '../shared/runtime/runtime-capability.module'

const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'viewer' }
const audience = 'analytics'
const view = { kind: 'plugin' as const, pluginName: 'dashboard', scopeKey: SYSTEM_GLOBAL_SCOPE }
const source = { ...view, pluginName: '@xpert-ai/plugin-analytics-data-xpert' }

const modules: TestingModule[] = []

async function fixture(discover = true) {
    const origin = { version: '1', scopeKey: source.scopeKey, active: jest.fn(() => true) }
    const dashboard = {}
    recordProviderOrigin(dashboard, { ...origin, name: view.pluginName })
    const owner = pluginCallerOwner(dashboard, view)
    const invoke = <T>(run: () => T) => withPluginCaller(view, actor, run, undefined, owner)
    const provider: AnalyticsQueryProvider = {
        descriptor: { id: 'data-xpert.ontology', name: 'Data', sourceKinds: ['definition'], operations: [] },
        execute: jest.fn()
    }
    recordProviderOrigin(provider, { ...origin, name: source.pluginName })
    const resolve = jest.fn().mockResolvedValue({ options: { baseUrl: 'https://example.test', audience } })
    const registered = jest.fn(() => source)
    const module = await Test.createTestingModule({
        imports: [RuntimeCapabilityModule, ActorTokenRuntimeModule],
        providers: [
            { provide: AnalyticsProviderRegistry, useValue: { getSource: registered, list: () => [provider] } },
            { provide: QueryBus, useValue: { execute: resolve } }
        ]
    }).compile()
    const getToken = jest.fn().mockResolvedValue({ token: 'test', audience, expiresAt: 'expires' })
    modules.push(module)
    const createScopedApi = jest
        .spyOn(module.get(ActorTokenRuntimeService), 'createScopedApi')
        .mockReturnValue({ getToken })
    if (discover) await module.init()
    const registry = module.get<RuntimeCapabilityReader>(XPERT_RUNTIME_CAPABILITIES_TOKEN)
    const views = module.get<ViewRuntimeFactory>(VIEW_RUNTIME_FACTORY)
    const controller = new AbortController()
    const context: AnalyticsProviderContext = {
        actor,
        options: { integrationId: 'connection' },
        source: { kind: 'definition', definitionId: 'data', versionId: '1' },
        signal: controller.signal,
        maxRows: 100,
        executionId: 'query-1',
        deadlineAt: Date.now() + 30000,
        timeoutMs: 30000,
        ancestry: []
    }
    const revalidate = jest.fn(async () => undefined)
    const query = <T>(run: (api: ActorTokenApi) => Promise<T>, selected = provider) =>
        withAnalyticsActorToken(
            module.get(AnalyticsProviderRegistry),
            module.get(ActorTokenRuntimeService),
            selected,
            context,
            {
                integrationId: context.options.integrationId,
                executionId: context.executionId,
                queries: module.get(QueryBus),
                revalidate
            },
            (api) => {
                if (!api) throw new Error('Expected scoped token API')
                return run(api)
            }
        )
    const nested = (other: AnalyticsQueryProvider, run: (api?: ActorTokenApi) => Promise<void>) =>
        withAnalyticsActorToken(
            module.get(AnalyticsProviderRegistry),
            module.get(ActorTokenRuntimeService),
            other,
            context,
            { integrationId: context.options.integrationId, queries: module.get(QueryBus), revalidate },
            run
        )
    return {
        invoke,
        provider,
        registered,
        registry,
        query,
        nested,
        context,
        revalidate,
        views,
        controller,
        origin,
        resolve,
        getToken,
        createScopedApi
    }
}

describe('analytics actor delegation in a View', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
    })
    afterEach(async () => {
        jest.restoreAllMocks()
        await Promise.all(modules.splice(0).map((module) => module.close()))
    })

    it('binds the authorized analytics issuer before factory discovery', async () => {
        const f = await fixture(false)
        expect(f.registry.has('platform.actor-token.factory')).toBe(false)
        await f.invoke(() => f.query((api) => api.getToken({ audience })))
        expect(f.createScopedApi).toHaveBeenCalledWith({ ...actor, executionId: 'query-1' })
        expect(f.getToken).toHaveBeenCalledTimes(1)
    })

    it('binds the current actor and execution without exposing the factory or extending the View lifetime', async () => {
        const f = await fixture()
        await f.invoke(async () => {
            expect(f.registry.has(ActorTokenRuntimeCapability)).toBe(false)
            const retained = await f.query(async (api) => {
                expect(f.registry.has('platform.actor-token.factory')).toBe(false)
                expect(f.registry.has(ActorTokenRuntimeCapability)).toBe(false)
                expect(f.views.create().capabilities.has(ActorTokenRuntimeCapability)).toBe(false)
                const token = api
                await expect(token.getToken({ audience })).resolves.toMatchObject({ audience })
                await f.invoke(async () => expect(token.getToken({ audience })).rejects.toThrow())
                return token
            })
            expect(f.registry.has(ActorTokenRuntimeCapability)).toBe(false)
            await expect(retained.getToken({ audience })).rejects.toThrow()
        })
        expect(f.resolve).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'connection',
                provider: 'analytics-data-xpert',
                scope: { tenantId: 'tenant', organizationId: 'org' }
            })
        )
        expect(f.createScopedApi).toHaveBeenCalledWith({ ...actor, executionId: 'query-1' })
        expect(f.getToken).toHaveBeenCalledTimes(1)
        expect(f.getToken).toHaveBeenCalledWith({ audience })
    })

    it('rejects other audiences, extra delegation and lifetime overrides and revoked integrations', async () => {
        const f = await fixture()
        await f.invoke(() =>
            f.query(async (api) => {
                const token = api
                for (const input of [
                    { audience: 'other' },
                    { audience, ttlSeconds: 90 },
                    { audience, act: { sub: 'other' } }
                ])
                    await expect(token.getToken(input)).rejects.toThrow()
                f.resolve.mockResolvedValue(null)
                await expect(token.getToken({ audience })).rejects.toThrow()
            })
        )
        expect(f.getToken).not.toHaveBeenCalled()
    })

    it('rejects a public principal or an untrusted registration', async () => {
        const f = await fixture()
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            id: 'viewer',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC
        })
        await expect(f.invoke(() => f.query(async (api) => api))).rejects.toThrow()
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        f.registered.mockReturnValueOnce({ ...source, scopeKey: 'tenant:other:global' })
        await expect(f.query(async (api) => api)).rejects.toThrow()
        f.registered.mockReturnValue({ ...source, pluginName: 'other' })
        await expect(f.invoke(() => f.query(async (api) => api))).rejects.toThrow()
        expect(f.getToken).not.toHaveBeenCalled()
    })

    it('blocks nested provider reuse and rechecks cancellation and ownership before returning a token', async () => {
        const f = await fixture()
        const other = { ...f.provider, descriptor: { ...f.provider.descriptor, id: 'other' } }
        await f.invoke(() =>
            f.query(async (api) => {
                await f.nested(other, async (inner) => {
                    expect(inner).toBeUndefined()
                    expect(f.registry.has(ActorTokenRuntimeCapability)).toBe(false)
                    await expect(api.getToken({ audience })).rejects.toThrow()
                })
                f.getToken.mockImplementationOnce(async () => {
                    f.controller.abort()
                    return { token: 'unavailable' }
                })
                await expect(api.getToken({ audience })).rejects.toThrow()
            })
        )
        const next = await fixture()
        await next.invoke(() =>
            next.query(async (api) => {
                next.origin.active.mockReturnValue(false)
                await expect(api.getToken({ audience })).rejects.toThrow()
            })
        )
        expect(next.getToken).not.toHaveBeenCalled()
    })

    it('supports ordinary calls without granting global access or reuse in a subsequent callback', async () => {
        const f = await fixture()
        const previous = await f.query(async (api) => {
            expect(f.registry.has(ActorTokenRuntimeCapability)).toBe(false)
            await api.getToken({ audience })
            return api
        })
        await expect(previous.getToken({ audience })).rejects.toThrow()
        await f.query(async (api) => {
            await expect(previous.getToken({ audience })).rejects.toThrow()
            await f.invoke(() => expect(api.getToken({ audience })).rejects.toThrow())
        })
        expect(f.getToken).toHaveBeenCalledTimes(1)
    })

    it('rejects connection changes, access loss and actor switches before minting', async () => {
        const f = await fixture()
        await f.query(async (api) => {
            f.resolve.mockResolvedValueOnce({ options: { audience, baseUrl: 'https://other.test' } })
            await expect(api.getToken({ audience })).rejects.toThrow()
            f.revalidate.mockRejectedValueOnce(new Error('revoked'))
            await expect(api.getToken({ audience })).rejects.toThrow()
            jest.spyOn(RequestContext, 'currentTenantId').mockReturnValueOnce('different')
            await expect(api.getToken({ audience })).rejects.toThrow()
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValueOnce('different')
            await expect(api.getToken({ audience })).rejects.toThrow()
            jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('different')
            await expect(api.getToken({ audience })).rejects.toThrow()
        })
        expect(f.getToken).not.toHaveBeenCalled()
    })

    it('withholds a pending token after revocation or completion of the callback', async () => {
        const f = await fixture()
        f.getToken.mockImplementationOnce(async () => {
            f.resolve.mockResolvedValue(null)
            return { token: 'withheld' }
        })
        await expect(f.query((api) => api.getToken({ audience }))).rejects.toThrow()
        expect(f.getToken).toHaveBeenCalledTimes(1)

        // A pending promise keeps its async context even after the provider has returned.
        const late = await fixture()
        let release: () => void
        const issued = new Promise<void>((resolve) => {
            release = resolve
        })
        let started: () => void
        const issuing = new Promise<void>((resolve) => {
            started = resolve
        })
        late.getToken.mockImplementationOnce(async () => {
            started()
            await issued
            return { token: 'late', audience }
        })
        const { pending } = await late.query(async (api) => {
            const pending = api.getToken({ audience })
            await issuing
            return { pending }
        })
        release()
        await expect(pending).rejects.toThrow()
    })

    it('refuses an expired deadline and invalidates a callback that throws', async () => {
        const f = await fixture()
        let retained: ActorTokenApi | undefined
        await expect(
            f.query(async (api) => {
                retained = api
                throw Error('failed')
            })
        ).rejects.toThrow('failed')
        if (!retained) throw new Error('Expected the callback to receive the token API')
        await expect(retained.getToken({ audience })).rejects.toThrow()
        f.context.deadlineAt = Date.now() - 1
        await expect(f.query((api) => api.getToken({ audience }))).rejects.toThrow()
        expect(f.getToken).not.toHaveBeenCalled()
    })
    it('withholds a response for an unexpected or broader audience', async () => {
        const f = await fixture()
        f.getToken.mockResolvedValueOnce({ token: 'withheld', audience: [audience, 'other'] })
        await expect(f.query((api) => api.getToken({ audience }))).rejects.toThrow()
        expect(f.getToken).toHaveBeenCalledTimes(1)
    })
})
