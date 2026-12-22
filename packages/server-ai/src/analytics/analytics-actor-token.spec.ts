import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import { SecretTokenBindingType } from '@xpert-ai/contracts'
import {
    ActorTokenRuntimeCapability,
    ActorTokenRuntimeFactoryCapability,
    AnalyticsProviderRegistry,
    DefaultRuntimeCapabilityRegistry,
    RequestContext,
    SYSTEM_GLOBAL_SCOPE,
    type ActorTokenApi,
    type AnalyticsProviderContext,
    type AnalyticsQueryProvider
} from '@xpert-ai/plugin-sdk'
import { pluginCallerOwner, withPluginCaller } from '@xpert-ai/server-core'
import { withAnalyticsActorToken } from '../../../server/src/analytics/analytics-actor-token'
import { recordProviderOrigin } from '../../../server/src/plugin/provider-origin'
import { compatibilityCapabilities, ScopedViewRuntimeFactory } from '../shared/runtime/caller-capabilities'
import { hostCapabilityBindings } from '../runtime-bindings'

const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'viewer' }
const audience = 'analytics'
const view = { kind: 'plugin' as const, pluginName: 'dashboard', scopeKey: SYSTEM_GLOBAL_SCOPE }
const source = { ...view, pluginName: '@xpert-ai/plugin-analytics-data-xpert' }

async function fixture() {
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
    const resolve = jest.fn().mockResolvedValue({ options: { audience } })
    const registered = jest.fn(() => source)
    const module = await Test.createTestingModule({
        providers: [
            { provide: AnalyticsProviderRegistry, useValue: { getSource: registered, list: () => [provider] } },
            { provide: QueryBus, useValue: { execute: resolve } }
        ]
    }).compile()
    const getToken = jest.fn().mockResolvedValue({ token: 'test', audience, expiresAt: 'expires' })
    const createScopedApi = jest.fn(() => ({ getToken }))
    const root = new DefaultRuntimeCapabilityRegistry().register(ActorTokenRuntimeFactoryCapability, {
        createScopedApi
    })
    const bindings = hostCapabilityBindings()
    const registry = compatibilityCapabilities(root, bindings)
    const views = new ScopedViewRuntimeFactory(root, bindings)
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
    const query = <T>(run: () => Promise<T>, selected = provider) =>
        withAnalyticsActorToken(module.get(AnalyticsProviderRegistry), module.get(QueryBus), selected, context, run)
    const token = () => registry.require(ActorTokenRuntimeCapability)
    return {
        invoke,
        provider,
        registered,
        registry,
        query,
        token,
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
    afterEach(() => jest.restoreAllMocks())

    it('binds the current actor and execution without exposing the factory or extending the View lifetime', async () => {
        const f = await fixture()
        await f.invoke(async () => {
            expect(f.registry.has(ActorTokenRuntimeCapability)).toBe(false)
            const retained = await f.query(async () => {
                expect(f.registry.has(ActorTokenRuntimeFactoryCapability)).toBe(false)
                expect(f.views.create().capabilities.has(ActorTokenRuntimeCapability)).toBe(false)
                const token = f.token()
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
            f.query(async () => {
                const token = f.token()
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
        await expect(f.invoke(() => f.query(async () => f.token()))).rejects.toThrow()
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        f.registered.mockReturnValue({ ...source, pluginName: 'other' })
        await expect(f.invoke(() => f.query(async () => f.token()))).rejects.toThrow()
        expect(f.getToken).not.toHaveBeenCalled()
    })

    it('blocks nested provider reuse and rechecks cancellation and ownership before returning a token', async () => {
        const f = await fixture()
        const other = { ...f.provider, descriptor: { ...f.provider.descriptor, id: 'other' } }
        await f.invoke(() =>
            f.query(async () => {
                const api: ActorTokenApi = f.token()
                await f.query(async () => {
                    expect(f.registry.has(ActorTokenRuntimeCapability)).toBe(false)
                    await expect(api.getToken({ audience })).rejects.toThrow()
                }, other)
                f.getToken.mockImplementationOnce(async () => {
                    f.controller.abort()
                    return { token: 'unavailable' }
                })
                await expect(api.getToken({ audience })).rejects.toThrow()
            })
        )
        const next = await fixture()
        await next.invoke(() =>
            next.query(async () => {
                const api = next.token()
                next.origin.active.mockReturnValue(false)
                await expect(api.getToken({ audience })).rejects.toThrow()
            })
        )
        expect(next.getToken).not.toHaveBeenCalled()
    })
})
