import {
    createRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    RuntimeCapabilityProvider
} from '@xpert-ai/plugin-sdk'
import { ViewOperations } from '@xpert-ai/server-core'
import { CapabilityBindingRegistry, type CapabilityScope } from './capability-binding-registry'
import { viewDomainBindings, type ViewBinding as ViewPolicy } from './view-domain-bindings'
import { ViewBinding, viewBindingsFor, type ViewInvocation } from './view-binding.decorator'
import { capabilityMethodFor } from './capability-method'

const key = createRuntimeCapability<{ read(): string; write(): string }>('platform.sample.documents')
const CapabilityMethod = capabilityMethodFor(key)

@RuntimeCapabilityProvider(key)
class Provider {
    @CapabilityMethod({ access: 'read', resource: ['read', 'write'] })
    read() {
        return 'provider'
    }
    @CapabilityMethod({ access: 'write' })
    write() {
        return 'write'
    }
    privateHelper() {
        return 'private'
    }
}

function scope(service: object, action = false): CapabilityScope {
    const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'user' }
    const view = {
        key: 'view',
        features: [],
        isDraft: false,
        restricted: false,
        context: { ...actor, hostType: 'project' as const, hostId: 'project', slots: [] },
        operation: action ? ViewOperations.ExecuteAction : ViewOperations.ReadData,
        actionKey: action ? 'save' : undefined
    }
    return {
        id: key.id,
        parent: new DefaultRuntimeCapabilityRegistry().register(key.id, service),
        chain: [{ ...actor, pluginName: 'plugin', scopeKey: 'org', view }],
        check: jest.fn()
    }
}

function bind(ctx: CapabilityScope, domain: ViewPolicy = {}) {
    return new CapabilityBindingRegistry(viewDomainBindings([[key, domain]])).bind(ctx)
}

describe('host method declarations', () => {
    it('checks the lease on each call and retains a forbidden write stub only on request', () => {
        const view = scope(new Provider())
        const api = bind(view, { retainDeniedWrites: true })!
        expect(Object.isFrozen(api)).toBe(true)
        expect(Reflect.get(api, 'read')()).toBe('provider')
        expect(Reflect.get(api, 'read')()).toBe('provider')
        expect(view.check).toHaveBeenCalledTimes(4)
        expect(() => Reflect.get(api, 'write')()).toThrow(expect.objectContaining({ status: 403 }))
        expect('privateHelper' in api).toBe(false)
        expect(Object.keys(bind(view)!)).toEqual(['read'])
    })

    it('invokes the declared implementation without a second dynamic method lookup', () => {
        const substitute = jest.fn()
        const provider = new Proxy(new Provider(), {
            get(target, key, receiver) {
                return key === 'read' ? substitute : Reflect.get(target, key, receiver)
            }
        })
        expect(Reflect.get(bind(scope(provider))!, 'read')()).toBe('provider')
        expect(substitute).not.toHaveBeenCalled()
    })

    it('does not accept bare SDK metadata, a different key, a shadowed implementation or an undeclared override', () => {
        @RuntimeCapabilityProvider(key)
        class Bare {
            read() {
                return 'bare'
            }
        }
        @RuntimeCapabilityProvider(key)
        class Override extends Provider {
            override read() {
                return 'other'
            }
        }
        expect(bind(scope(new Bare()))).toBeUndefined()
        expect(bind(scope(new Override()))).toBeUndefined()
        expect(bind(scope(Object.assign(new Provider(), { read: jest.fn() })))).toBeUndefined()
        const wrongKey = createRuntimeCapability<Wrong>('platform.sample.other')
        @RuntimeCapabilityProvider(wrongKey)
        class Wrong {
            @CapabilityMethod({ access: 'read' }) read() {
                return 'wrong'
            }
            write() {
                return 'wrong'
            }
        }
        expect(bind(scope(new Wrong()))).toBeUndefined()
        expect(bind(scope({ read: new Provider().read }))).toBeUndefined()
    })

    it('never treats an adapted or previously filtered API as a host declaration', () => {
        const adapter = { read: () => 'scoped', extra: jest.fn() }
        const api = bind(scope(new Provider(), true), { adapt: () => ({ source: adapter }) })!
        expect(Object.keys(api)).toEqual(['read'])
        expect(Reflect.get(api, 'read')()).toBe('scoped')
        expect(bind(scope(api, true))).toBeUndefined()
        expect(bind(scope(adapter, true))).toBeUndefined()
    })

    it('preserves resource restrictions through scoped adapters without changing ordinary View exposure', () => {
        const domain = { adapt: () => ({ source: { read: () => 'scoped', write: jest.fn() } }) }
        const ctx = scope(new Provider(), true)
        const resource = { operation: 'write' as const, projectId: 'project', path: 'file', resourceId: 'resource' }
        expect(Object.keys(bind(ctx, domain)!)).toEqual(['read', 'write'])
        const delegated = bind({ ...ctx, resource }, domain)!
        expect(Reflect.get(delegated, 'read')()).toBe('scoped')
        expect('write' in delegated).toBe(false)
        expect(bind({ ...ctx, resource: { operation: 'describe' } }, domain)).toBeUndefined()
    })

    it('does not expose write methods during read callbacks even with a mistaken annotation', () => {
        @RuntimeCapabilityProvider(key)
        class Unsafe {
            @CapabilityMethod({ access: 'write', resource: ['read'] })
            write() {
                return 'update'
            }
            read() {
                return 'read'
            }
        }
        const resource = { operation: 'read' as const, projectId: 'project', path: 'file', resourceId: 'resource' }
        expect(bind({ ...scope(new Unsafe(), true), resource })).toBeUndefined()
    })

    it('rejects conflicting declarations and invalid argument limits at definition time', () => {
        expect(() => {
            class Duplicate extends Provider {
                @CapabilityMethod({ access: 'read' })
                @CapabilityMethod({ access: 'write' })
                override read() {
                    return 'unsafe'
                }
            }
            return Duplicate
        }).toThrow('Invalid capability method')
        expect(() => {
            class Invalid extends Provider {
                @CapabilityMethod({ access: 'read', maxArgs: -1 })
                override read() {
                    return 'unsafe'
                }
            }
            return Invalid
        }).toThrow('Invalid capability argument limit')
    })
})

