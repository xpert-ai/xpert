import { ForbiddenException } from '@nestjs/common'
import { pluginCallerOwner, withPluginCaller } from '@xpert-ai/server-core'
import {
    createRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    type AgentMiddlewareRuntimeApi
} from '@xpert-ai/plugin-sdk'
import { recordProviderOrigin } from '../../../../server/src/plugin/provider-origin'
import { middlewareViewLease } from './view-middleware-lease'

const source = { kind: 'plugin' as const, pluginName: 'workbench', scopeKey: 'org' }
const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'user' }
const local = createRuntimeCapability<{ open(): StorageHandle }>('sample.files')
const inherited = createRuntimeCapability<{ read(): Promise<string> }>('sample.inherited')

class StorageHandle {
    readonly #read: () => string
    constructor(read: () => string) {
        this.#read = read
    }
    read() {
        return this.#read()
    }
}

function fixture() {
    let active = true
    const provider = {}
    recordProviderOrigin(provider, {
        name: source.pluginName,
        scopeKey: source.scopeKey,
        version: '1',
        active: () => active
    })
    const owner = pluginCallerOwner(provider, source)
    const invoke = <T>(work: () => T) => withPluginCaller(source, actor, work, undefined, owner)
    const read = jest.fn(() => 'ok')
    const remote = jest.fn(async () => 'ok')
    const parent = new DefaultRuntimeCapabilityRegistry().register(inherited, Object.freeze({ read: remote }))
    const registry = new DefaultRuntimeCapabilityRegistry([], parent).register(
        local,
        Object.freeze({ open: () => new StorageHandle(read) })
    )
    const report = jest.fn(async () => undefined)
    const getModelProvider = jest.fn(async () => ({
        providerScopeId: 'scope',
        provider: 'sample',
        baseURL: 'fixture',
        authorization: '',
        reportUsage: report
    }))
    const api: AgentMiddlewareRuntimeApi = {
        capabilities: registry,
        getModelProvider,
        createModelClient: jest.fn(),
        wrapWorkflowNodeExecution: jest.fn()
    }
    function bind() {
        const lease = middlewareViewLease('host')
        if (!lease) throw new Error('Expected an active View')
        const runtime = lease(api)
        if (!runtime.capabilities) throw new Error('Missing registry')
        return { runtime, capabilities: runtime.capabilities }
    }
    return {
        invoke,
        registry,
        bind,
        read,
        remote,
        report,
        unload: () => {
            active = false
        }
    }
}

