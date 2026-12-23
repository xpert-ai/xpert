import { capabilityMethodFor } from '../../shared/runtime/capability-method'
import { hostCapabilityBindings } from '../../runtime-bindings'
import { pluginCallerOwner, withPluginCaller } from '@xpert-ai/server-core'
import { recordProviderOrigin } from '../../../../server/src/plugin/provider-origin'
import {
    DefaultRuntimeCapabilityRegistry,
    RuntimeCapabilityProvider,
    ProjectAccessRuntimeCapability,
    ProjectPipelineCatalogRuntimeCapability,
    ProjectPipelineCommandsRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import { ScopedViewRuntimeFactory } from '../../shared/runtime/caller-capabilities'

const source = { kind: 'plugin' as const, pluginName: '@xpert-ai/plugin-code-review', scopeKey: 'global' }
const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'operator' }
const context = { actor, projectId: 'own' }
function fixture() {
    const provider = {}
    const origin = { name: source.pluginName, scopeKey: source.scopeKey, version: '1', active: () => true }
    recordProviderOrigin(provider, origin)
    const owner = pluginCallerOwner(provider, source)!
    const invoke = <T>(run: () => T) =>
        withPluginCaller(source, actor, run, undefined, owner, {
            key: 'code_review.workspace',
            operation: 'view.data.read',
            features: [],
            isDraft: false,
            restricted: false,
            context: { ...actor, hostType: 'agent', hostId: 'assistant', slots: [] }
        })
    const catalog = {
        list: jest.fn().mockResolvedValue({}),
        bindings: jest.fn(),
        binding: jest.fn(),
        configure: jest.fn()
    }
    const CapabilityMethod = capabilityMethodFor(ProjectPipelineCatalogRuntimeCapability)
    @RuntimeCapabilityProvider(ProjectPipelineCatalogRuntimeCapability)
    class Catalog {
        @CapabilityMethod({ access: 'read', maxArgs: 2 })
        list(...args: unknown[]) {
            return catalog.list(...args)
        }
        @CapabilityMethod({ access: 'read' })
        bindings() {
            return catalog.bindings()
        }
        binding() {
            return catalog.binding()
        }
        @CapabilityMethod({ access: 'write', maxArgs: 2 })
        configure(...args: unknown[]) {
            return catalog.configure(...args)
        }
        internalQuery() {
            throw new Error('internal')
        }
    }
    const root = new DefaultRuntimeCapabilityRegistry().register(ProjectPipelineCatalogRuntimeCapability, new Catalog())
    return { root, invoke, catalog, views: new ScopedViewRuntimeFactory(root, hostCapabilityBindings()) }
}

describe('project capability bindings', () => {
    it('resolves duplicate SDK keys by id, blocks writes and denies mismatched actors', async () => {
        const { invoke, views, catalog } = fixture()
        await invoke(async () => {
            const { capabilities } = views.create()
            const api = capabilities.require({ ...ProjectPipelineCatalogRuntimeCapability })
            expect(capabilities.get(ProjectPipelineCatalogRuntimeCapability.id)).toBe(api)
            expect('register' in capabilities).toBe(false)
            expect(Object.isFrozen(api)).toBe(true)
            expect(capabilities.get(ProjectPipelineCommandsRuntimeCapability)).toBeUndefined()
            await api.list(context)
            for (const changed of [{ userId: 'other' }, { tenantId: 'other' }, { organizationId: 'other' }]) {
                expect(() => api.list({ ...context, actor: { ...actor, ...changed } })).toThrow()
            }
            expect(() => Reflect.apply(api.configure, api, [])).toThrow()
            expect(catalog.configure).not.toHaveBeenCalled()
            expect(catalog.list).toHaveBeenCalledTimes(1)
        })
    })
    it('restricts methods, strips host-only arguments and rejects unannotated methods', async () => {
        const { invoke, views, root, catalog } = fixture()
        const injected = new ScopedViewRuntimeFactory(root, hostCapabilityBindings()).registry()
        await invoke(async () => {
            const view = views.create().capabilities.require(ProjectPipelineCatalogRuntimeCapability)
            expect('bindings' in view).toBe(true)
            expect('binding' in view).toBe(false)
            const extra = jest.fn()
            const input = Object.defineProperty({ ...context }, 'extra', { enumerable: true, get: extra })
            await Reflect.apply(view.list, view, [input, {}, true])
            expect(extra).not.toHaveBeenCalled()
            expect(catalog.list).toHaveBeenCalledWith(context, {})
            const api = injected.require(ProjectPipelineCatalogRuntimeCapability)
            expect('bindings' in api).toBe(true)
            expect('binding' in api).toBe(false)
            expect('internalQuery' in api).toBe(false)
            expect(() => Reflect.apply(api.configure, api, [context, {}, true])).toThrow()
            expect(catalog.configure).not.toHaveBeenCalled()
        })
    })
    it('never falls back to a bare access implementation', () => {
        const { invoke, views, root } = fixture()
        root.register(ProjectAccessRuntimeCapability.id, { listReadable: jest.fn() })
        invoke(() => expect(() => views.create().capabilities.get(ProjectAccessRuntimeCapability)).toThrow())
        const injected = new ScopedViewRuntimeFactory(root, hostCapabilityBindings()).registry()
        expect(() => injected.register('other', {})).toThrow()
        invoke(() => expect(() => injected.require(ProjectAccessRuntimeCapability)).toThrow())
    })
    it('does not accept an access provider backed by SDK metadata alone', () => {
        @RuntimeCapabilityProvider(ProjectAccessRuntimeCapability)
        class FakeAccess {
            listReadable() {
                return []
            }
        }
        const { invoke, views, root } = fixture()
        root.register(ProjectAccessRuntimeCapability.id, new FakeAccess())
        invoke(() =>
            expect(() => views.create().capabilities.get(ProjectAccessRuntimeCapability)).toThrow(
                expect.objectContaining({ status: 403 })
            )
        )
    })
    it('cannot reuse view methods after return or inside another invocation of the same provider', () => {
        const { invoke, views } = fixture()
        const list = invoke(() => views.create().capabilities.require(ProjectPipelineCatalogRuntimeCapability).list)
        expect(() => list(context)).toThrow()
        invoke(() => expect(() => list(context)).toThrow())
    })
    it('limits the injected API to SDK methods and rechecks the lease at invocation', () => {
        const { invoke, root, catalog } = fixture()
        const injected = new ScopedViewRuntimeFactory(root, hostCapabilityBindings()).registry()
        const retained = invoke(() => injected.require(ProjectPipelineCatalogRuntimeCapability))
        expect('internalQuery' in retained).toBe(false)
        expect(() => retained.list(context)).toThrow()
        expect(catalog.list).not.toHaveBeenCalled()
    })
    it('reserves all project operations even before a new provider has an approved surface', () => {
        const { root, invoke, views } = fixture()
        const future = 'platform.project.future'
        root.register(future, { internalQuery: jest.fn() })
        const injected = new ScopedViewRuntimeFactory(root, hostCapabilityBindings()).registry()
        invoke(() => {
            for (const reader of [views.create().capabilities, injected]) expect(reader.get(future)).toBeUndefined()
        })
    })
})