describe('host View adapters', () => {
    class Adapter {
        @ViewBinding({ ...key })
        static documents(...[context, path, args, call]: ViewInvocation) {
            return [context.chain[0].userId, path, call(...args)]
        }
    }

    it('binds by exact SDK id without changing the provider or sharing a callback lease', () => {
        const bindings = viewBindingsFor('platform.sample', Adapter)
        const provider = new Provider()
        const first = scope(provider)
        const second = scope(provider)
        const api = bindings.bind(first)!
        expect(Object.keys(api)).toEqual(['read'])
        expect(Reflect.get(api, 'read')()).toEqual(['user', 'read', 'provider'])
        expect(first.check).toHaveBeenCalledTimes(2)
        expect(second.check).not.toHaveBeenCalled()
        expect(provider.read()).toBe('provider')
        expect(bindings.bind({ ...first, id: key.id + '.nested' })).toBeUndefined()
        const changed: CapabilityScope = { ...second, chain: [{ ...second.chain[0], userId: 'second' }] }
        expect(Reflect.get(bindings.bind(changed)!, 'read')()).toEqual(['second', 'read', 'provider'])
        expect(second.check).toHaveBeenCalledTimes(2)
    })

    it('requires an explicit host adapter and rejects inherited or foreign declarations', () => {
        class Derived extends Adapter {}
        expect(() => viewBindingsFor('platform.sample', Derived)).toThrow(/No View bindings/)
        expect(() => viewBindingsFor('platform.sample', Provider)).toThrow(/No View bindings/)
        expect(() => viewBindingsFor('platform.samples', Adapter)).toThrow(/outside/)
    })

    it('rejects duplicate ids even across SDK copies and rejects empty declarations', () => {
        function declare(keys: Array<typeof key>) {
            class Invalid {
                @ViewBinding(keys)
                static invoke() {}
            }
            return Invalid
        }
        expect(() => declare([key, { ...key }])).toThrow(/Duplicate View binding/)
        expect(() => declare([])).toThrow(/Invalid View binding/)
    })
})