describe('View middleware lifetime', () => {
    it('keeps ordinary plugin and host lifetimes independent, rejecting plugin scopes in a View', () => {
        const f = fixture()
        const lease = middlewareViewLease('plugin')
        if (!lease) throw new Error('Expected plugin guard')
        const runtime = lease({
            capabilities: f.registry,
            createModelClient: jest.fn(),
            wrapWorkflowNodeExecution: jest.fn()
        })
        const api = runtime.capabilities!.require(local)
        f.invoke(() => {
            expect(() => api.open()).toThrow(ForbiddenException)
            expect(() => runtime.capabilities!.get(local)).toThrow(ForbiddenException)
            expect(() => Reflect.apply(runtime.createModelClient, undefined, [])).toThrow(ForbiddenException)
        })
        expect(api.open().read()).toBe('ok')
        expect(middlewareViewLease('host')).toBeUndefined()
        f.invoke(() => expect(() => middlewareViewLease('plugin')).toThrow(ForbiddenException))
    })

    it('checks detached local, inherited and returned operations, including frozen and class APIs', async () => {
        const f = fixture()
        const handles = await f.invoke(async () => {
            const { runtime, capabilities } = f.bind()
            const api = capabilities.require(local)
            expect(capabilities.get(local.id)).toBe(api)
            expect(() => capabilities.register(local, api)).toThrow(ForbiddenException)
            const read = api.open().read
            expect(read()).toBe('ok')
            const inheritedRead = capabilities.require(inherited).read
            await expect(inheritedRead()).resolves.toBe('ok')
            const connection = await runtime.getModelProvider?.('sample')
            if (!connection) throw new Error('Missing connection')
            return { read, open: api.open, inheritedRead, report: connection.reportUsage }
        })
        for (const operation of [handles.read, handles.open, handles.inheritedRead, handles.report]) {
            expect(operation).toThrow(ForbiddenException)
            f.invoke(() => expect(operation).toThrow(ForbiddenException))
        }
        expect(f.read).toHaveBeenCalledTimes(1)
        expect(f.remote).toHaveBeenCalledTimes(1)
        expect(f.report).not.toHaveBeenCalled()
    })

    it('does not lend an outer operation to a nested callback with the same identity', () => {
        const f = fixture()
        f.invoke(() => {
            const read = f.bind().capabilities.require(local).open().read
            f.invoke(() => {
                expect(read).toThrow(ForbiddenException)
                expect(f.bind().capabilities.require(local).open().read()).toBe('ok')
            })
            expect(read()).toBe('ok')
        })
    })

    it('revokes methods after a failing callback', async () => {
        const f = fixture()
        let retained: (() => string) | undefined
        await expect(
            f.invoke(async () => {
                retained = f.bind().capabilities.require(local).open().read
                throw new Error('provider failed')
            })
        ).rejects.toThrow('provider failed')
        if (!retained) throw new Error('Missing method')
        expect(retained).toThrow(ForbiddenException)
        expect(f.read).not.toHaveBeenCalled()
    })

    it('checks the loader generation on each operation while the callback is active', () => {
        const f = fixture()
        f.invoke(() => {
            const { capabilities } = f.bind()
            const read = capabilities.require(local).open().read
            f.unload()
            expect(read).toThrow(ForbiddenException)
            expect(() => capabilities.has(local)).toThrow(ForbiddenException)
        })
        expect(f.read).not.toHaveBeenCalled()
    })

    it('rejects late results from an operation started before the grant expired', async () => {
        const f = fixture()
        const { pending } = f.invoke(() => ({ pending: f.bind().capabilities.require(inherited).read() }))
        await expect(pending).rejects.toThrow(ForbiddenException)
        expect(f.remote).toHaveBeenCalledTimes(1)
    })

    it('withholds a domain error delivered after the callback has returned', async () => {
        const f = fixture()
        f.remote.mockRejectedValueOnce(new Error('domain rejected request'))
        const { pending } = f.invoke(() => ({ pending: f.bind().capabilities.require(inherited).read() }))
        await expect(pending).rejects.toThrow(ForbiddenException)
        expect(f.remote).toHaveBeenCalledTimes(1)
    })

    it('keeps plain data serializable and guards nested, lazily acquired operations', async () => {
        const f = fixture()
        const payload = { rows: [{ label: 'one', values: [1, 2] }], bytes: Buffer.from('ok'), time: new Date() }
        const lookup = jest.fn(() => new StorageHandle(f.read))
        const service = {
            data: async () => payload,
            open: () => ({
                nested: [
                    {
                        get handle() {
                            return lookup()
                        }
                    }
                ]
            })
        }
        const key = createRuntimeCapability<typeof service>('sample.api')
        f.registry.register(key, service)
        const { data, read, nested } = await f.invoke(async () => {
            const api = f.bind().capabilities.require(key)
            const nested = api.open().nested
            expect(lookup).not.toHaveBeenCalled()
            const read = nested[0].handle.read
            expect(read()).toBe('ok')
            return { data: await api.data(), read, nested }
        })
        expect(data).toBe(payload)
        expect(JSON.stringify(data)).toBe(JSON.stringify(payload))
        expect(read).toThrow(ForbiddenException)
        expect(() => nested[0].handle).toThrow(ForbiddenException)
        expect(lookup).toHaveBeenCalledTimes(1)
    })

    it('rejects an outstanding result on unload even before the callback returns', async () => {
        const f = fixture()
        await f.invoke(async () => {
            const result = f.bind().capabilities.require(inherited).read()
            f.unload()
            await expect(result).rejects.toThrow(ForbiddenException)
        })
    })

    it('preserves domain failures while authorized', async () => {
        const f = fixture()
        const cause = new Error('domain rejected request')
        f.remote.mockRejectedValueOnce(cause)
        await f.invoke(async () => {
            await expect(f.bind().capabilities.require(inherited).read()).rejects.toBe(cause)
        })
    })
})
