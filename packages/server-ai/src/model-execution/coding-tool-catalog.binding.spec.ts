import { Test } from '@nestjs/testing'
import { VIEW_RUNTIME_FACTORY, type ViewRuntimeFactory } from '@xpert-ai/server-core'
import { RuntimeCapabilityModule } from '../shared/runtime/runtime-capability.module'
import { ForbiddenException } from '@nestjs/common'
import { CliModelProfilesCapability as key, DefaultRuntimeCapabilityRegistry } from '@xpert-ai/plugin-sdk'
import { pluginCallerOwner, withPluginCaller } from '@xpert-ai/server-core'
import { recordProviderOrigin } from '../../../server/src/plugin/provider-origin'
import { ScopedViewRuntimeFactory } from '../shared/runtime/caller-capabilities'
import { hostCapabilityBindings } from '../runtime-bindings'
import { CodingToolCatalogBinding } from './coding-tool-catalog.binding'
import { parseExecutionPolicy } from './execution-policy'

function fixture() {
    const source = { kind: 'plugin' as const, pluginName: 'catalog-reader', scopeKey: 'global' }
    const provider = {}
    let active = true
    recordProviderOrigin(provider, {
        name: source.pluginName,
        scopeKey: source.scopeKey,
        version: '1',
        active: () => active
    })
    const owner = pluginCallerOwner(provider, source)!
    const actor = { tenantId: 'first', organizationId: 'one', userId: 'operator' }
    const run = <T>(read: () => T, who = actor) =>
        withPluginCaller(source, who, read, undefined, owner, {
            key: 'sample',
            operation: 'view.data.read',
            features: [],
            isDraft: false,
            restricted: false,
            context: { ...who, hostType: 'agent', hostId: 'assistant', slots: [] }
        })
    const get = jest.fn(async (tenant: string) =>
        parseExecutionPolicy({
            tools: [{ id: tenant === 'first' ? 'codex' : 'aider', version: '0.174.0', executable: '/private/cli' }]
        })
    )
    const catalog = new CodingToolCatalogBinding()
    catalog.connect({ get })
    const bindings = hostCapabilityBindings(catalog)
    const root = new DefaultRuntimeCapabilityRegistry()
    const views = new ScopedViewRuntimeFactory(root, bindings)
    const injected = views.registry()
    const profiles = () => views.create().capabilities.require(key)
    return {
        run,
        views,
        actor,
        get,
        root,
        injected,
        profiles,
        revoke: () => {
            active = false
        }
    }
}

describe('profile capability in a View', () => {
    it('binds the catalog to its own application container and fails closed before policy registration', async () => {
        const module = await Test.createTestingModule({ imports: [RuntimeCapabilityModule] }).compile()
        try {
            await module.init()
            const factory = module.get<ViewRuntimeFactory>(VIEW_RUNTIME_FACTORY)
            const f = fixture()
            await f.run(async () => {
                expect(factory.create().capabilities.get(key)).toBeUndefined()
                module.get(CodingToolCatalogBinding).connect({ get: async () => parseExecutionPolicy({}) })
                const api = factory.create().capabilities.require(key)
                expect(() => api.get('codex')).toThrow(ForbiddenException)
                const result = await api.listCatalog!()
                expect(result).toHaveLength(7)
            })
        } finally {
            await module.close()
        }
    })

    it('resolves each tenant independently even without a root provider', async () => {
        const f = fixture()
        expect(() => f.profiles()).toThrow(ForbiddenException)
        const read = () => f.profiles().listCatalog!()
        const [a, b] = await Promise.all([f.run(read), f.run(read, { ...f.actor, tenantId: 'second' })])
        expect(a.map((t) => t.id)).toEqual(['codex'])
        expect(b.map((t) => t.id)).toEqual(['aider'])
        expect(f.root.get(key)).toBeUndefined()
    })
    it('ignores plugin-supplied lists and denies configuration on both paths', async () => {
        const f = fixture()
        const raw = { get: jest.fn(() => undefined), listCatalog: jest.fn(async () => []) }
        f.root.register(key, raw)
        await f.run(async () => {
            const api = f.profiles()
            expect(() => api.get('codex')).toThrow(ForbiddenException)
            expect(f.injected.get(key)).toBe(api)
            expect(f.views.create().capabilities.get(key.id + '.private')).toBeUndefined()
            expect(await api.listCatalog!()).toEqual([expect.objectContaining({ id: 'codex', profileKnown: false })])
        })
        expect(f.injected.get(key)).toBeDefined()
        expect(raw.get).toHaveBeenCalledWith('codex')
        expect(raw.listCatalog).not.toHaveBeenCalled()
    })
    it('denies nested, cross-identity and expired calls', async () => {
        const f = fixture()
        const api = await f.run(async () => {
            const borrowed = f.profiles()
            expect(() => f.run(f.profiles)).toThrow(ForbiddenException)
            await expect(f.run(() => borrowed.listCatalog!())).rejects.toThrow(ForbiddenException)
            for (const different of [{ tenantId: 'other' }, { organizationId: 'other' }, { userId: 'other' }]) {
                expect(() => f.run(f.profiles, { ...f.actor, ...different })).toThrow(ForbiddenException)
            }
            return borrowed
        })
        await expect(api.listCatalog!()).rejects.toThrow(ForbiddenException)
        expect(f.get).not.toHaveBeenCalled()
    })
    it('does not return data after revocation during an asynchronous policy read', async () => {
        const f = fixture()
        f.get.mockImplementationOnce(async () => {
            f.revoke()
            return parseExecutionPolicy({})
        })
        await expect(f.run(() => f.profiles().listCatalog!())).rejects.toThrow(ForbiddenException)
    })
    it('does not substitute defaults on policy errors', async () => {
        const f = fixture()
        f.get.mockRejectedValueOnce(new Error('policy_error'))
        await expect(f.run(() => f.profiles().listCatalog!())).rejects.toThrow('policy_error')
    })
})
