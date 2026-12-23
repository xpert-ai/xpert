import { DefaultRuntimeCapabilityRegistry, createRuntimeCapability } from '@xpert-ai/plugin-sdk'
import { pluginCallerOwner, withPluginCaller } from '@xpert-ai/server-core'
import { recordProviderOrigin } from '../../../../server/src/plugin/provider-origin'
import { ScopedViewRuntimeFactory, compatibilityCapabilities, middlewareParent } from './caller-capabilities'
import { CapabilityBindingRegistry, type CapabilityBinding } from './capability-binding-registry'

const source = { kind: 'plugin' as const, pluginName: 'sample', scopeKey: 'global' }
const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'operator' }
const key = createRuntimeCapability<{ read(): string }>('platform.example.info')
function fixture() {
    const provider = {}
    const origin = { name: source.pluginName, scopeKey: source.scopeKey, version: '1', active: () => true }
    recordProviderOrigin(provider, origin)
    const owner = pluginCallerOwner(provider, source)!
    const invoke = <T>(run: () => T) => withPluginCaller(source, actor, run, undefined, owner)
    const raw = { read: () => 'raw', privateMethod: jest.fn() }
    const root = new DefaultRuntimeCapabilityRegistry().register(key, raw)
    const policy: CapabilityBinding = {
        namespace: 'platform.example',
        bind({ mode, id, check }) {
            if (id !== key.id) return undefined
            return {
                read() {
                    check()
                    return mode
                }
            }
        }
    }
    const bindings = new CapabilityBindingRegistry([policy])
    const legacy = compatibilityCapabilities(root, bindings)
    const views = new ScopedViewRuntimeFactory(root, bindings)
    return { root, raw, invoke, views, legacy, policy, bindings, origin }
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
    it('dispatches the same key through each boundary and never exposes the host instance', () => {
        const { invoke, views, legacy, raw } = fixture()
        expect(legacy.require(key)).toBe(raw)
        const retained = invoke(() => {
            const cap = views.create().capabilities
            const apis = [cap.require(key), legacy.require(key)]
            expect(cap.get(key.id)).toBe(apis[0])
            expect(apis.map((api) => api.read())).toEqual(['view', 'compatibility'])
            for (const api of apis) expect('privateMethod' in api).toBe(false)
            return apis
        })
        for (const api of retained) expect(() => api.read()).toThrow()
    })
    it('never retries the root provider on a missing binding, even through a child registry', () => {
        const { root, raw, invoke, views, legacy } = fixture()
        for (const id of ['platform.example', 'platform.example.future', 'platform.example.deep.new']) {
            root.register(id, raw)
            const child = new DefaultRuntimeCapabilityRegistry([], legacy)
            invoke(() => {
                for (const cap of [views.create().capabilities, legacy, child]) {
                    expect(cap.get(id)).toBeUndefined()
                    expect(cap.has(id)).toBe(false)
                    expect(() => cap.require(id)).toThrow()
                }
            })
        }
    })
    it('preserves caller policy through middleware fallback and refuses a retained reader in a sibling View', () => {
        const { invoke, legacy, root, raw } = fixture()
        root.register('platform.example.missing', raw)
        const retained = invoke(() => {
            const child = new DefaultRuntimeCapabilityRegistry([], middlewareParent(legacy))
            expect(child.require(key).read()).toBe('compatibility')
            expect(child.has('platform.example.missing')).toBe(false)
            return child
        })
        expect(() => retained.require(key)).toThrow()
        invoke(() => expect(() => retained.require(key)).toThrow())
        expect(legacy.get(key)).toBe(raw)
    })
    it('denies factory IDs before a namespace policy or a provider can publish them', () => {
        const { root, raw, invoke, origin } = fixture()
        const bind = jest.fn(() => raw)
        const bindings = new CapabilityBindingRegistry([{ namespace: 'platform.example', bind }])
        const views = new ScopedViewRuntimeFactory(root, bindings)
        const legacy = compatibilityCapabilities(root, bindings)
        recordProviderOrigin(raw, origin)
        const ids = ['platform.example.factory', 'sample.factory']
        for (const id of ids) root.register(id, raw)
        invoke(() => {
            const child = new DefaultRuntimeCapabilityRegistry([], middlewareParent(legacy))
            for (const cap of [views.create().capabilities, legacy, child]) {
                for (const id of ids) {
                    expect(cap.get(createRuntimeCapability(id))).toBeUndefined()
                    expect(cap.has(id)).toBe(false)
                    expect(() => cap.require(id)).toThrow()
                }
            }
        })
        expect(bind).not.toHaveBeenCalled()
        for (const id of ids) expect(legacy.get(id)).toBe(raw)
    })
    it('keeps unrelated legacy APIs available and private factories out of View scope', () => {
        const { root, raw, invoke, views, legacy } = fixture()
        root.register('platform.examples', raw).register('platform.examples.factory', raw)
        invoke(() => {
            expect(views.create().capabilities.get('platform.examples')).toBeUndefined()
            expect(legacy.get('platform.examples')).toBe(raw)
            expect(legacy.get('platform.examples.factory')).toBeUndefined()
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
