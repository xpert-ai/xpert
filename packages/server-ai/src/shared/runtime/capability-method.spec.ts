import {
    createRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    RuntimeCapabilityProvider
} from '@xpert-ai/plugin-sdk'
import type { CapabilityScope } from './capability-binding-registry'
import { bindCapabilityMethods, capabilityMethodFor, inheritCapabilityMethods } from './capability-method'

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

function scope(): CapabilityScope {
    return { id: key.id, parent: new DefaultRuntimeCapabilityRegistry(), chain: [], check: jest.fn() }
}

describe('host method declarations', () => {
    it('exposes only permitted methods, checks every call and keeps mutations out of views', () => {
        const service = new Provider()
        const view = scope()
        const api = bindCapabilityMethods(view, service)!
        expect(Object.isFrozen(api)).toBe(true)
        expect(api.read()).toBe('provider')
        expect(api.read()).toBe('provider')
        expect(view.check).toHaveBeenCalledTimes(4)
        expect(() => api.write()).toThrow(expect.objectContaining({ status: 403 }))
        expect('privateHelper' in api).toBe(false)
        expect(
            Object.keys(bindCapabilityMethods(scope(), service, undefined, (_, access) => access === 'write')!)
        ).toEqual(['write'])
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
        const ctx = scope()
        expect(bindCapabilityMethods(ctx, new Bare())).toBeUndefined()
        expect(bindCapabilityMethods(ctx, new Override())).toBeUndefined()
        expect(bindCapabilityMethods(ctx, Object.assign(new Provider(), { read: jest.fn() }))).toBeUndefined()
        expect(bindCapabilityMethods({ ...ctx, id: 'platform.sample.other' }, new Provider())).toBeUndefined()
        expect(bindCapabilityMethods(ctx, { read: new Provider().read })).toBeUndefined()
    })

    it('copies only declared operations to a host adapter and cannot regain a filtered method', () => {
        const execution = inheritCapabilityMethods(new Provider(), { read: () => 'scoped', extra: jest.fn() })
        const api = bindCapabilityMethods(scope(), execution)!
        expect(Object.keys(api)).toEqual(['read'])
        expect(api.read()).toBe('scoped')
        expect(bindCapabilityMethods(scope(), api, undefined, (_, access) => access === 'write')).toBeUndefined()
        const write = bindCapabilityMethods(scope(), new Provider(), undefined, (_, access) => access === 'write')!
        expect(bindCapabilityMethods(scope(), write)).toBeUndefined()
    })

    it('preserves resource restrictions through scoped adapters without changing ordinary View exposure', () => {
        const adapter = inheritCapabilityMethods(new Provider(), { read: () => 'scoped', write: jest.fn() })
        const ctx = scope()
        const resource = { operation: 'write' as const, projectId: 'project', path: 'file', resourceId: 'resource' }
        const ordinary = bindCapabilityMethods(ctx, adapter, undefined, () => true)!
        const delegated = bindCapabilityMethods({ ...ctx, resource }, adapter, undefined, () => true)!
        expect(ordinary.write).toBeDefined()
        expect(delegated.read()).toBe('scoped')
        expect(delegated.write).toBeUndefined()
        expect(bindCapabilityMethods({ ...ctx, resource: { operation: 'describe' } }, adapter)).toBeUndefined()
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
        expect(bindCapabilityMethods({ ...scope(), resource }, new Unsafe(), undefined, () => true)).toBeUndefined()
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
