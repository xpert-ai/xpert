import {
    DefaultRuntimeCapabilityRegistry,
    createRuntimeCapability,
    WorkspaceFilesRuntimeCapability,
    type WorkspaceFilesApi
} from '@xpert-ai/plugin-sdk'
import { pluginCallerOwner, ViewOperations, withPluginCaller } from '@xpert-ai/server-core'
import { recordProviderOrigin } from '../../../../server/src/plugin/provider-origin'
import { ScopedViewRuntimeFactory, middlewareParent, withDocumentFiles } from './caller-capabilities'
import { CapabilityBindingRegistry, type CapabilityBinding } from './capability-binding-registry'

const source = { kind: 'plugin' as const, pluginName: 'sample', scopeKey: 'global' }
const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'operator' }
const key = createRuntimeCapability<{ read(): string }>('platform.example.info')
function fixture() {
    const provider = {}
    const origin = { name: source.pluginName, scopeKey: source.scopeKey, version: '1', active: () => true }
    recordProviderOrigin(provider, origin)
    const owner = pluginCallerOwner(provider, source)!
    const discover = <T>(run: () => T) => withPluginCaller(source, actor, run, undefined, owner)
    const invoke = <T>(run: () => T) =>
        withPluginCaller(source, actor, run, undefined, owner, {
            context: { ...actor, hostType: 'agent', hostId: 'assistant', slots: [] },
            key: 'example',
            operation: ViewOperations.ReadData,
            isDraft: false,
            restricted: false,
            features: []
        })
    const raw = { read: () => 'raw', privateMethod: jest.fn() }
    const root = new DefaultRuntimeCapabilityRegistry().register(key, raw)
    const policy: CapabilityBinding = {
        namespace: 'platform.example',
        bind({ id, check }) {
            if (id !== key.id) return undefined
            return {
                read() {
                    check()
                    return 'view'
                }
            }
        }
    }
    const bindings = new CapabilityBindingRegistry([policy])
    const views = new ScopedViewRuntimeFactory(root, bindings)
    const injected = views.registry()
    return { root, raw, invoke, discover, views, injected, policy, bindings, origin }
}

describe('host capability binding registry', () => {
    it('rejects duplicate, overlapping and unreserved namespaces independently of registration order', () => {
        const { policy, bindings } = fixture()
        for (const namespace of [
            'sample',
            'platform',
            'platform.example.',
            'platform.example',
            'platform.example.nested'
        ]) {
            const other = { ...policy, namespace }
            expect(() => new CapabilityBindingRegistry([policy, other])).toThrow()
            expect(() => new CapabilityBindingRegistry([other, policy])).toThrow()
        }
        expect(bindings.forId('platform.examples')).toBeUndefined()
        expect(Object.isFrozen(bindings.forId(key.id))).toBe(true)
        expect(Object.isFrozen(bindings)).toBe(true)
    })
    it('denies platform lookups during discovery even if a binding ignores callback type', () => {
        const { discover, views, injected } = fixture()
        discover(() => {
            expect(injected.has(key)).toBe(false)
            expect(views.create().capabilities.get(key)).toBeUndefined()
        })
    })
    it('dispatches the same key through each boundary and never exposes the host instance', () => {
        const { invoke, views, injected } = fixture()
        const cached = injected.require(key)
        expect(cached.read()).toBe('raw')
        const retained = invoke(() => {
            const cap = views.create().capabilities
            expect(() => cached.read()).toThrow()
            const apis = [cap.require(key), injected.require(key)]
            expect(cap.get(key.id)).toBe(apis[0])
            expect(apis[0]).toBe(apis[1])
            expect(apis.map((api) => api.read())).toEqual(['view', 'view'])
            for (const api of apis) expect('privateMethod' in api).toBe(false)
            return apis
        })
        for (const api of retained) expect(() => api.read()).toThrow()
    })
    it('guards cached handles returned before a callback and handles returned by a plugin contribution', async () => {
        const { root, injected, invoke, origin } = fixture()
        const work = jest.fn()
        const provider = { open: async () => ({ work }) }
        const platform = createRuntimeCapability<typeof provider>('platform.sample.handles')
        const local = createRuntimeCapability<typeof provider>('sample.handles')
        recordProviderOrigin(provider, origin)
        root.register(platform, provider).register(local, provider)
        const outside = await injected.require(platform).open()
        const inside = await invoke(async () => {
            expect(() => outside.work()).toThrow()
            const handle = await injected.require(local).open()
            handle.work()
            return handle
        })
        expect(() => inside.work()).toThrow()
        outside.work()
        expect(work).toHaveBeenCalledTimes(2)
    })
    it('never retries the root provider on a missing binding, even through a child registry', () => {
        const { root, raw, invoke, views, injected } = fixture()
        for (const id of ['platform.example', 'platform.example.future', 'platform.example.deep.new']) {
            root.register(id, raw)
            const child = new DefaultRuntimeCapabilityRegistry([], injected)
            invoke(() => {
                for (const cap of [views.create().capabilities, injected, child]) {
                    expect(cap.get(id)).toBeUndefined()
                    expect(cap.has(id)).toBe(false)
                    expect(() => cap.require(id)).toThrow()
                }
            })
        }
    })
    it('preserves caller policy through middleware fallback and refuses a retained reader in a sibling View', () => {
        const { invoke, injected, root, raw } = fixture()
        root.register('platform.example.missing', raw)
        const retained = invoke(() => {
            const child = new DefaultRuntimeCapabilityRegistry([], middlewareParent(injected))
            expect(child.require(key).read()).toBe('view')
            expect(child.has('platform.example.missing')).toBe(false)
            return child
        })
        expect(() => retained.require(key)).toThrow()
        invoke(() => expect(() => retained.require(key)).toThrow())
        expect(injected.require(key).read()).toBe('raw')
    })
    it('denies factory IDs before a namespace policy or a provider can publish them', () => {
        const { root, raw, invoke, origin } = fixture()
        const bind = jest.fn(() => raw)
        const bindings = new CapabilityBindingRegistry([{ namespace: 'platform.example', bind }])
        const views = new ScopedViewRuntimeFactory(root, bindings)
        const injected = views.registry()
        recordProviderOrigin(raw, origin)
        const ids = ['platform.example.factory', 'sample.factory']
        for (const id of ids) root.register(id, raw)
        invoke(() => {
            const child = new DefaultRuntimeCapabilityRegistry([], middlewareParent(injected))
            for (const cap of [views.create().capabilities, injected, child]) {
                for (const id of ids) {
                    expect(cap.get(createRuntimeCapability(id))).toBeUndefined()
                    expect(cap.has(id)).toBe(false)
                    expect(() => cap.require(id)).toThrow()
                }
            }
        })
        expect(bind).not.toHaveBeenCalled()
        for (const id of ids) expect(injected.get(id)).toBeDefined()
    })
    it('denies unbound platform providers and private factories through both readers', () => {
        const { root, raw, invoke, views, injected } = fixture()
        root.register('platform.examples', raw).register('platform.examples.factory', raw)
        invoke(() => {
            expect(views.create().capabilities.get('platform.examples')).toBeUndefined()
            expect(injected.get('platform.examples')).toBeUndefined()
            expect(injected.get('platform.examples.factory')).toBeUndefined()
        })
    })
    it('separates plugin contributions by their actual loader origin', () => {
        const { invoke, views, origin, root } = fixture()
        const ownKey = createRuntimeCapability<{ read(): number }>('sample.service')
        const own = { read: () => 42 }
        recordProviderOrigin(own, origin)
        root.register(ownKey, own).register('foreign', { read: () => 0 })
        invoke(() => {
            const { capabilities } = views.create()
            expect(capabilities.has('foreign')).toBe(false)
            expect(capabilities.require(ownKey).read()).toBe(42)
        })
    })
})

it('does not inherit workspace files without explicit middleware ownership', () => {
    const { root, injected } = fixture()
    const files = WorkspaceFilesRuntimeCapability
    root.register(files.id, { readBuffer: jest.fn() })
    expect(injected.has(files)).toBe(true)
    expect(middlewareParent(injected).get(files)).toBeUndefined()
    const child = new DefaultRuntimeCapabilityRegistry([], middlewareParent(injected))
    const local = { readBuffer: jest.fn() }
    child.register(files.id, local)
    expect(child.get(files)).toBe(local)
})

it('isolates document file callbacks, honors View denial and expires captured operations', async () => {
    const { invoke, injected, root } = fixture()
    const key = WorkspaceFilesRuntimeCapability
    const storage = (owner: string) => ({ readBuffer: () => owner }) as unknown as WorkspaceFilesApi
    root.register(key, storage('ordinary'))
    const ordinary = injected.require(key)
    const read = (api: WorkspaceFilesApi) => api.readBuffer({} as never)
    const run = (owner: string) =>
        withDocumentFiles(
            () => storage(owner),
            async () => {
                const files = injected.require(key)
                await Promise.resolve()
                expect(read(files)).toBe(owner)
                expect(() => read(ordinary)).toThrow()
                invoke(() => {
                    expect(injected.get(key)).toBeUndefined()
                    expect(() => read(files)).toThrow()
                })
                return files
            }
        )
    const results = await Promise.all([run('alice'), run('bob')])
    for (const files of results) expect(() => read(files)).toThrow()
    expect(read(ordinary)).toBe('ordinary')
})
